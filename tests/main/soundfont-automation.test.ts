import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, entityBase, ticksToSamples, type AIMuseProject, type AutomationLane, type AutomationPoint, type Device, type MidiClip } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { deviceAutomationDescriptor } from '../../src/common/device-automation-parameters';
import { renderAutomation } from '../../src/main/render-automation';
import { renderProjectToWav, type ProjectRenderRequest } from '../../src/main/project-renderer';
import { decodeWav } from '../../src/main/wav';

function fixture(rate: 44100 | 48000 | 96000 = 48000) {
  const project = createProject('song', 'SoundFont automation'); project.settings.sampleRate = rate; const track = project.tracks[project.trackOrder[0]];
  const device = makeBuiltinDevice(track.id, 'soundfont'); project.devices[device.id] = device; track.deviceIds.push(device.id);
  const note = { ...entityBase('note'), startTick: 0, durationTicks: 1920, pitch: 60, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
  const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Piano phrase', trackId: track.id, startTick: 0, durationTicks: 1920, color: track.color, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
  project.clips[clip.id] = clip; track.clipIds.push(clip.id); return { project, track, device, clip, note };
}
function lane(project: AIMuseProject, device: Device, values: Array<[number, number, AutomationPoint['curve']?, number?]>) {
  const descriptor = deviceAutomationDescriptor(device, 'gain')!;
  const points = values.map(([tick, native, curve = 'linear', tension]) => ({ ...entityBase('point'), tick, value: descriptor.max === descriptor.min ? 0 : (native - descriptor.min) / (descriptor.max - descriptor.min), curve, tension }));
  const result: AutomationLane = { ...entityBase('lane'), trackId: device.trackId, target: { kind: 'device', deviceId: device.id, parameterId: 'gain' }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false };
  project.automationLanes[result.id] = result; project.tracks[device.trackId].automationLaneIds.push(result.id); return result;
}
function closePCM(actual: Float32Array[], expected: Float32Array[]) {
  expect(actual.map(channel => channel.length)).toEqual(expected.map(channel => channel.length));
  for (let c = 0; c < actual.length; c++) { let error = 0; for (let i = 0; i < actual[c].length; i++) error = Math.max(error, Math.abs(actual[c][i] - expected[c][i])); expect(error).toBeLessThan(2e-7); }
}
const energy = (data: Float32Array) => data.reduce((sum, value) => sum + value * value, 0);

describe('SoundFont gain automation', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-soundfont-automation-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function render(project: AIMuseProject, options: Partial<ProjectRenderRequest> = {}) {
    const destination = join(root, `${sequence++}.wav`); await renderProjectToWav({ project, destination, endTick: 1920, ...options }); return decodeWav(await readFile(destination)).data;
  }
  it.each([44100, 48000, 96000] as const)('preserves static and constant-lane PCM at %i Hz, including legacy defaults', async rate => {
    const { project, device, clip } = fixture(rate); clip.gainDb = -3.75; device.parameters = {}; const before = structuredClone(project); const legacy = await render(project); expect(project).toEqual(before);
    const automation = lane(project, device, [[0, 0]]); expect(await render(project)).toEqual(legacy); expect(device.parameters).toEqual({});
    automation.bypassed = true; expect(await render(project)).toEqual(legacy); delete project.automationLanes[automation.id]; project.tracks[device.trackId].automationLaneIds = [];
    device.parameters = makeBuiltinDevice(device.trackId, 'soundfont').parameters;
    for (const value of [-48, -6, 12]) { device.parameters.gain.value = value; const baseline = await render(project); const current = lane(project, device, [[0, value]]); expect(await render(project)).toEqual(baseline); delete project.automationLanes[current.id]; project.tracks[device.trackId].automationLaneIds = []; }
  });
  it('evaluates gain at absolute frames across reversed clip order, overlaps and loop restarts', async () => {
    const { project, track, device, clip } = fixture(); clip.loopEnabled = true; clip.loopLengthTicks = 480;
    const later = structuredClone(clip); later.id = 'later'; later.startTick = 720; later.durationTicks = 1200; later.gainDb = -4; project.clips[later.id] = later; track.clipIds.unshift(later.id);
    const baseline = await render(project); lane(project, device, [[240, -6, 'hold'], [960, -24, 'hold'], [1440, 6, 'hold']]);
    const actual = await render(project); const boundaries = [240, 960, 1440].map(tick => ticksToSamples(project, tick));
    closePCM(actual, baseline.map(channel => channel.map((value, frame) => value * 10 ** ((frame < boundaries[0] ? 0 : frame < boundaries[1] ? -6 : frame < boundaries[2] ? -24 : 6) / 20))));
    for (const [start, end] of [[0, 240], [240, 960], [960, 1440], [1440, 1920]]) expect(energy(actual[0].slice(ticksToSamples(project, start), ticksToSamples(project, end)))).toBeGreaterThan(1e-6);
    const crop = await render(project, { startTick: 960 }); expect(crop).toEqual(actual.map(channel => channel.slice(ticksToSamples(project, 960))));
  });
  it('maps Bezier gain in musical ticks through tempo ramps and last equal-tick precedence', async () => {
    const { project, device } = fixture(); project.tempoEvents[project.tempoOrder[0]].curve = 'linear';
    const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 60, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    const baseline = await render(project); lane(project, device, [[0, -24, 'bezier', 1], [960, -12], [960, 0, 'hold']]); const actual = await render(project); const boundary = ticksToSamples(project, 960);
    closePCM(actual, baseline.map(channel => channel.map((value, frame) => { const x = Math.min(1, 4 * (1 - Math.exp(-frame / (project.settings.sampleRate * 2)))); const db = frame >= boundary ? 0 : -24 + 12 * (2 * x - x * x); return value * 10 ** (db / 20); })));
    expect(await render(project, { startTick: 720 })).toEqual(actual.map(channel => channel.slice(ticksToSamples(project, 720))));
  });
  it('preserves note envelopes, controllers, bend and clip fades while applying gain', async () => {
    const { project, device, clip, note } = fixture(); note.durationTicks = 480; clip.gainDb = -4; clip.fadeIn.durationTicks = 120; clip.fadeOut.durationTicks = 480;
    for (const [controller, value] of [[7, 0.8], [11, 0.7], [10, 0.2], [64, 1]]) { const cc = { ...entityBase('cc'), tick: 0, controller, value, channel: 0 }; clip.controls[cc.id] = cc; clip.controlOrder.push(cc.id); }
    const bend = { ...entityBase('bend'), tick: 240, value: 0.5, channel: 0 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id);
    const baseline = await render(project); lane(project, device, [[0, 0], [1920, -12]]); const actual = await render(project);
    closePCM(actual, baseline.map(channel => channel.map((value, frame) => value * 10 ** ((-12 * frame / 48000) / 20)))); expect(energy(actual[0].slice(24000))).toBeGreaterThan(1e-5); expect(energy(actual[0])).toBeGreaterThan(energy(actual[1]));
  });
  it('respects narrowed and fixed descriptors with static fallback before the first point', async () => {
    const { project, device } = fixture(); const baseline = await render(project); Object.assign(device.parameters.gain, { min: -12, max: 6, value: -3 }); lane(project, device, [[480, -12, 'hold'], [960, 6]]); const actual = await render(project);
    closePCM(actual, baseline.map(channel => channel.map((value, i) => value * 10 ** ((i < 12000 ? -3 : i < 24000 ? -12 : 6) / 20))));
    project.automationLanes = {}; project.tracks[device.trackId].automationLaneIds = []; Object.assign(device.parameters.gain, { min: -3.12345, max: -3.12345, value: -3.12345, defaultValue: -3.12345 }); const fixed = await render(project); lane(project, device, [[0, -3.12345]]); expect(await render(project)).toEqual(fixed);
  });
  it('applies instrument gain before nonlinear inserts and track/master faders without doubling it', async () => {
    const { project, track, device } = fixture(); const saturator = makeBuiltinDevice(track.id, 'saturator'); saturator.parameters.drive.value = 24; project.devices[saturator.id] = saturator; track.deviceIds.push(saturator.id); track.gainDb = -3; const master = Object.values(project.tracks).find(value => value.kind === 'master')!; master.gainDb = -6;
    device.parameters.gain.value = -12; const quiet = await render(project); device.parameters.gain.value = 0; const loud = await render(project); lane(project, device, [[0, -12]]); expect(await render(project)).toEqual(quiet);
    let wrongOrderError = 0; for (let i = 0; i < quiet[0].length; i++) wrongOrderError = Math.max(wrongOrderError, Math.abs(quiet[0][i] - loud[0][i] * 10 ** (-12 / 20))); expect(wrongOrderError).toBeGreaterThan(0.01);
    const stem = await render(project, { stem: true, trackIds: [track.id] }); closePCM(quiet, stem.map(channel => channel.map(value => value * 10 ** (-6 / 20))));
  });
  it('rejects duplicate/unsupported/malformed lanes before replacing a destination; bypass retains static audio', async () => {
    const { project, device, track } = fixture(); const baseline = await render(project); const first = lane(project, device, [[0, -6]]); const second = lane(project, device, [[0, -12]]); const destination = join(root, 'preserved.wav'); const retained = Buffer.from('retained destination'); await writeFile(destination, retained);
    await expect(renderProjectToWav({ project, destination, endTick: 1920 })).rejects.toThrow('multiple populated'); expect(await readFile(destination)).toEqual(retained);
    second.bypassed = true; first.target = { kind: 'device', deviceId: device.id, parameterId: 'cutoff' }; expect(() => renderAutomation(project, track)).toThrow('supported only');
    first.target = { kind: 'device', deviceId: device.id, parameterId: 'gain' }; device.parameters.gain.automatable = false; expect(() => renderAutomation(project, track)).toThrow('automatable descriptor'); first.bypassed = true; expect(await render(project)).toEqual(baseline);
  });
});
