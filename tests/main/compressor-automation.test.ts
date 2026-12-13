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
  const project = createProject('song', 'Compressor automation'); project.settings.sampleRate = rate; const track = project.tracks[project.trackOrder[0]];
  const device = makeBuiltinDevice(track.id, 'compressor'); project.devices[device.id] = device; track.deviceIds.push(device.id); return { project, track, device };
}
function lane(project: AIMuseProject, device: Device, parameterId: string, values: Array<[number, number, AutomationPoint['curve']?, number?]>): AutomationLane {
  const descriptor = device.parameters[parameterId];
  const points = values.map(([tick, native, curve = 'linear', tension]) => ({ ...entityBase('point'), tick, value: descriptor.max === descriptor.min ? 0 : (native - descriptor.min) / (descriptor.max - descriptor.min), curve, tension }));
  const result: AutomationLane = { ...entityBase('lane'), trackId: device.trackId, target: { kind: 'device', deviceId: device.id, parameterId }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false };
  project.automationLanes[result.id] = result; project.tracks[device.trackId].automationLaneIds.push(result.id); return result;
}
const copy = (input: Stereo): Stereo => [input[0].slice(), input[1].slice()];
const attenuation = (envelope: number, threshold: number, ratio: number) => Math.min(1, (10 ** (threshold / 20) / envelope) ** (1 - 1 / ratio));

describe('Compressor automation', () => {
  it.each([44100, 48000, 96000] as const)('applies independent threshold/ratio changes without resetting the detector at %i Hz', rate => {
    const { project, track, device } = fixture(rate); device.parameters.threshold.value = -12; device.parameters.ratio.value = 2; device.parameters.attack.value = 0.001;
    lane(project, device, 'threshold', [[480, -24, 'hold'], [1920, -6]]); lane(project, device, 'ratio', [[768, 4, 'hold'], [960, 1, 'hold'], [1440, 8]]);
    const audio: Stereo = [new Float32Array(rate * 2).fill(1), new Float32Array(rate * 2).fill(-0.5)]; processDevice(audio, device, rate, renderAutomation(project, track).devices.get(device.id));
    for (const [tick, threshold, ratio] of [[0, -12, 2], [480, -24, 2], [768, -24, 4], [960, -24, 1], [1440, -24, 8], [1920, -6, 8], [2400, -6, 8]]) {
      const frame = ticksToSamples(project, tick); const envelope = 1 - Math.exp(-(frame + 1) / (rate * 0.001)); expect(audio[0][frame]).toBeCloseTo(attenuation(envelope, threshold, ratio), 6);
    }
    expect(audio[1].every((value, i) => value === -audio[0][i] / 2)).toBe(true);
  });

  it.each([44100, 48000, 96000] as const)('retains rising envelope history through attack changes at %i Hz', rate => {
    const { project, track, device } = fixture(rate); device.parameters.threshold.value = -60; device.parameters.ratio.value = 4; device.parameters.attack.value = 0.1;
    lane(project, device, 'attack', [[120, 0.01, 'hold'], [480, 0.2]]); const first = ticksToSamples(project, 120); const second = ticksToSamples(project, 480);
    const audio: Stereo = [new Float32Array(rate).fill(1), new Float32Array(rate).fill(-0.25)]; processDevice(audio, device, rate, renderAutomation(project, track).devices.get(device.id));
    for (const frame of [0, first - 1, first, first + 200, second, second + 200]) {
      const initial = Math.min(frame + 1, first); const fast = Math.max(0, Math.min(frame + 1, second) - first); const final = Math.max(0, frame - second + 1);
      const envelope = 1 - Math.exp(-(initial / 0.1 + fast / 0.01 + final / 0.2) / rate); expect(audio[0][frame]).toBeCloseTo(attenuation(envelope, -60, 4), 7);
    }
  });

  it.each([44100, 48000, 96000] as const)('retains falling envelope history through release changes at %i Hz', rate => {
    const { project, track, device } = fixture(rate); device.parameters.threshold.value = -60; device.parameters.ratio.value = 4; device.parameters.attack.value = 0.001; device.parameters.release.value = 0.5;
    lane(project, device, 'release', [[960, 0.1, 'hold'], [1440, 1]]); const off = ticksToSamples(project, 480); const first = ticksToSamples(project, 960); const second = ticksToSamples(project, 1440);
    const low = Math.fround(0.001); const left = new Float32Array(rate * 2).fill(low); left.fill(1, 0, off); const audio: Stereo = [left, left.map(value => -value / 2)]; processDevice(audio, device, rate, renderAutomation(project, track).devices.get(device.id));
    const initialEnvelope = 1 - Math.exp(-off / (rate * 0.001));
    for (const frame of [off, first - 1, first, first + 200, second, second + 200]) {
      const initial = Math.min(frame + 1, first) - off; const fast = Math.max(0, Math.min(frame + 1, second) - first); const final = Math.max(0, frame - second + 1);
      const envelope = low + (initialEnvelope - low) * Math.exp(-(initial / 0.5 + fast / 0.1 + final / 1) / rate); expect(audio[0][frame] / low).toBeCloseTo(attenuation(envelope, -60, 4), 6);
    }
    expect(audio[0].subarray(off).every((value, index) => index === 0 || value >= audio[0][off + index - 1])).toBe(true);
  });

  it('preserves static PCM, ratio-one transparency, silence and bypass', () => {
    for (const [threshold, ratio, attack, release] of [[-60, 20, 0.0001, 0.01], [-18, 4, 0.01, 0.12], [-6, 2, 0.2, 1], [0, 1, 1, 3]]) {
      const { project, track, device } = fixture(); const values = { threshold, ratio, attack, release }; for (const [key, value] of Object.entries(values)) device.parameters[key].value = value;
      const input: Stereo = [Float32Array.from({ length: 12000 }, (_, i) => i < 10 ? -0 : i < 1000 ? 0.5 : 0.001), new Float32Array(12000)]; const baseline = copy(input); processDevice(baseline, device, 48000);
      for (const [key, value] of Object.entries(values)) lane(project, device, key, [[0, value]]); const automated = copy(input); processDevice(automated, device, 48000, renderAutomation(project, track).devices.get(device.id)); expect(automated).toEqual(baseline); expect(Object.is(automated[0][0], -0)).toBe(true); expect(automated[1].every(value => value === 0)).toBe(true);
      if (ratio === 1) expect(automated).toEqual(input); device.bypassed = true; const bypass = copy(input); processDevice(bypass, device, 48000, renderAutomation(project, track).devices.get(device.id)); expect(bypass).toEqual(input);
    }
  });

  it('maps narrowed curves and fixed times through tempo ramps and equal-tick precedence', () => {
    const { project, track, device } = fixture(); Object.assign(device.parameters.threshold, { min: -30, max: -10, value: -20, defaultValue: -20 }); Object.assign(device.parameters.ratio, { min: 1, max: 5 }); Object.assign(device.parameters.attack, { min: 0.0001, max: 0.0001, value: 0.0001, defaultValue: 0.0001 }); Object.assign(device.parameters.release, { min: 3, max: 3, value: 3, defaultValue: 3 });
    project.tempoEvents[project.tempoOrder[0]].curve = 'linear'; const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 60, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    lane(project, device, 'threshold', [[0, -10, 'bezier', 1], [1920, -30]]); lane(project, device, 'ratio', [[0, 1], [1920, 2], [1920, 5]]); lane(project, device, 'attack', [[0, 0.0001]]); lane(project, device, 'release', [[0, 3]]);
    const middle = ticksToSamples(project, 960); const end = ticksToSamples(project, 1920); const audio: Stereo = [new Float32Array(end + 1).fill(1), new Float32Array(end + 1).fill(-0.25)]; processDevice(audio, device, 48000, renderAutomation(project, track).devices.get(device.id));
    // This 120-to-60 BPM ramp has t=2*ln(120/BPM); the rounded sample is not exactly tick 960.
    const fraction = 2 * (1 - Math.exp(-middle / (48000 * 2)));
    expect(audio[0][middle]).toBeCloseTo(attenuation(1, -10 - 20 * (2 * fraction - fraction ** 2), 1 + fraction), 7); expect(audio[0][end]).toBeCloseTo(attenuation(1, -30, 5), 6);
  });

  it('stays finite and never amplifies extreme finite input under fast controls', () => {
    const { device } = fixture(); const input: Stereo = [Float32Array.from({ length: 4096 }, (_, i) => i % 17 ? 0.125 : 2 ** 127), Float32Array.from({ length: 4096 }, (_, i) => i % 17 ? -0.0625 : -(2 ** 126))]; const audio = copy(input);
    processDevice(audio, device, 48000, { tickAt: frame => frame, readers: { threshold: frame => frame % 2 ? -60 : 0, ratio: frame => frame % 3 ? 20 : 1, attack: frame => frame % 2 ? 1 : 0.0001, release: frame => frame % 2 ? 3 : 0.01 } });
    expect(audio.every((channel, c) => channel.every((value, i) => Number.isFinite(value) && Math.abs(value) <= Math.abs(input[c][i])))).toBe(true);
  });

  it.each(['threshold', 'ratio', 'attack', 'release'] as const)('rejects invalid %s ranges and nonautomatable descriptors', parameterId => {
    const { project, track, device } = fixture(); const descriptor = device.parameters[parameterId]; lane(project, device, parameterId, [[0, descriptor.value]]); const original = { ...descriptor };
    descriptor.min -= 0.0001; expect(() => renderAutomation(project, track)).toThrow('finite bounds'); Object.assign(descriptor, original); descriptor.max += 0.0001; expect(() => renderAutomation(project, track)).toThrow('finite bounds'); Object.assign(descriptor, original); descriptor.automatable = false; expect(() => renderAutomation(project, track)).toThrow('automatable');
  });
});

describe('Compressor automation project rendering', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-compressor-automation-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function source(project: AIMuseProject, trackId: string) {
    const input = Float32Array.from({ length: 96000 }, (_, i) => i % 24000 < 3000 ? 0.5 : 0.001); const audio: Stereo = [input, input.map(value => -value / 2)];
    const bytes = encodeFloat32Wav(audio, 48000); const path = join(root, `source-${sequence++}.wav`); await writeFile(path, bytes);
    const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Compressor source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked' as const, externalPath: path, sampleRate: 48000, channels: 2, durationSamples: 96000 }; project.assets[asset.id] = asset;
    const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', name: 'Compressor source', trackId, color: '#fff', startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, assetId: asset.id, sourceStartSample: 0, sourceDurationSamples: 96000, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] };
    const track = project.tracks[trackId]; track.kind = 'audio'; project.clips[clip.id] = clip; track.clipIds.push(clip.id);
  }
  async function render(project: AIMuseProject, options: Partial<ProjectRenderRequest> = {}) {
    const destination = join(root, `output-${sequence++}.wav`); await renderProjectToWav({ project, destination, endTick: 3840, ...options }); return decodeWav(await readFile(destination));
  }
  it('preserves repeat/crop history and exact static fallback when all four lanes are bypassed', async () => {
    const { project, track, device } = fixture(); await source(project, track.id); const baseline = await render(project);
    const lanes = [lane(project, device, 'threshold', [[0, -40], [3840, -6]]), lane(project, device, 'ratio', [[0, 2], [3840, 10]]), lane(project, device, 'attack', [[0, 0.0001], [3840, 0.1]]), lane(project, device, 'release', [[0, 1], [3840, 0.1]])];
    const full = await render(project); expect(full.data).not.toEqual(baseline.data); expect((await render(project)).data).toEqual(full.data); expect((await render(project, { startTick: 1440 })).data).toEqual(full.data.map(channel => channel.slice(36000)));
    for (const lane of lanes) lane.bypassed = true; expect((await render(project)).data).toEqual(baseline.data); for (const lane of lanes) lane.bypassed = false; device.bypassed = true; const dry = await render(project); for (const lane of lanes) lane.bypassed = true; expect((await render(project)).data).toEqual(dry.data);
  });
  it('keeps source/bus/master detectors independent and inserts before faders and normalization input', async () => {
    const { project, track, device } = fixture(); await source(project, track.id);
    const bus = createTrack('aux', 'Compressed return', '#fff'); project.tracks[bus.id] = bus; project.trackOrder.push(bus.id); track.routing.outputTrackId = bus.id; bus.gainDb = 3;
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!; master.gainDb = -6;
    const busDevice = makeBuiltinDevice(bus.id, 'compressor'); project.devices[busDevice.id] = busDevice; bus.deviceIds.push(busDevice.id);
    const masterDevice = makeBuiltinDevice(master.id, 'compressor'); project.devices[masterDevice.id] = masterDevice; master.deviceIds.push(masterDevice.id);
    lane(project, device, 'threshold', [[0, -24]]); lane(project, busDevice, 'ratio', [[0, 2], [3840, 8]]); lane(project, masterDevice, 'release', [[0, 1], [3840, 0.1]]);
    const stem = await render(project, { trackIds: [track.id], stem: true }); const busStem = await render(project, { trackIds: [bus.id], stem: true }); const raw = await render(project, { skipMasterFader: true }); const full = await render(project);
    const expectedBus: Stereo = [stem.data[0].map(value => 0 + value), stem.data[1].map(value => 0 + value)]; processDevice(expectedBus, busDevice, 48000, renderAutomation(project, bus).devices.get(busDevice.id)); for (const channel of expectedBus) for (let i = 0; i < channel.length; i++) channel[i] *= 10 ** (3 / 20); expect(busStem.data).toEqual(expectedBus);
    const expectedMaster: Stereo = [busStem.data[0].map(value => 0 + value), busStem.data[1].map(value => 0 + value)]; processDevice(expectedMaster, masterDevice, 48000, renderAutomation(project, master).devices.get(masterDevice.id)); expect(raw.data).toEqual(expectedMaster); expect(full.data).toEqual(expectedMaster.map(channel => channel.map(value => value * 10 ** (-6 / 20))));
    const utility = makeBuiltinDevice(track.id, 'utility'); utility.parameters.gain.value = 12; project.devices[utility.id] = utility; track.deviceIds.push(utility.id); const after = await render(project); track.deviceIds.reverse(); expect((await render(project)).data).not.toEqual(after.data);
  });
  it('rejects duplicate and unsupported controls without overwriting a retained destination', async () => {
    const { project, track, device } = fixture(); await source(project, track.id); lane(project, device, 'ratio', [[0, 4]]); const duplicate = lane(project, device, 'ratio', [[0, 2]]);
    const destination = join(root, 'retained.wav'); await writeFile(destination, 'retained'); await expect(renderProjectToWav({ project, destination })).rejects.toThrow('multiple populated lanes'); expect(await readFile(destination, 'utf8')).toBe('retained'); duplicate.target = { kind: 'device', deviceId: device.id, parameterId: 'knee' }; await expect(renderProjectToWav({ project, destination })).rejects.toThrow('supported only'); expect(await readFile(destination, 'utf8')).toBe('retained');
  });
});
