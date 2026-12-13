import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { createProject, entityBase, validateProjectIntegrity, type MidiClip } from '@aimuse/core';
import { dawProjectXml } from '../../src/main/dawproject-xml';
import { writeDawProject } from '../../src/main/dawproject-archive';

function fixture() {
  const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
  const note = { ...entityBase('note'), startTick: 120, durationTicks: 240, pitch: 60, channel: 15, velocity: 0.8, releaseVelocity: 0.5, probability: 1 };
  const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', trackId: track.id, name: 'Controller & notes', color: track.color, startTick: 1920, durationTicks: 2400, muted: false, gainDb: 0, loopEnabled: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
  project.clips[clip.id] = clip; track.clipIds.push(clip.id); return { project, clip, note };
}
function controls(clip: MidiClip, values: Array<[number, number, number, number]>) {
  const events = values.map(([tick, controller, value, channel]) => ({ ...entityBase('cc'), tick, controller, value, channel }));
  clip.controls = Object.fromEntries(events.map(event => [event.id, event])); clip.controlOrder = events.map(event => event.id); return events;
}
function expressions(xml: string) {
  return [...xml.matchAll(/<Points\b([^>]*)><Target expression="channelController" channel="(\d+)" controller="(\d+)"\/>(.*?)<\/Points>/g)].map(match => ({
    unit: match[1].match(/unit="([^"]+)"/)?.[1], channel: Number(match[2]), controller: Number(match[3]),
    points: [...match[4].matchAll(/<RealPoint time="([^"]+)" value="([^"]+)" interpolation="([^"]+)"\/>/g)].map(point => ({ time: Number(point[1]), value: Number(point[2]), interpolation: point[3] })),
  }));
}

describe('DAWproject independent MIDI controller expressions', () => {
  it('exports CC1/7/10/11/64 as channel-scoped normalized hold timelines without changing source content', () => {
    const { project, clip } = fixture(); controls(clip, [[0, 1, 0, 0], [240, 7, 0.25, 15], [480, 10, 0.5, 0], [960, 11, 0.75, 15], [1920, 64, 1, 15]]);
    validateProjectIntegrity(project); const before = structuredClone(project); const result = dawProjectXml(project);
    expect(expressions(result.xml)).toEqual([
      { unit: 'normalized', channel: 0, controller: 1, points: [{ time: 0, value: 0, interpolation: 'hold' }] },
      { unit: 'normalized', channel: 15, controller: 7, points: [{ time: 0.25, value: 0.25, interpolation: 'hold' }] },
      { unit: 'normalized', channel: 0, controller: 10, points: [{ time: 0.5, value: 0.5, interpolation: 'hold' }] },
      { unit: 'normalized', channel: 15, controller: 11, points: [{ time: 1, value: 0.75, interpolation: 'hold' }] },
      { unit: 'normalized', channel: 15, controller: 64, points: [{ time: 2, value: 1, interpolation: 'hold' }] },
    ]);
    expect(result.xml).toContain('<Note time="0.125"'); expect(result.omissions.filter(item => item.kind === 'midi-controllers')).toEqual([]); expect(project).toEqual(before);
  });

  it('separates channel/controller targets and preserves saved-order ties even when record keys disagree', () => {
    const { project, clip } = fixture(); const events = controls(clip, [[960, 11, 0.8, 15], [240, 11, 0.25, 15], [240, 11, 0.75, 15], [240, 11, 0.5, 0], [240, 7, 1, 15]]);
    clip.controlOrder = [events[0].id, events[2].id, events[1].id, events[3].id, events[4].id]; const before = structuredClone(clip);
    const values = expressions(dawProjectXml(project).xml); expect(values).toHaveLength(3);
    expect(values.find(value => value.channel === 15 && value.controller === 11)!.points).toEqual([{ time: 0.25, value: 0.75, interpolation: 'hold' }, { time: 0.25, value: 0.25, interpolation: 'hold' }, { time: 1, value: 0.8, interpolation: 'hold' }]);
    expect(values.find(value => value.channel === 0)!.points[0].value).toBe(0.5); expect(clip).toEqual(before);
  });

  it('retains unmapped controller sequences and pitch bends with their original relative order and independent data', () => {
    const { project, clip } = fixture(); const events = controls(clip, [[0, 101, 0, 15], [0, 100, 0, 15], [0, 6, 2 / 127, 15], [0, 11, 0.8, 15], [0, 101, 1, 15], [0, 100, 1, 15], [960, 127, 1, 15]]);
    clip.controls = Object.fromEntries([...events].reverse().map(event => [event.id, event]));
    const bend = { ...entityBase('bend'), tick: 480, value: -0.25, channel: 15 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder = [bend.id];
    validateProjectIntegrity(project); const result = dawProjectXml(project); expect(expressions(result.xml)).toHaveLength(1); expect(expressions(result.xml)[0].controller).toBe(11);
    const data = result.omissions.find(item => item.kind === 'midi-controllers')!.data as Pick<MidiClip, 'controls' | 'controlOrder' | 'pitchBends' | 'pitchBendOrder'>;
    expect(data.controlOrder).toEqual(events.filter(event => event.controller !== 11).map(event => event.id));
    expect(Object.keys(data.controls)).toEqual(Object.keys(clip.controls).filter(id => clip.controls[id].controller !== 11)); expect(data.pitchBends).toEqual(clip.pitchBends); expect(data.pitchBendOrder).toEqual([bend.id]);
    expect(data.controls[events[3].id]).toBeUndefined(); data.controls[events[0].id].value = 1; data.pitchBends[bend.id].value = 0;
    expect(events[0].value).toBe(0); expect(bend.value).toBe(-0.25);
  });

  it('keeps controllers local to the MIDI clip while preserving mute, loop, fade and note geometry', () => {
    const { project, clip } = fixture(); clip.loopEnabled = true; clip.loopLengthTicks = 960; clip.muted = true; clip.fadeIn.durationTicks = 120; clip.fadeOut.durationTicks = 240;
    controls(clip, [[120, 64, 0.5, 15], [480, 64, 0.499, 15]]); const result = dawProjectXml(project);
    expect(result.xml).toContain('time="2" duration="2.5" contentTimeUnit="beats" playStart="0" loopStart="0" loopEnd="1" enable="false" fadeTimeUnit="beats" fadeInTime="0.125" fadeOutTime="0.25"');
    expect(result.xml).toMatch(/name="Controller &amp; notes"><Lanes timeUnit="beats"[^>]*><Notes timeUnit="beats"/);
    expect(expressions(result.xml)[0].points).toEqual([{ time: 0.125, value: 0.5, interpolation: 'hold' }, { time: 0.5, value: 0.499, interpolation: 'hold' }]);
    expect(result.xml).toContain('<Note time="0.125" duration="0.25" channel="15" key="60" vel="0.8" rel="0.5"/>');
  });

  it('exports a controller-only phrase and leaves an ordinary note-only phrase in its existing representation', () => {
    const { project, clip } = fixture(); const ordinary = dawProjectXml(project).xml; expect(ordinary).toMatch(/name="Controller &amp; notes"><Notes timeUnit="beats"/); expect(expressions(ordinary)).toEqual([]);
    clip.notes = {}; clip.noteOrder = []; controls(clip, [[30, 7, 0.3, 0]]); const result = dawProjectXml(project);
    expect(result.xml).not.toContain('<Note time='); expect(expressions(result.xml)[0].points).toEqual([{ time: 0.03125, value: 0.3, interpolation: 'hold' }]);
  });

  it('keeps sequence-sensitive-only controllers out of expression XML and preserves the original note representation', () => {
    const { project, clip } = fixture(); controls(clip, [[0, 6, 0.8, 0]]); const result = dawProjectXml(project);
    expect(expressions(result.xml)).toEqual([]); expect(result.xml).toMatch(/name="Controller &amp; notes"><Notes timeUnit="beats"/);
    expect(result.omissions).toContainEqual(expect.objectContaining({ kind: 'midi-controllers', data: expect.objectContaining({ controls: clip.controls, controlOrder: clip.controlOrder }) }));
  });

  it('writes expression XML and unmapped records into the real archive, preserving it when later control order is invalid', async () => {
    const { project, clip } = fixture(); const events = controls(clip, [[0, 101, 0, 15], [0, 100, 0, 15], [240, 64, 1, 15], [480, 64, 0, 15]]);
    validateProjectIntegrity(project); const root = await mkdtemp(join(tmpdir(), 'aimuse-daw-midi-')); const destination = join(root, 'controllers.dawproject');
    try {
      await writeDawProject(project, destination, () => undefined); const bytes = await readFile(destination); const members = unzipSync(bytes);
      const xml = strFromU8(members['project.xml']); const report = JSON.parse(strFromU8(members['fallback-report.json']));
      expect(expressions(xml)[0]).toEqual({ unit: 'normalized', channel: 15, controller: 64, points: [{ time: 0.25, value: 1, interpolation: 'hold' }, { time: 0.5, value: 0, interpolation: 'hold' }] });
      expect(report.omissions.find((entry: { kind: string }) => entry.kind === 'midi-controllers').data.controlOrder).toEqual(events.slice(0, 2).map(event => event.id));
      clip.controlOrder.pop(); const before = structuredClone(project);
      await expect(writeDawProject(project, destination, () => undefined)).rejects.toThrow(/invalid control order/); expect(await readFile(destination)).toEqual(bytes); expect(project).toEqual(before);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it.each(['missing', 'duplicate', 'unlisted'] as const)('rejects a %s control order without mutating the source', mode => {
    const { project, clip } = fixture(); const [event] = controls(clip, [[0, 11, 0.5, 0]]);
    if (mode === 'missing') clip.controlOrder = ['missing']; if (mode === 'duplicate') clip.controlOrder.push(event.id); if (mode === 'unlisted') clip.controlOrder = [];
    const before = structuredClone(project); expect(() => dawProjectXml(project)).toThrow(/invalid control order/); expect(project).toEqual(before);
  });
});
