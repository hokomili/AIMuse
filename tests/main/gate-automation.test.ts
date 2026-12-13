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
  const project = createProject('song', 'Gate automation'); project.settings.sampleRate = rate; const track = project.tracks[project.trackOrder[0]];
  const device = makeBuiltinDevice(track.id, 'gate'); project.devices[device.id] = device; track.deviceIds.push(device.id); return { project, track, device };
}
function lane(project: AIMuseProject, device: Device, parameterId: string, values: Array<[number, number, AutomationPoint['curve']?, number?]>): AutomationLane {
  const points = values.map(([tick, value, curve = 'linear', tension]) => ({ ...entityBase('point'), tick, value, curve, tension }));
  const result: AutomationLane = { ...entityBase('lane'), trackId: device.trackId, target: { kind: 'device', deviceId: device.id, parameterId }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false };
  project.automationLanes[result.id] = result; project.tracks[device.trackId].automationLaneIds.push(result.id); return result;
}
const copy = (input: Stereo): Stereo => [input[0].slice(), input[1].slice()];
const normalizedThreshold = (db: number) => (db + 80) / 80;
const normalizedRelease = (seconds: number) => (seconds - 0.001) / 1.999;

describe('Gate automation', () => {
  it.each([44100, 48000, 96000] as const)('retains hysteresis and remaining hold through changing thresholds at %i Hz', rate => {
    const { project, track, device } = fixture(rate); device.parameters.threshold.value = 0; device.parameters.release.value = 0.1;
    lane(project, device, 'threshold', [[480, normalizedThreshold(-40), 'hold'], [768, normalizedThreshold(-15), 'hold'], [960, 1, 'hold'], [972, normalizedThreshold(-1), 'hold']]);
    const opened = ticksToSamples(project, 480); const raised = ticksToSamples(project, 960); const closes = raised + Math.round(rate * 0.01);
    const audio: Stereo = [new Float32Array(rate).fill(0.125), new Float32Array(rate).fill(-0.0625)]; processDevice(audio, device, rate, renderAutomation(project, track).devices.get(device.id));
    expect(audio[0].subarray(0, opened).every(value => value === 0)).toBe(true);
    for (const elapsed of [0, Math.round(rate * 0.001) - 1]) expect(audio[0][opened + elapsed] / 0.125).toBeCloseTo(1 - Math.exp(-(elapsed + 1) / (rate * 0.001)), 6);
    expect(audio[0][raised - 1]).toBe(0.125); expect(audio[0][closes - 1]).toBe(0.125);
    for (const elapsed of [0, Math.round(rate * 0.1)]) expect(audio[0][closes + elapsed] / 0.125).toBeCloseTo(Math.exp(-(elapsed + 1) / (rate * 0.1)), 6);
    expect(audio[1].every((value, i) => value === -audio[0][i] / 2)).toBe(true);
  });

  it.each([44100, 48000, 96000] as const)('changes the closing release rate without resetting gain at %i Hz', rate => {
    const { project, track, device } = fixture(rate); device.parameters.threshold.value = -40; device.parameters.release.value = 0.1;
    lane(project, device, 'threshold', [[480, 1]]); lane(project, device, 'release', [[960, normalizedRelease(0.02), 'hold'], [1440, normalizedRelease(0.2)]]);
    const closes = ticksToSamples(project, 480) + Math.round(rate * 0.01); const first = ticksToSamples(project, 960); const second = ticksToSamples(project, 1440);
    const audio: Stereo = [new Float32Array(rate * 2).fill(0.125), new Float32Array(rate * 2).fill(-0.0625)]; processDevice(audio, device, rate, renderAutomation(project, track).devices.get(device.id));
    for (const frame of [closes, first - 1, first, first + 200, second, second + 200]) {
      const initial = Math.min(frame, first - 1) - closes + 1; const fast = Math.max(0, Math.min(frame, second - 1) - first + 1); const final = Math.max(0, frame - second + 1);
      const expected = Math.exp(-(initial / 0.1 + fast / 0.02 + final / 0.2) / rate);
      expect(audio[0][frame] / 0.125).toBeCloseTo(expected, 7); expect(audio[1][frame] / -0.0625).toBeCloseTo(expected, 7);
    }
    expect(audio[0].subarray(closes).every((value, index) => index === 0 || value <= audio[0][closes + index - 1])).toBe(true);
  });

  it('retains detector history when a threshold drop opens despite quiet current input', () => {
    const { project, track, device } = fixture(); device.parameters.threshold.value = 0;
    lane(project, device, 'threshold', [[10, normalizedThreshold(-20)]]);
    const audio: Stereo = [new Float32Array(1000).fill(0.001), new Float32Array(1000).fill(-0.0005)]; audio[0][0] = 0.5;
    processDevice(audio, device, 48000, renderAutomation(project, track).devices.get(device.id)); const boundary = ticksToSamples(project, 10);
    expect(audio[0][boundary - 1]).toBe(0); expect(audio[0][boundary]).toBeCloseTo(Math.fround(0.001) * (1 - Math.exp(-1 / 48)), 10); expect(audio[0][boundary + 48]).toBeGreaterThan(audio[0][boundary]);
  });

  it('preserves static PCM and bypass for equivalent constant automation', () => {
    for (const threshold of [-80, -42, -20, 0]) for (const release of [0.001, 0.1, 2]) {
      const { project, track, device } = fixture(); device.parameters.threshold.value = threshold; device.parameters.release.value = release;
      const input: Stereo = [Float32Array.from({ length: 12000 }, (_, i) => i < 10 ? -0 : i < 1000 ? 0.25 : 0.001), new Float32Array(12000).fill(-0.0005)]; const baseline = copy(input); processDevice(baseline, device, 48000);
      lane(project, device, 'threshold', [[0, normalizedThreshold(threshold)]]); lane(project, device, 'release', [[0, normalizedRelease(release)]]); const automated = copy(input); processDevice(automated, device, 48000, renderAutomation(project, track).devices.get(device.id)); expect(automated).toEqual(baseline); expect(Object.is(automated[0][0], -0)).toBe(true);
      device.bypassed = true; const dry = copy(input); processDevice(dry, device, 48000, renderAutomation(project, track).devices.get(device.id)); expect(dry).toEqual(input);
    }
  });

  it('maps narrow/fixed descriptors and a Bezier threshold crossing through a tempo ramp', () => {
    const { project, track, device } = fixture(); Object.assign(device.parameters.threshold, { min: -30, max: -10, value: -20, defaultValue: -20 }); Object.assign(device.parameters.release, { min: 0.1, max: 0.1, value: 0.1, defaultValue: 0.1 });
    project.tempoEvents[project.tempoOrder[0]].curve = 'linear'; const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 60, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    lane(project, device, 'threshold', [[0, 1, 'bezier', 1], [1920, 0]]); lane(project, device, 'release', [[0, 0], [1920, 1]]);
    const predictedCrossing = ticksToSamples(project, 1920 * (1 - Math.SQRT1_2)); const audio: Stereo = [new Float32Array(96000).fill(0.1), new Float32Array(96000).fill(-0.025)]; processDevice(audio, device, 48000, renderAutomation(project, track).devices.get(device.id)); const first = audio[0].findIndex(value => value > 0);
    expect(Math.abs(first - predictedCrossing)).toBeLessThanOrEqual(1); expect(audio[0][first + 47] / Math.fround(0.1)).toBeCloseTo(1 - Math.exp(-1), 6); expect(audio[1].every((value, i) => value === -audio[0][i] / 4)).toBe(true);
  });

  it('uses the final equal-tick threshold and never amplifies extreme finite inputs under rapid controls', () => {
    const { project, track, device } = fixture(); lane(project, device, 'threshold', [[0, 0], [0, 1]]); const closed: Stereo = [new Float32Array(100).fill(0.125), new Float32Array(100)]; processDevice(closed, device, 48000, renderAutomation(project, track).devices.get(device.id)); expect(closed[0].every(value => value === 0)).toBe(true);
    const input: Stereo = [Float32Array.from({ length: 4096 }, (_, i) => i % 17 ? 0.125 : 2 ** 127), Float32Array.from({ length: 4096 }, (_, i) => i % 17 ? -0.0625 : -(2 ** 126))]; const rapid = copy(input);
    processDevice(rapid, device, 48000, { tickAt: sample => sample, readers: { threshold: frame => frame % 2 ? -80 : 0, release: frame => frame % 2 ? 2 : 0.001 } });
    expect(rapid.every((channel, c) => channel.every((value, i) => Number.isFinite(value) && Math.abs(value) <= Math.abs(input[c][i])))).toBe(true);
  });

  it.each(['threshold', 'release'] as const)('rejects invalid %s bounds and unavailable controls', parameterId => {
    const { project, track, device } = fixture(); lane(project, device, parameterId, [[0, 0.5]]); const descriptor = device.parameters[parameterId]; const original = { ...descriptor };
    descriptor.min -= 0.001; expect(() => renderAutomation(project, track)).toThrow('finite bounds'); Object.assign(descriptor, original); descriptor.max += 0.001; expect(() => renderAutomation(project, track)).toThrow('finite bounds'); Object.assign(descriptor, original); descriptor.automatable = false; expect(() => renderAutomation(project, track)).toThrow('automatable');
  });
});

describe('Gate automation project rendering', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-gate-automation-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function source(project: AIMuseProject, trackId: string) {
    const input = Float32Array.from({ length: 96000 }, (_, i) => i % 24000 < 3000 ? 0.25 : 0.001); const audio: Stereo = [input, input.map(value => -value / 2)];
    const bytes = encodeFloat32Wav(audio, 48000); const path = join(root, `source-${sequence++}.wav`); await writeFile(path, bytes);
    const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Gate source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked' as const, externalPath: path, sampleRate: 48000, channels: 2, durationSamples: 96000 }; project.assets[asset.id] = asset;
    const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', name: 'Gate source', trackId, color: '#fff', startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, assetId: asset.id, sourceStartSample: 0, sourceDurationSamples: 96000, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] };
    const track = project.tracks[trackId]; track.kind = 'audio'; project.clips[clip.id] = clip; track.clipIds.push(clip.id);
  }
  async function render(project: AIMuseProject, options: Partial<ProjectRenderRequest> = {}) {
    const destination = join(root, `output-${sequence++}.wav`); await renderProjectToWav({ project, destination, endTick: 3840, ...options }); return decodeWav(await readFile(destination));
  }
  it('retains detector/hold/gain history in crops and exact static fallback through bypass', async () => {
    const { project, track, device } = fixture(); await source(project, track.id); const baseline = await render(project);
    const threshold = lane(project, device, 'threshold', [[0, 0.5], [3840, 1]]); const release = lane(project, device, 'release', [[0, 1], [3840, 0]]);
    const full = await render(project); expect(full.data).not.toEqual(baseline.data); expect((await render(project)).data).toEqual(full.data); expect((await render(project, { startTick: 1440 })).data).toEqual(full.data.map(channel => channel.slice(36000)));
    threshold.bypassed = true; release.bypassed = true; expect((await render(project)).data).toEqual(baseline.data); threshold.bypassed = false; release.bypassed = false; device.bypassed = true; const dry = await render(project); threshold.bypassed = true; release.bypassed = true; expect((await render(project)).data).toEqual(dry.data);
  });
  it('keeps independent source/bus/master gates in insert order before faders and normalization input', async () => {
    const { project, track, device } = fixture(); await source(project, track.id);
    const bus = createTrack('aux', 'Gated return', '#fff'); project.tracks[bus.id] = bus; project.trackOrder.push(bus.id); track.routing.outputTrackId = bus.id; bus.gainDb = 3;
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!; master.gainDb = -6;
    const busDevice = makeBuiltinDevice(bus.id, 'gate'); project.devices[busDevice.id] = busDevice; bus.deviceIds.push(busDevice.id);
    const masterDevice = makeBuiltinDevice(master.id, 'gate'); project.devices[masterDevice.id] = masterDevice; master.deviceIds.push(masterDevice.id);
    lane(project, device, 'threshold', [[0, 0.5]]); lane(project, busDevice, 'threshold', [[0, 0.5], [3840, 0.75]]); lane(project, masterDevice, 'release', [[0, 1], [3840, 0]]);
    const stem = await render(project, { trackIds: [track.id], stem: true }); const busStem = await render(project, { trackIds: [bus.id], stem: true }); const raw = await render(project, { skipMasterFader: true }); const full = await render(project);
    const expectedBus = copy(stem.data as Stereo); processDevice(expectedBus, busDevice, 48000, renderAutomation(project, bus).devices.get(busDevice.id)); for (const channel of expectedBus) for (let i = 0; i < channel.length; i++) channel[i] *= 10 ** (3 / 20); expect(busStem.data).toEqual(expectedBus);
    // A bus enters the master through summation into zero, which converts negative zero to positive zero.
    const expectedMaster: Stereo = [busStem.data[0].map(value => 0 + value), busStem.data[1].map(value => 0 + value)]; processDevice(expectedMaster, masterDevice, 48000, renderAutomation(project, master).devices.get(masterDevice.id)); expect(raw.data).toEqual(expectedMaster); expect(full.data).toEqual(expectedMaster.map(channel => channel.map(value => value * 10 ** (-6 / 20))));
    const utility = makeBuiltinDevice(track.id, 'utility'); utility.parameters.gain.value = 12; project.devices[utility.id] = utility; track.deviceIds.push(utility.id); const after = await render(project); track.deviceIds.reverse(); expect((await render(project)).data).not.toEqual(after.data);
  });
  it('rejects duplicate/unsupported controls without replacing an existing destination', async () => {
    const { project, track, device } = fixture(); await source(project, track.id); lane(project, device, 'threshold', [[0, 0.5]]); const duplicate = lane(project, device, 'threshold', [[0, 0]]);
    const destination = join(root, 'retained.wav'); await writeFile(destination, 'retained'); await expect(renderProjectToWav({ project, destination })).rejects.toThrow('multiple populated lanes'); expect(await readFile(destination, 'utf8')).toBe('retained'); duplicate.target = { kind: 'device', deviceId: device.id, parameterId: 'hold' }; await expect(renderProjectToWav({ project, destination })).rejects.toThrow('supported only'); expect(await readFile(destination, 'utf8')).toBe('retained');
  });
});
