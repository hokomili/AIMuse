import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, createTrack, entityBase, normalizeTrackAutomationValue, ticksToSamples, type AIMuseProject, type AutomationLane, type AutomationPoint, type MidiClip, type Track } from '@aimuse/core';
import { applyTrackFader } from '../../src/main/track-fader';
import { renderProjectToWav } from '../../src/main/project-renderer';
import { decodeWav } from '../../src/main/wav';
import { saveProjectFolder, readProjectFolder, packProjectFolder, unpackProjectPack } from '../../src/main/persistence';
import { normalizeLoudness } from '../../src/main/loudness-normalization';

function lane(project: AIMuseProject, track: Track, parameter: 'gainDb' | 'pan', points: Array<[number, number, AutomationPoint['curve']?, number?]>): AutomationLane {
  const values = points.map(([tick, value, curve = 'linear', tension]) => ({ ...entityBase('point'), tick, value: normalizeTrackAutomationValue(parameter, value), curve, tension }));
  const result: AutomationLane = { ...entityBase('lane'), trackId: track.id, target: { kind: 'track', parameter }, points: Object.fromEntries(values.map(point => [point.id, point])), pointOrder: values.map(point => point.id), armed: false, visible: false };
  project.automationLanes[result.id] = result; track.automationLaneIds.push(result.id);
  return result;
}
function fixture() {
  const project = createProject('song'); const track = project.tracks[project.trackOrder[0]]; const master = Object.values(project.tracks).find(track => track.kind === 'master')!;
  const note = { ...entityBase('note'), startTick: 0, durationTicks: 3840, pitch: 69, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
  const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Automation tone', trackId: track.id, color: track.color, startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
  project.clips[clip.id] = clip; track.clipIds.push(clip.id);
  return { project, track, master };
}
function unity(frames: number): [Float32Array, Float32Array] { return [new Float32Array(frames).fill(1), new Float32Array(frames).fill(1)]; }

describe('rendered track automation', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-automation-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function render(project: AIMuseProject, options: Partial<Parameters<typeof renderProjectToWav>[0]> = {}) {
    const destination = join(root, `${sequence++}.wav`);
    await renderProjectToWav({ project, destination, endTick: 3840, ...options });
    return decodeWav(await readFile(destination));
  }

  it('uses static values before the first point, exact hold boundaries, and the last equal-tick point', () => {
    const { project, track } = fixture(); track.gainDb = -3;
    lane(project, track, 'gainDb', [[480, -6, 'hold'], [960, -18], [960, -12], [1440, 0]]);
    const pcm = unity(48001); applyTrackFader(pcm, track, project);
    for (const [frame, db] of [[0, -3], [11999, -3], [12000, -6], [23999, -6], [24000, -12], [30000, -6], [36000, 0], [48000, 0]]) expect(pcm[0][frame]).toBeCloseTo(10 ** (db / 20), 6);
    track.mute = true; const muted = unity(48001); applyTrackFader(muted, track, project); expect(muted[0].every(value => value === 0)).toBe(true);
  });

  it.each([44100, 48000, 96000] as const)('interpolates in musical ticks across tempo changes at %i Hz and preserves range offsets', rate => {
    const { project, track } = fixture(); project.settings.sampleRate = rate;
    const tempo = { ...entityBase('tempo'), tick: 960, bpm: 60, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    lane(project, track, 'gainDb', [[0, -24], [1920, 0]]); lane(project, track, 'pan', [[0, -1], [1920, 1]]);
    const pcm = unity(ticksToSamples(project, 2400)); applyTrackFader(pcm, track, project);
    expect(pcm[0][ticksToSamples(project, 960)]).toBeCloseTo(10 ** (-12 / 20), 6);
    expect(pcm[1][ticksToSamples(project, 480)]).toBeCloseTo(10 ** (-18 / 20) * Math.cos(Math.PI / 4), 6);
    expect(pcm[1][ticksToSamples(project, 1440)]).toBeCloseTo(10 ** (-6 / 20), 6);
    const offset = ticksToSamples(project, 1200); const partial = unity(pcm[0].length - offset); applyTrackFader(partial, track, project, offset);
    expect(partial).toEqual(pcm.map(channel => channel.slice(offset)));
  });

  it('uses bounded Bezier tension and rejects ambiguous or unsupported processing', async () => {
    const { project, track } = fixture(); const volume = lane(project, track, 'gainDb', [[0, -24, 'bezier', 1], [1920, 0]]);
    const pcm = unity(48001); applyTrackFader(pcm, track, project);
    expect(pcm[0][24000]).toBeCloseTo(10 ** (-6 / 20), 6);
    expect(pcm[0].every(value => value >= 10 ** (-24 / 20) - 1e-7 && value <= 1)).toBe(true);
    volume.points[volume.pointOrder[0]].tension = -1; const slow = unity(48001); applyTrackFader(slow, track, project); expect(slow[0][24000]).toBeCloseTo(10 ** (-18 / 20), 6);
    const duplicate = lane(project, track, 'gainDb', [[0, 0]]); await expect(render(project)).rejects.toThrow('multiple populated lanes');
    delete project.automationLanes[duplicate.id]; track.automationLaneIds.pop();
    volume.points[volume.pointOrder[0]].value = 4; await expect(render(project)).rejects.toThrow('normalized values');
    volume.points[volume.pointOrder[0]].value = 0.5; volume.target = { kind: 'device', deviceId: 'missing-device', parameterId: 'gain' };
    await expect(render(project)).rejects.toThrow('device automation is not supported');
  });

  it('follows a linear tempo ramp in musical ticks, with identical cropped audio', async () => {
    const { project, track } = fixture(); project.tempoEvents[project.tempoOrder[0]].curve = 'linear';
    const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 240, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    lane(project, track, 'gainDb', [[0, -24], [1920, 0]]);
    const pcm = unity(ticksToSamples(project, 1920) + 1); applyTrackFader(pcm, track, project);
    expect(pcm[0][ticksToSamples(project, 960)]).toBeCloseTo(10 ** (-12 / 20), 4);
    const full = await render(project); const range = await render(project, { startTick: 960 });
    expect(range.data).toEqual(full.data.map(channel => channel.slice(ticksToSamples(project, 960))));
  });

  it('shares automation across full/range playback, routed buses and raw stems', async () => {
    const { project, track, master } = fixture(); const bus = createTrack('aux', 'Automated bus', '#fff'); project.tracks[bus.id] = bus; project.trackOrder.push(bus.id); track.routing.outputTrackId = bus.id;
    const baseline = await render(project);
    lane(project, track, 'gainDb', [[0, -6], [3840, 0]]); lane(project, bus, 'gainDb', [[0, -12, 'hold']]); lane(project, master, 'pan', [[0, -1], [3840, 1]]);
    const full = await render(project); const partial = await render(project, { startTick: 960 });
    expect(partial.data).toEqual(full.data.map(channel => channel.slice(24000)));
    const stem = await render(project, { trackIds: [track.id], stem: true }); const busStem = await render(project, { trackIds: [bus.id], stem: true });
    for (const i of [701, 3701, 48301, 71011]) {
      expect(stem.data[0][i]).toBeCloseTo(baseline.data[0][i] * 10 ** ((-6 + 6 * i / 96000) / 20), 7);
      expect(busStem.data[0][i]).toBeCloseTo(stem.data[0][i] * 10 ** (-12 / 20), 7);
    }
  });

  it('normalizes before master automation with absolute range position and correct mono pan ordering', async () => {
    const { project, master } = fixture();
    const raw = await render(project, { startTick: 960, skipMasterFader: true });
    const reference = normalizeLoudness(structuredClone(raw), -14, master, { project, startTick: 960 });
    lane(project, master, 'gainDb', [[0, 0, 'hold'], [960, -18, 'hold']]);
    const result = normalizeLoudness(structuredClone(raw), -14, master, { project, startTick: 960 });
    expect(result.loudness.masterAutomation).toEqual(['gainDb']);
    expect(result.loudness.normalized.integratedLufs).toBeCloseTo(reference.loudness.normalized.integratedLufs!, 6);
    expect(result.loudness.output.integratedLufs).toBeCloseTo(reference.loudness.output.integratedLufs! - 18, 4);
    project.settings.channelLayout = 'mono'; lane(project, master, 'pan', [[0, -1]]);
    const stereo = structuredClone(raw); stereo.data[1] = Float32Array.from(stereo.data[0], value => -value);
    const mono = normalizeLoudness(stereo, -14, master, { project, startTick: 960 });
    const output = decodeWav(mono.wav); expect(output.channels).toBe(1);
    expect(output.data[0].some(value => Math.abs(value) > 0.001)).toBe(true);
    expect(output.data[0][101]).toBeCloseTo(raw.data[0][101] * 10 ** (-18 / 20) / 2, 7);
  });
  it('bypasses gain and pan independently, preserving hidden/unarmed legacy playback and exact static output', async () => {
    const { project, track } = fixture(); track.gainDb = -3; track.pan = -0.25;
    const baseline = await render(project); const volume = lane(project, track, 'gainDb', [[0, -18, 'hold']]); const pan = lane(project, track, 'pan', [[0, 1]]);
    const active = await render(project); expect(active.data[0].every(value => Math.abs(value) < 1e-12)).toBe(true);
    volume.bypassed = true; const onlyPan = unity(20); applyTrackFader(onlyPan, track, project); expect(onlyPan[1][0]).toBeCloseTo(10 ** (-3 / 20), 6); expect(onlyPan[0][0]).toBeCloseTo(0, 10);
    volume.bypassed = false; pan.bypassed = true; const onlyVolume = unity(20); applyTrackFader(onlyVolume, track, project); expect(onlyVolume[0][0]).toBeCloseTo(10 ** (-18 / 20), 6); expect(onlyVolume[1][0]).toBeCloseTo(10 ** (-18 / 20) * Math.cos(Math.PI / 8), 6);
    volume.bypassed = true; expect((await render(project)).data).toEqual(baseline.data);
    volume.bypassed = false; pan.bypassed = false; expect((await render(project)).data).toEqual(active.data);
  });

  it('excludes bypassed duplicates and unsupported device lanes while rejecting them when re-enabled', async () => {
    const { project, track } = fixture(); const volume = lane(project, track, 'gainDb', [[0, -6]]); const reference = await render(project);
    const duplicate = lane(project, track, 'gainDb', [[0, -18]]); duplicate.bypassed = true; expect((await render(project)).data).toEqual(reference.data);
    duplicate.bypassed = false; await expect(render(project)).rejects.toThrow('multiple populated lanes');
    volume.bypassed = true; expect((await render(project)).data[0][701]).toBeCloseTo(reference.data[0][701] * 10 ** (-12 / 20), 7);
    duplicate.target = { kind: 'device', deviceId: 'renderer-only-unsupported-target', parameterId: 'gain' }; duplicate.bypassed = true;
    const baseline = await render(project); duplicate.bypassed = false; await expect(render(project)).rejects.toThrow('device automation is not supported'); duplicate.bypassed = true; expect((await render(project)).data).toEqual(baseline.data);
  });

  it('round-trips bypass states, point identities and legacy omissions through project folders and packs', async () => {
    const { project, track, master } = fixture(); const volume = lane(project, track, 'gainDb', [[0, -18], [1920, -3]]); volume.bypassed = true;
    const pan = lane(project, track, 'pan', [[0, -1]]); pan.bypassed = false; const legacy = lane(project, master, 'gainDb', [[0, 0]]);
    const expected = structuredClone(project.automationLanes); const rendered = await render(project);
    const saved = await saveProjectFolder(project, join(root, 'Bypass'), { appVersion: 'test' }); const loaded = await readProjectFolder(saved.projectPath);
    expect(loaded.project.automationLanes).toEqual(expected); expect(Object.hasOwn(loaded.project.automationLanes[legacy.id], 'bypassed')).toBe(false); expect((await render(loaded.project)).data).toEqual(rendered.data);
    const pack = await packProjectFolder(saved.projectPath, join(root, 'Bypass.aimusepack')); const unpacked = await unpackProjectPack(pack, join(root, 'Reopened.aimuse')); const reopened = await readProjectFolder(unpacked);
    expect(reopened.project.automationLanes).toEqual(expected); expect((await render(reopened.project)).data).toEqual(rendered.data);
  });

  it('applies bypass to routed buses, raw stems and cropped master normalization reports', async () => {
    const { project, track, master } = fixture(); const bus = createTrack('aux', 'Bypass bus', '#fff'); project.tracks[bus.id] = bus; project.trackOrder.push(bus.id); track.routing.outputTrackId = bus.id;
    const baseline = await render(project); const baselineStem = await render(project, { trackIds: [bus.id], stem: true });
    const volume = lane(project, track, 'gainDb', [[0, -12]]); volume.bypassed = true; const busVolume = lane(project, bus, 'gainDb', [[0, -24]]); busVolume.bypassed = true;
    const masterVolume = lane(project, master, 'gainDb', [[0, -18]]); masterVolume.bypassed = true;
    expect((await render(project)).data).toEqual(baseline.data); expect((await render(project, { trackIds: [bus.id], stem: true })).data).toEqual(baselineStem.data);
    const raw = await render(project, { startTick: 960, skipMasterFader: true }); const bypassed = normalizeLoudness(structuredClone(raw), -14, master, { project, startTick: 960 });
    expect(bypassed.loudness.masterAutomation).toEqual([]); expect(bypassed.loudness.output.integratedLufs).toBeCloseTo(bypassed.loudness.normalized.integratedLufs!, 6);
    masterVolume.bypassed = false; const active = normalizeLoudness(structuredClone(raw), -14, master, { project, startTick: 960 }); expect(active.loudness.masterAutomation).toEqual(['gainDb']); expect(active.loudness.output.integratedLufs).toBeCloseTo(bypassed.loudness.output.integratedLufs! - 18, 4);
  });

});
