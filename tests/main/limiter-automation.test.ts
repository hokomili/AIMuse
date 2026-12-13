import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, createTrack, entityBase, ticksToSamples, type AIMuseProject, type AudioClip, type AutomationLane, type AutomationPoint, type Device } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { renderAutomation } from '../../src/main/render-automation';
import { processDevice, type Stereo } from '../../src/main/render-dsp';
import { renderProjectToWav, type ProjectRenderRequest } from '../../src/main/project-renderer';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';

function fixture(rate: 44100 | 48000 | 96000 = 48000) {
  const project = createProject('song', 'Limiter automation'); project.settings.sampleRate = rate; const track = project.tracks[project.trackOrder[0]];
  const device = makeBuiltinDevice(track.id, 'limiter'); project.devices[device.id] = device; track.deviceIds.push(device.id); return { project, track, device };
}
function lane(project: AIMuseProject, device: Device, parameterId: string, values: Array<[number, number, AutomationPoint['curve']?, number?]>): AutomationLane {
  const points = values.map(([tick, value, curve = 'linear', tension]) => ({ ...entityBase('point'), tick, value, curve, tension }));
  const result: AutomationLane = { ...entityBase('lane'), trackId: device.trackId, target: { kind: 'device', deviceId: device.id, parameterId }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false };
  project.automationLanes[result.id] = result; project.tracks[device.trackId].automationLaneIds.push(result.id); return result;
}
const copy = (input: Stereo): Stereo => [input[0].slice(), input[1].slice()];
const normalizedRelease = (seconds: number) => (seconds - 0.001) / 0.999;

describe('Limiter automation', () => {
  it.each([44100, 48000, 96000] as const)('lowers ceilings immediately and recovers through a raised ceiling at %i Hz', rate => {
    const { project, track, device } = fixture(rate); device.parameters.ceiling.value = -6; device.parameters.release.value = 0.08;
    lane(project, device, 'ceiling', [[480, 0, 'hold'], [960, 1]]);
    const first = ticksToSamples(project, 480); const raised = ticksToSamples(project, 960);
    const audio: Stereo = [new Float32Array(rate).fill(2), new Float32Array(rate).fill(-0.5)]; processDevice(audio, device, rate, renderAutomation(project, track).devices.get(device.id));
    expect(audio[0][first - 1]).toBe(Math.fround(10 ** (-6 / 20))); expect(audio[0][first]).toBe(Math.fround(10 ** (-12 / 20)));
    for (const elapsed of [0, 1, Math.round(rate * 0.01), Math.round(rate * 0.08)]) {
      const expected = Math.min(1, 2 * (1 - (1 - 10 ** (-12 / 20) / 2) * Math.exp(-(elapsed + 1) / (rate * 0.08))));
      expect(audio[0][raised + elapsed]).toBeCloseTo(expected, 6);
    }
    for (let i = 0; i < audio[0].length; i++) {
      const ceiling = i < first ? -6 : i < raised ? -12 : 0;
      expect(Math.abs(audio[0][i])).toBeLessThanOrEqual(Math.fround(10 ** (ceiling / 20))); expect(audio[1][i]).toBe(-audio[0][i] / 4);
    }
  });

  it.each([44100, 48000, 96000] as const)('changes release rate without resetting linked gain at %i Hz', rate => {
    const { project, track, device } = fixture(rate); device.parameters.ceiling.value = 0; device.parameters.release.value = 0.1;
    lane(project, device, 'release', [[480, normalizedRelease(0.02), 'hold'], [960, normalizedRelease(0.2)]]);
    const first = ticksToSamples(project, 480); const second = ticksToSamples(project, 960);
    const audio: Stereo = [new Float32Array(rate).fill(0.125), new Float32Array(rate).fill(-0.0625)]; audio[0][0] = 4; processDevice(audio, device, rate, renderAutomation(project, track).devices.get(device.id));
    for (const frame of [1, first - 1, first, first + 200, second, second + 200]) {
      const slow = Math.min(frame, first - 1); const fast = Math.max(0, Math.min(frame, second - 1) - first + 1); const final = Math.max(0, frame - second + 1);
      const expected = 1 - 0.75 * Math.exp(-(slow / 0.1 + fast / 0.02 + final / 0.2) / rate);
      expect(audio[0][frame] / 0.125).toBeCloseTo(expected, 6); expect(audio[1][frame] / -0.0625).toBeCloseTo(expected, 6);
    }
    expect(audio[0][0]).toBe(1); expect(audio[0].subarray(1).every((sample, index) => index === 0 || sample >= audio[0][index])).toBe(true);
  });

  it('preserves constant automation, below-ceiling signed zero and bypass', () => {
    for (const ceiling of [-12, -6, -1, 0]) for (const release of [0.001, 0.08, 1]) {
      const { project, track, device } = fixture(); device.parameters.ceiling.value = ceiling; device.parameters.release.value = release;
      const input: Stereo = [Float32Array.from({ length: 4096 }, (_, i) => i < 10 ? -0 : 3 * Math.sin(i / 13)), Float32Array.from({ length: 4096 }, (_, i) => i < 10 ? 0 : 0.2 * Math.cos(i / 7))];
      const baseline = copy(input); processDevice(baseline, device, 48000); lane(project, device, 'ceiling', [[0, (ceiling + 12) / 12]]); lane(project, device, 'release', [[0, normalizedRelease(release)]]);
      const automated = copy(input); processDevice(automated, device, 48000, renderAutomation(project, track).devices.get(device.id)); expect(automated).toEqual(baseline); expect(Object.is(automated[0][0], -0)).toBe(true);
      device.bypassed = true; const bypass = copy(input); processDevice(bypass, device, 48000, renderAutomation(project, track).devices.get(device.id)); expect(bypass).toEqual(input);
    }
  });

  it('maps narrow/fixed ranges and tempo/Bezier points while retaining sample-peak bounds', () => {
    const { project, track, device } = fixture(); Object.assign(device.parameters.ceiling, { min: -9, max: -3, value: -6, defaultValue: -6 }); Object.assign(device.parameters.release, { min: 0.1, max: 0.1, value: 0.1, defaultValue: 0.1 });
    project.tempoEvents[project.tempoOrder[0]].curve = 'linear'; const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 60, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    lane(project, device, 'ceiling', [[0, 1, 'bezier', 1], [1920, 0]]); lane(project, device, 'release', [[0, 0], [1920, 1]]);
    const frame = ticksToSamples(project, 960); const audio: Stereo = [new Float32Array(frame + 1).fill(2), new Float32Array(frame + 1).fill(4)]; processDevice(audio, device, 48000, renderAutomation(project, track).devices.get(device.id));
    expect(audio[1][frame]).toBeCloseTo(10 ** (-7.5 / 20), 5); expect(audio[0][frame]).toBe(audio[1][frame] / 2);
  });

  it('uses final equal-tick ceilings and remains finite through rapid controls and extreme input', () => {
    const { project, track, device } = fixture(); lane(project, device, 'ceiling', [[0, 1], [0, 0]]); lane(project, device, 'release', [[0, 0], [0, 1]]);
    const input: Stereo = [new Float32Array([0, 2 ** 127, -(2 ** 127), 0.1, -0.1, 0]), new Float32Array(6)]; const audio = copy(input); processDevice(audio, device, 48000, renderAutomation(project, track).devices.get(device.id)); expect(audio[0][1]).toBe(Math.fround(10 ** (-12 / 20))); expect(audio[1].every(value => value === 0)).toBe(true);
    const rapid: Stereo = [Float32Array.from({ length: 4096 }, (_, i) => i % 2 ? 2 ** 127 : -(2 ** 127)), new Float32Array(4096).fill(0.125)];
    processDevice(rapid, device, 48000, { startSample: 0, tickAt: sample => sample, readers: { ceiling: frame => frame % 2 ? -12 : 0, release: frame => frame % 2 ? 1 : 0.001 } });
    for (let i = 0; i < rapid[0].length; i++) expect(Math.abs(rapid[0][i])).toBeLessThanOrEqual(Math.fround(10 ** ((i % 2 ? -12 : 0) / 20)));
    expect(rapid.every(channel => channel.every(Number.isFinite))).toBe(true);
  });

  it.each(['ceiling', 'release'] as const)('rejects invalid %s descriptor ranges and unavailable controls', parameterId => {
    const { project, track, device } = fixture(); lane(project, device, parameterId, [[0, 0.5]]); const descriptor = device.parameters[parameterId]; const original = { ...descriptor };
    descriptor.min -= 0.001; expect(() => renderAutomation(project, track)).toThrow('finite bounds'); Object.assign(descriptor, original); descriptor.max += 0.001; expect(() => renderAutomation(project, track)).toThrow('finite bounds'); Object.assign(descriptor, original); descriptor.automatable = false; expect(() => renderAutomation(project, track)).toThrow('automatable');
  });
});

describe('Limiter automation project rendering', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-limiter-automation-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function source(project: AIMuseProject, trackId: string) {
    const audio: Stereo = [Float32Array.from({ length: 96000 }, (_, i) => i % 12000 < 100 ? 4 : 0.125), Float32Array.from({ length: 96000 }, (_, i) => i % 12000 < 100 ? -1 : -0.0625)];
    const bytes = encodeFloat32Wav(audio, 48000); const path = join(root, `source-${sequence++}.wav`); await writeFile(path, bytes);
    const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Limiter source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked' as const, externalPath: path, sampleRate: 48000, channels: 2, durationSamples: 96000 }; project.assets[asset.id] = asset;
    const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', name: 'Limiter source', trackId, color: '#fff', startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, assetId: asset.id, sourceStartSample: 0, sourceDurationSamples: 96000, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] };
    const track = project.tracks[trackId]; track.kind = 'audio'; project.clips[clip.id] = clip; track.clipIds.push(clip.id);
  }
  async function render(project: AIMuseProject, options: Partial<ProjectRenderRequest> = {}) {
    const destination = join(root, `output-${sequence++}.wav`); await renderProjectToWav({ project, destination, endTick: 3840, ...options }); return decodeWav(await readFile(destination));
  }
  it('retains gain history through repeated/cropped renders and restores static behavior through bypass', async () => {
    const { project, track, device } = fixture(); await source(project, track.id); const baseline = await render(project);
    const ceiling = lane(project, device, 'ceiling', [[0, 1], [3840, 0]]); const release = lane(project, device, 'release', [[0, 1], [3840, 0]]);
    const full = await render(project); expect(full.data).not.toEqual(baseline.data); expect((await render(project)).data).toEqual(full.data); expect((await render(project, { startTick: 1440 })).data).toEqual(full.data.map(channel => channel.slice(36000)));
    ceiling.bypassed = true; release.bypassed = true; expect((await render(project)).data).toEqual(baseline.data); ceiling.bypassed = false; release.bypassed = false; device.bypassed = true; const dry = await render(project); ceiling.bypassed = true; release.bypassed = true; expect((await render(project)).data).toEqual(dry.data);
  });
  it('limits independently in source/bus/master insert order before each fader and normalization input', async () => {
    const { project, track, device } = fixture(); await source(project, track.id);
    const bus = createTrack('aux', 'Limited return', '#fff'); project.tracks[bus.id] = bus; project.trackOrder.push(bus.id); track.routing.outputTrackId = bus.id; bus.gainDb = 3;
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!; master.gainDb = 6;
    const busDevice = makeBuiltinDevice(bus.id, 'limiter'); project.devices[busDevice.id] = busDevice; bus.deviceIds.push(busDevice.id);
    const masterDevice = makeBuiltinDevice(master.id, 'limiter'); project.devices[masterDevice.id] = masterDevice; master.deviceIds.push(masterDevice.id);
    lane(project, device, 'ceiling', [[0, 0.5]]); lane(project, busDevice, 'ceiling', [[0, 0], [3840, 0.5]]); lane(project, masterDevice, 'release', [[0, 1], [3840, 0]]);
    const stem = await render(project, { trackIds: [track.id], stem: true }); const busStem = await render(project, { trackIds: [bus.id], stem: true }); const raw = await render(project, { skipMasterFader: true }); const full = await render(project);
    const expectedBus = copy(stem.data as Stereo); processDevice(expectedBus, busDevice, 48000, renderAutomation(project, bus).devices.get(busDevice.id)); for (const channel of expectedBus) for (let i = 0; i < channel.length; i++) channel[i] *= 10 ** (3 / 20); expect(busStem.data).toEqual(expectedBus);
    const expectedMaster = copy(busStem.data as Stereo); processDevice(expectedMaster, masterDevice, 48000, renderAutomation(project, master).devices.get(masterDevice.id)); expect(raw.data).toEqual(expectedMaster); expect(full.data).toEqual(expectedMaster.map(channel => channel.map(value => value * 10 ** (6 / 20))));
    const utility = makeBuiltinDevice(track.id, 'utility'); utility.parameters.gain.value = 12; project.devices[utility.id] = utility; track.deviceIds.push(utility.id); const after = await render(project); track.deviceIds.reverse(); expect((await render(project)).data).not.toEqual(after.data);
  });
  it('rejects duplicate and unsupported controls without overwriting a retained destination', async () => {
    const { project, track, device } = fixture(); await source(project, track.id); lane(project, device, 'ceiling', [[0, 0.5]]); const duplicate = lane(project, device, 'ceiling', [[0, 0]]);
    const destination = join(root, 'retained.wav'); await writeFile(destination, 'retained'); await expect(renderProjectToWav({ project, destination })).rejects.toThrow('multiple populated lanes'); expect(await readFile(destination, 'utf8')).toBe('retained');
    duplicate.target = { kind: 'device', deviceId: device.id, parameterId: 'attack' }; await expect(renderProjectToWav({ project, destination })).rejects.toThrow('supported only'); expect(await readFile(destination, 'utf8')).toBe('retained');
  });
});
