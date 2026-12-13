import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createProject, createTrack, entityBase, validateProjectIntegrity, type AIMuseProject, type MidiClip } from '@aimuse/core';
import { dawProjectXml } from '../../src/main/dawproject-xml';
import { writeDawProject } from '../../src/main/dawproject-archive';

// Explicit MIDI Association families, independently listed from the export registry.
const coarse = [1, 2, 4, 5, 7, 8, 10, 11, 12, 13, 16, 17, 18, 19];
const standalone = [...coarse, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 91, 92, 93, 94, 95];
function addClip(project: AIMuseProject, trackId = project.trackOrder[0], name = 'Controllers', startTick = 0) {
  const track = project.tracks[trackId]; const note = { ...entityBase('note'), startTick: 120, durationTicks: 600, pitch: 69, channel: 15, velocity: 0.8, releaseVelocity: 0.4, probability: 1 };
  const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', trackId, name, color: track.color, startTick, durationTicks: 1920, muted: false, gainDb: 0, loopEnabled: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
  project.clips[clip.id] = clip; track.clipIds.push(clip.id); return clip;
}
function addControls(clip: MidiClip, values: Array<[number, number, number, number]>) {
  const events = values.map(([tick, controller, value, channel]) => ({ ...entityBase('cc'), tick, controller, value, channel }));
  for (const event of events) { clip.controls[event.id] = event; clip.controlOrder.push(event.id); } return events;
}
function targets(xml: string) {
  return [...xml.matchAll(/<Points\b([^>]*)><Target expression="channelController" channel="(\d+)" controller="(\d+)"\/>(.*?)<\/Points>/g)].map(match => ({
    channel: Number(match[2]), controller: Number(match[3]), unit: match[1].match(/unit="([^"]+)"/)?.[1],
    points: [...match[4].matchAll(/<RealPoint time="([^"]+)" value="([^"]+)" interpolation="([^"]+)"\/>/g)].map(point => ({ time: Number(point[1]), value: Number(point[2]), interpolation: point[3] })),
  }));
}
function retained(result: ReturnType<typeof dawProjectXml>, clip: MidiClip) {
  return result.omissions.find(item => item.kind === 'midi-controllers' && item.sourceId === clip.id)?.data as Pick<MidiClip, 'controls' | 'controlOrder' | 'pitchBends' | 'pitchBendOrder'> | undefined;
}

describe('DAWproject extended independent controller interchange', () => {
  let root: string; const snapshots: string[] = [];
  beforeAll(async () => { root = process.env.AIMUSE_DAW_CONTROL_EVIDENCE_DIR ?? await mkdtemp(join(tmpdir(), 'aimuse-daw-extended-')); await mkdir(root, { recursive: true }); });
  const snapshot = async (name: string, xml: string) => { await writeFile(join(root, name), xml); snapshots.push(name); };
  afterAll(async () => { await writeFile(join(root, 'schema-fixtures.json'), JSON.stringify({ fixtures: snapshots }, null, 2) + '\n'); });

  it('exports all defined standalone families as exact normalized channel-scoped hold points', async () => {
    const project = createProject('song'); const clip = addClip(project); const events = addControls(clip, standalone.map((controller, i) => [i * 17, controller, i % 3 === 0 ? 0 : i % 3 === 1 ? 1 : 0.123456789, i % 2 ? 15 : 0]));
    validateProjectIntegrity(project); const before = structuredClone(project); const result = dawProjectXml(project); await snapshot('families.xml', result.xml);
    expect(targets(result.xml)).toEqual(events.map(event => ({ channel: event.channel, controller: event.controller, unit: 'normalized', points: [{ time: event.tick / 960, value: event.value, interpolation: 'hold' }] })));
    expect(retained(result, clip)).toBeUndefined(); expect(result.xml).toContain('<Note time="0.125" duration="0.625" channel="15" key="69" vel="0.8" rel="0.4"/>'); expect(project).toEqual(before);
  });

  it.each(coarse)('retains both parts of channel-scoped CC%i high-resolution sequences with their original order', controller => {
    const project = createProject('song'); const clip = addClip(project); const events = addControls(clip, [[960, controller, 0.25, 15], [0, controller + 32, 0.2, 15], [0, controller, 0.75, 15], [240, controller, 0.123456, 0], [480, 74, 0.6, 15]]);
    clip.controls = Object.fromEntries([...events].reverse().map(event => [event.id, event])); const before = structuredClone(project); const result = dawProjectXml(project);
    expect(targets(result.xml).map(target => [target.channel, target.controller])).toEqual([[0, controller], [15, 74]]);
    const data = retained(result, clip)!; expect(data.controlOrder).toEqual(events.slice(0, 3).map(event => event.id)); expect(data.controls).toEqual(Object.fromEntries(events.slice(0, 3).map(event => [event.id, event]))); expect(project).toEqual(before);
    data.controls[events[0].id].value = 1; expect(events[0].value).toBe(0.25);
  });

  it('retains cross-clip high-resolution partners across loop/mute/order boundaries without withholding another channel', async () => {
    const project = createProject('song'); const first = addClip(project, undefined, 'Coarse clip', 1920); const second = addClip(project, first.trackId, 'Fine clip', 0); first.loopEnabled = true; first.loopLengthTicks = 960; second.muted = true;
    const coarseEvents = addControls(first, [[240, 7, 0.8, 15], [480, 7, 0.25, 0], [720, 91, 0.12345, 15]]); const [fine] = addControls(second, [[900, 39, 0.2, 15]]); project.tracks[first.trackId].clipIds.reverse(); const before = structuredClone(project);
    const result = dawProjectXml(project); await snapshot('paired-crossclip.xml', result.xml); expect(targets(result.xml).map(target => [target.channel, target.controller])).toEqual([[0, 7], [15, 91]]);
    expect(retained(result, first)!.controlOrder).toEqual([coarseEvents[0].id]); expect(retained(result, second)!.controlOrder).toEqual([fine.id]); expect(result.xml).toContain('loopEnd="1"'); expect(result.xml).toContain('enable="false"'); expect(project).toEqual(before);
  });

  it('keeps fine-value evidence local to a track even in collapsed reciprocal folder hierarchies', async () => {
    const project = createProject('song'); const first = addClip(project); const other = createTrack('instrument', 'Other controller track', '#fff'); const folder = createTrack('folder', 'Closed parent', '#fff'); folder.collapsed = true; other.parentId = folder.id; folder.childTrackIds = [other.id]; project.tracks[other.id] = other; project.tracks[folder.id] = folder; project.trackOrder.unshift(folder.id);
    const second = addClip(project, other.id); addControls(first, [[120, 2, 0.75, 15]]); addControls(second, [[0, 34, 0.5, 15], [240, 4, 0.6, 15]]); validateProjectIntegrity(project); const before = structuredClone(project);
    const result = dawProjectXml(project); await snapshot('separate-tracks.xml', result.xml); expect(targets(result.xml).map(target => [target.channel, target.controller])).toEqual([[15, 4], [15, 2]]); expect(retained(result, first)).toBeUndefined(); expect(retained(result, second)!.controlOrder).toHaveLength(1); expect(project).toEqual(before);
  });

  it('keeps new sound/pedal/effect ties exact and stable without quantization or invented reset points', async () => {
    const project = createProject('song'); const clip = addClip(project); clip.notes = {}; clip.noteOrder = []; clip.muted = true; clip.loopEnabled = true; clip.loopLengthTicks = 960; clip.fadeIn.durationTicks = 120; clip.fadeOut.durationTicks = 240;
    const events = addControls(clip, [[960, 74, 1, 15], [240, 74, 0.123456789, 15], [240, 74, 0.875, 15], [480, 66, 64 / 127, 0], [720, 66, 63 / 127, 0], [120, 93, 0.25, 15]]); clip.controlOrder = [events[0].id, events[2].id, events[1].id, ...events.slice(3).map(event => event.id)]; clip.controls = Object.fromEntries([...events].reverse().map(event => [event.id, event])); const before = structuredClone(project);
    const result = dawProjectXml(project); await snapshot('boundary-switches.xml', result.xml); const points = targets(result.xml); expect(points.find(target => target.controller === 74)!.points).toEqual([{ time: 0.25, value: 0.875, interpolation: 'hold' }, { time: 0.25, value: 0.123456789, interpolation: 'hold' }, { time: 1, value: 1, interpolation: 'hold' }]); expect(points.find(target => target.controller === 66)!.points.map(point => point.value)).toEqual([64 / 127, 63 / 127]); expect(points).toHaveLength(3); expect(retained(result, clip)).toBeUndefined(); expect(result.xml).not.toContain('<Note time='); expect(project).toEqual(before);
  });

  it('retains every excluded controller, selector, prefix, channel-mode message and bend as independent original data', async () => {
    const project = createProject('song'); const clip = addClip(project); const excluded = Array.from({ length: 128 }, (_, controller) => controller).filter(controller => !standalone.includes(controller)); addControls(clip, excluded.map((controller, i) => [i * 11, controller, 0.375, i % 2 ? 15 : 0]));
    const bend = { ...entityBase('bend'), tick: 300, value: -0.25, channel: 15 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id); const before = structuredClone(project); const result = dawProjectXml(project); await snapshot('retained-only.xml', result.xml);
    expect(targets(result.xml)).toEqual([]); expect(result.xml).toMatch(/name="Controllers"><Notes timeUnit="beats"/); expect(retained(result, clip)).toEqual({ controls: clip.controls, controlOrder: clip.controlOrder, pitchBends: clip.pitchBends, pitchBendOrder: clip.pitchBendOrder }); const data = retained(result, clip)!; data.pitchBends[bend.id].value = 0; data.controlOrder.reverse(); expect(project).toEqual(before);
  });

  it('writes the real archive with complete cross-clip fallback data and preserves it on malformed paired indexes', async () => {
    const project = createProject('song'); const first = addClip(project); const second = addClip(project, first.trackId, 'Partner', 1920); addControls(first, [[240, 2, 0.75, 15], [480, 74, 0.4, 15]]); const [fine] = addControls(second, [[120, 34, 0.25, 15]]); validateProjectIntegrity(project); const before = structuredClone(project);
    const destination = join(root, 'extended.dawproject'); await writeDawProject(project, destination, () => undefined); const bytes = await readFile(destination); const members = unzipSync(bytes); const xml = strFromU8(members['project.xml']); await snapshot('archive-project.xml', xml); const report = JSON.parse(strFromU8(members['fallback-report.json'])) as ReturnType<typeof dawProjectXml>;
    expect(targets(xml).map(target => target.controller)).toEqual([74]); expect(retained(report, first)!.controls).toEqual({ [first.controlOrder[0]]: first.controls[first.controlOrder[0]] }); expect(retained(report, second)!.controls).toEqual(second.controls); expect(project).toEqual(before);
    for (const order of [['missing'], [fine.id, fine.id], []]) { second.controlOrder = order; const invalid = structuredClone(project); await expect(writeDawProject(project, destination, () => undefined)).rejects.toThrow(/invalid control order/); expect(await readFile(destination)).toEqual(bytes); expect(project).toEqual(invalid); } second.controlOrder = [fine.id];
  });
});
