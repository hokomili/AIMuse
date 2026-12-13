import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createProject, createTrack, entityBase, validateProjectIntegrity, type AIMuseProject, type AsyncJob, type MidiClip } from '@aimuse/core';
import { dawProjectXml } from '../../src/main/dawproject-xml';
import { writeDawProject } from '../../src/main/dawproject-archive';
import { ExportManager } from '../../src/main/export-manager';
import type { AudioEngineController } from '../../src/main/audio-engine';
import type { AuthorityManager } from '../../src/main/authority-manager';
import type { ProjectService } from '../../src/main/project-service';

interface BendTransfer {
  kind: 'midi-pitch-bend-positions'; sourceTrackId: string; sourceClipId: string; description: string;
  mapping: { authority: 'AIMuse writer inference'; formula: '(value + 1) / 2'; unit: 'normalized'; center: number };
  channels: Array<{ channel: number; disposition: 'mapped-normalized-position' | 'withheld-sequence-state' }>;
  original: Pick<MidiClip, 'pitchBends' | 'pitchBendOrder'>;
}
function transfers(result: ReturnType<typeof dawProjectXml>): BendTransfer[] {
  return (result as unknown as { midiPitchBends?: BendTransfer[] }).midiPitchBends ?? [];
}
function addClip(project: AIMuseProject, trackId = project.trackOrder[0], name = 'Bends', startTick = 1920) {
  const track = project.tracks[trackId]; const note = { ...entityBase('note'), startTick: 120, durationTicks: 600, pitch: 69, channel: 15, velocity: 0.8, releaseVelocity: 0.4, probability: 1 };
  const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', trackId, name, color: track.color, startTick, durationTicks: 2400, muted: false, gainDb: 0, loopEnabled: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
  project.clips[clip.id] = clip; track.clipIds.push(clip.id); return clip;
}
function bends(clip: MidiClip, values: Array<[number, number, number]>) {
  const events = values.map(([tick, value, channel]) => ({ ...entityBase('bend'), tick, value, channel }));
  for (const event of events) { clip.pitchBends[event.id] = event; clip.pitchBendOrder.push(event.id); } return events;
}
function control(clip: MidiClip, controller: number, channel: number, tick = 0, value = 0.5) {
  const event = { ...entityBase('cc'), tick, controller, channel, value }; clip.controls[event.id] = event; clip.controlOrder.push(event.id); return event;
}
function targets(xml: string) {
  return [...xml.matchAll(/<Points\b([^>]*)><Target expression="pitchBend" channel="(\d+)"\/>(.*?)<\/Points>/g)].map(match => ({
    channel: Number(match[2]), unit: match[1].match(/unit="([^"]+)"/)?.[1],
    points: [...match[3].matchAll(/<RealPoint time="([^"]+)" value="([^"]+)" interpolation="([^"]+)"\/>/g)].map(point => ({ time: Number(point[1]), value: Number(point[2]), interpolation: point[3] })),
  }));
}
function retained(result: ReturnType<typeof dawProjectXml>, clip: MidiClip) {
  return result.omissions.find(item => item.kind === 'midi-controllers' && item.sourceId === clip.id)?.data as Pick<MidiClip, 'controls' | 'controlOrder' | 'pitchBends' | 'pitchBendOrder'> | undefined;
}
const assertLimits = (description: string) => {
  expect(description).toContain('AIMuse writer inference'); expect(description).toContain('center/range'); expect(description).toContain('receiver');
  expect(description).toContain('inter-target'); expect(description).toContain('loop-reset'); expect(description).toContain('±2-semitone sound is not guaranteed');
};

describe('DAWproject inferred pitch-bend position transfer', () => {
  let root: string; const snapshots: string[] = [];
  beforeAll(async () => { root = process.env.AIMUSE_DAW_BEND_EVIDENCE_DIR ?? await mkdtemp(join(tmpdir(), 'aimuse-daw-bends-')); await mkdir(root, { recursive: true }); });
  afterAll(async () => { await writeFile(join(root, 'schema-fixtures.json'), JSON.stringify({ fixtures: snapshots }, null, 2) + '\n'); });
  const snapshot = async (name: string, project: AIMuseProject) => { validateProjectIntegrity(project); const result = dawProjectXml(project); await writeFile(join(root, name), result.xml); snapshots.push(name); return result; };

  it('maps signed endpoints and center to inferred normalized positions without requantization or resets', async () => {
    const project = createProject('song'); const clip = addClip(project); bends(clip, [[17, -1, 0], [480, 0, 0], [960, 1, 0], [1201, 0.123456789, 0], [2000, -0.25, 15]]); const before = structuredClone(project);
    const result = await snapshot('endpoints-center.xml', project);
    expect(targets(result.xml)).toEqual([
      { channel: 0, unit: 'normalized', points: [{ time: 17 / 960, value: 0, interpolation: 'hold' }, { time: 0.5, value: 0.5, interpolation: 'hold' }, { time: 1, value: 1, interpolation: 'hold' }, { time: 1201 / 960, value: (0.123456789 + 1) / 2, interpolation: 'hold' }] },
      { channel: 15, unit: 'normalized', points: [{ time: 2000 / 960, value: 0.375, interpolation: 'hold' }] },
    ]);
    expect(result.xml).not.toContain('unit="semitones"'); expect(retained(result, clip)).toBeUndefined(); expect(project).toEqual(before); assertLimits(transfers(result)[0].description);
  });

  it('uses chronological target evaluation and saved-order ties while retaining complete interleaved originals', async () => {
    const project = createProject('song'); const clip = addClip(project); const events = bends(clip, [[960, 1, 15], [240, -0.5, 15], [240, 0.5, 15], [240, -1, 0], [0, 0, 0]]);
    clip.pitchBendOrder = [events[0].id, events[2].id, events[3].id, events[1].id, events[4].id]; clip.pitchBends = Object.fromEntries([...events].reverse().map(event => [event.id, event])); const before = structuredClone(project);
    const result = await snapshot('saved-order-ties.xml', project);
    expect(targets(result.xml).find(target => target.channel === 15)!.points).toEqual([{ time: 0.25, value: 0.75, interpolation: 'hold' }, { time: 0.25, value: 0.25, interpolation: 'hold' }, { time: 1, value: 1, interpolation: 'hold' }]);
    expect(targets(result.xml).find(target => target.channel === 0)!.points).toEqual([{ time: 0, value: 0.5, interpolation: 'hold' }, { time: 0.25, value: 0, interpolation: 'hold' }]);
    const transfer = transfers(result)[0]; expect(transfer).toMatchObject({ kind: 'midi-pitch-bend-positions', sourceTrackId: clip.trackId, sourceClipId: clip.id, mapping: { authority: 'AIMuse writer inference', formula: '(value + 1) / 2', unit: 'normalized', center: 0.5 }, original: { pitchBends: clip.pitchBends, pitchBendOrder: clip.pitchBendOrder } });
    expect(Object.keys(transfer.original.pitchBends)).toEqual(Object.keys(clip.pitchBends)); transfer.original.pitchBends[events[0].id].value = -1; transfer.original.pitchBendOrder.reverse(); expect(project).toEqual(before);
  });

  it.each([6, 38, 96, 97, 98, 99, 100, 101, 121])('withholds every bend on the track/channel with CC%i in another muted out-of-order loop clip', async controller => {
    const project = createProject('song'); const clip = addClip(project, undefined, 'Target', 3840); bends(clip, [[120, 0.25, 15], [240, -0.5, 0]]);
    const blocker = addClip(project, clip.trackId, 'Stored state', 0); blocker.muted = true; blocker.loopEnabled = true; blocker.loopLengthTicks = 960; control(blocker, controller, 15, 1920); bends(blocker, [[240, -0.25, 15]]);
    const other = createTrack('instrument', 'Independent target', '#fff'); other.routing.outputTrackId = project.trackOrder.at(-1)!; project.tracks[other.id] = other; project.trackOrder.unshift(other.id); const independent = addClip(project, other.id); bends(independent, [[480, 1, 15]]);
    const before = structuredClone(project); const result = await snapshot(`withheld-cc${controller}.xml`, project);
    expect(targets(result.xml).map(target => [target.channel, target.points[0].value])).toEqual([[15, 1], [0, 0.25]]);
    for (const source of [clip, blocker]) {
      const transfer = transfers(result).find(value => value.sourceClipId === source.id)!; expect(transfer.sourceTrackId).toBe(source.trackId); expect(transfer.original).toEqual({ pitchBends: source.pitchBends, pitchBendOrder: source.pitchBendOrder });
      expect(transfer.channels.find(value => value.channel === 15)!.disposition).toBe('withheld-sequence-state');
      expect(retained(result, source)!.pitchBendOrder).toEqual(source.pitchBendOrder.filter(id => source.pitchBends[id].channel === 15));
    }
    expect(retained(result, blocker)!.controls).toEqual(blocker.controls); expect(transfers(result).find(value => value.sourceClipId === clip.id)!.channels.find(value => value.channel === 0)!.disposition).toBe('mapped-normalized-position'); expect(project).toEqual(before);
  });

  it('retains complete same-clip withheld bends and unsupported-only direct Notes', async () => {
    const project = createProject('song'); const clip = addClip(project); bends(clip, [[120, -1, 0], [240, 1, 15]]); control(clip, 98, 0); control(clip, 121, 15);
    const result = await snapshot('withheld-only.xml', project); expect(targets(result.xml)).toEqual([]); expect(result.xml).toMatch(/name="Bends"><Notes timeUnit="beats"/); expect(retained(result, clip)).toEqual({ controls: clip.controls, controlOrder: clip.controlOrder, pitchBends: clip.pitchBends, pitchBendOrder: clip.pitchBendOrder });
    expect(transfers(result)[0].channels.every(value => value.disposition === 'withheld-sequence-state')).toBe(true); expect(transfers(result)[0].description).toContain('positions are withheld'); expect(transfers(result)[0].description).not.toContain('positions are transferred'); assertLimits(transfers(result)[0].description);
  });

  it('preserves loop/mute/fade/note geometry and bend-only timelines including ticks outside a loop cycle', async () => {
    const project = createProject('song'); const clip = addClip(project); clip.loopEnabled = true; clip.loopLengthTicks = 960; clip.muted = true; clip.fadeIn.durationTicks = 120; clip.fadeOut.durationTicks = 240;
    bends(clip, [[120, -0.25, 15], [1920, 0.25, 15]]); const result = await snapshot('muted-loop.xml', project);
    expect(result.xml).toContain('time="2" duration="2.5" contentTimeUnit="beats" playStart="0" loopStart="0" loopEnd="1" enable="false" fadeTimeUnit="beats" fadeInTime="0.125" fadeOutTime="0.25"');
    expect(result.xml).toContain('<Note time="0.125" duration="0.625" channel="15" key="69" vel="0.8" rel="0.4"/>'); expect(targets(result.xml)[0].points.map(point => point.time)).toEqual([0.125, 2]);
    clip.notes = {}; clip.noteOrder = []; const only = await snapshot('bend-only.xml', project); expect(only.xml).toMatch(/<Lanes timeUnit="beats"[^>]*><Notes timeUnit="beats"[^>]*><\/Notes><Points/); expect(only.xml).not.toContain('<Note time=');
  });

  it('leaves no-bend report and unsupported-only Notes representation unchanged', async () => {
    const project = createProject('song'); const clip = addClip(project); control(clip, 127, 0); const result = await snapshot('no-bends.xml', project);
    expect(targets(result.xml)).toEqual([]); expect(transfers(result)).toEqual([]); expect(result).not.toHaveProperty('midiPitchBends'); expect(result.xml).toMatch(/name="Bends"><Notes timeUnit="beats"/); expect(retained(result, clip)).toEqual({ controls: clip.controls, controlOrder: clip.controlOrder, pitchBends: {}, pitchBendOrder: [] });
    const output = join(root, 'no-bends.dawproject'); await writeDawProject(project, output, () => undefined); const archive = unzipSync(await readFile(output)); expect(JSON.parse(strFromU8(archive['fallback-report.json']))).not.toHaveProperty('midiPitchBends');
  });

  it('shares Notes and supported controls without labeling mapped bends as omitted', async () => {
    const project = createProject('song'); const clip = addClip(project); control(clip, 7, 15, 240, 0.123456789); const unsupported = control(clip, 127, 15, 120); bends(clip, [[480, 0.5, 15]]); const result = await snapshot('controls-and-bends.xml', project);
    expect(result.xml).toContain('<Target expression="channelController" channel="15" controller="7"/>'); expect(targets(result.xml)).toHaveLength(1); expect(retained(result, clip)).toEqual({ controls: { [unsupported.id]: unsupported }, controlOrder: [unsupported.id], pitchBends: {}, pitchBendOrder: [] }); expect(transfers(result)[0].original).toEqual({ pitchBends: clip.pitchBends, pitchBendOrder: clip.pitchBendOrder });
  });

  it('binds collapsed descendant transfers to the original track and clip', async () => {
    const project = createProject('song'); const child = project.tracks[project.trackOrder[0]]; const folder = createTrack('folder', 'Collapsed', '#fff'); folder.collapsed = true; folder.childTrackIds = [child.id]; child.parentId = folder.id; project.tracks[folder.id] = folder; project.trackOrder = [folder.id, ...project.trackOrder.filter(id => id !== child.id)];
    const clip = addClip(project, child.id); bends(clip, [[120, 0, 15]]); const result = await snapshot('nested-bends.xml', project); expect(targets(result.xml)[0].points[0].value).toBe(0.5); expect(transfers(result)[0]).toMatchObject({ sourceTrackId: child.id, sourceClipId: clip.id });
  });

  it('retains mapped and withheld originals and explicit limitations in the actual archive and returned feedback', async () => {
    const project = createProject('song'); const clip = addClip(project); const events = bends(clip, [[240, -0.25, 15], [480, 0.25, 0], [240, 1, 15]]); clip.pitchBendOrder = [events[2].id, events[1].id, events[0].id]; control(clip, 6, 15); const before = structuredClone(project);
    const output = join(root, 'mixed.dawproject'); const returned = await writeDawProject(project, output, () => undefined); const archive = unzipSync(await readFile(output)); const xml = strFromU8(archive['project.xml']); const report = JSON.parse(strFromU8(archive['fallback-report.json'])) as { midiPitchBends: BendTransfer[]; warnings: string[]; omissions: ReturnType<typeof dawProjectXml>['omissions'] };
    expect(targets(xml).map(target => target.channel)).toEqual([0]); expect(report.midiPitchBends[0].original).toEqual({ pitchBends: clip.pitchBends, pitchBendOrder: clip.pitchBendOrder }); expect(report.midiPitchBends[0].channels).toEqual([{ channel: 15, disposition: 'withheld-sequence-state' }, { channel: 0, disposition: 'mapped-normalized-position' }]);
    const omitted = report.omissions.find(value => value.kind === 'midi-controllers')!.data as Pick<MidiClip, 'pitchBends' | 'pitchBendOrder'>; expect(omitted.pitchBendOrder).toEqual([events[2].id, events[0].id]); expect(omitted.pitchBends[events[1].id]).toBeUndefined();
    expect(returned.fallbackReport.split('\n')).toEqual(report.warnings); expect(returned.fallbackReport).toContain('positions are transferred'); assertLimits(returned.fallbackReport); report.midiPitchBends[0].original.pitchBendOrder.reverse(); expect(project).toEqual(before);
  });

  it('exposes bend limitations through the existing DAWproject job warnings with inert dependencies', async () => {
    const project = createProject('song'); const clip = addClip(project); bends(clip, [[120, 0.25, 0]]); const jobs = new Map<string, AsyncJob>(); const emitter = new EventEmitter();
    const projects = Object.assign(emitter, { upsertJob(job: AsyncJob) { jobs.set(job.id, structuredClone(job)); emitter.emit('fixture-job', job); }, getJob(id: string) { return jobs.get(id); }, getProject(id: string) { return id === project.id ? project : undefined; }, getAssetSource: vi.fn(() => undefined) });
    const audio = { render: vi.fn(() => { throw new Error('Audio rendering must not run in this fixture.'); }) };
    const manager = new ExportManager(projects as unknown as ProjectService, audio as unknown as AudioEngineController, {} as AuthorityManager);
    const terminal = new Promise<AsyncJob>((resolve, reject) => { const timeout = setTimeout(() => reject(new Error('Injected export did not settle.')), 5000); emitter.on('fixture-job', (job: AsyncJob) => { if (['completed', 'failed'].includes(job.status)) { clearTimeout(timeout); resolve(job); } }); });
    manager.start({ kind: 'dawproject', projectId: project.id, destination: join(root, 'job-feedback') }); const job = await terminal;
    expect(job.status).toBe('completed'); const result = job.result as { warnings: string[]; fallbackReport: string }; expect(result.warnings.join('\n')).toBe(result.fallbackReport); expect(result.fallbackReport).toContain('positions are transferred'); assertLimits(result.fallbackReport); expect(audio.render).not.toHaveBeenCalled(); expect(projects.getAssetSource).not.toHaveBeenCalled();
  });

  it.each(['duplicate', 'omitted', 'unknown', 'mismatched-id'])('rejects a malformed %s bend order before replacing the destination', async variant => {
    const project = createProject('song'); const clip = addClip(project); const [event] = bends(clip, [[120, 0.25, 0]]);
    if (variant === 'duplicate') clip.pitchBendOrder.push(event.id); if (variant === 'omitted') clip.pitchBendOrder = []; if (variant === 'unknown') clip.pitchBendOrder = ['missing']; if (variant === 'mismatched-id') event.id = 'other';
    const output = join(root, `order-${variant}.dawproject`); const original = Buffer.from('previous archive'); await writeFile(output, original); await expect(writeDawProject(project, output, () => undefined)).rejects.toThrow('invalid pitch-bend order'); expect(await readFile(output)).toEqual(original);
  });

  const malformed = [
    ['value-low', 'value', -1.0001], ['value-high', 'value', 1.0001], ['value-nan', 'value', NaN], ['value-infinite', 'value', Infinity],
    ['channel-low', 'channel', -1], ['channel-high', 'channel', 16], ['channel-fraction', 'channel', 0.5], ['channel-nan', 'channel', NaN],
    ['tick-low', 'tick', -1], ['tick-fraction', 'tick', 0.5], ['tick-infinite', 'tick', Infinity],
  ] as const;
  it.each(malformed)('rejects raw %s even on withheld targets before replacing the destination', async (name, field, value) => {
    const project = createProject('song'); const clip = addClip(project); const [event] = bends(clip, [[120, 0.25, 0]]); event[field] = value; control(clip, 6, 0);
    const output = join(root, `${name}.dawproject`); const original = Buffer.from('previous archive'); await writeFile(output, original); await expect(writeDawProject(project, output, () => undefined)).rejects.toThrow('invalid pitch-bend event'); expect(await readFile(output)).toEqual(original);
  });

  it('rejects corrupt control order in a different stored clip before exporting eligible bends', async () => {
    const project = createProject('song'); const clip = addClip(project); bends(clip, [[120, 0.25, 0]]); const state = addClip(project, clip.trackId); const event = control(state, 121, 0); state.controlOrder = [event.id, event.id];
    expect(() => dawProjectXml(project)).toThrow('invalid control order');
  });
});
