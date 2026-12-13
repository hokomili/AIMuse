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
  const project = createProject('song', 'Delay automation'); project.settings.sampleRate = rate; const track = project.tracks[project.trackOrder[0]];
  const device = makeBuiltinDevice(track.id, 'delay'); project.devices[device.id] = device; track.deviceIds.push(device.id); return { project, track, device };
}
function lane(project: AIMuseProject, device: Device, parameterId: string, values: Array<[number, number, AutomationPoint['curve']?, number?]>): AutomationLane {
  const descriptor = device.parameters[parameterId];
  const points = values.map(([tick, native, curve = 'linear', tension]) => ({ ...entityBase('point'), tick, value: descriptor.max === descriptor.min ? 0 : (native - descriptor.min) / (descriptor.max - descriptor.min), curve, tension }));
  const result: AutomationLane = { ...entityBase('lane'), trackId: device.trackId, target: { kind: 'device', deviceId: device.id, parameterId }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false };
  project.automationLanes[result.id] = result; project.tracks[device.trackId].automationLaneIds.push(result.id); return result;
}
const copy = (input: Stereo): Stereo => [input[0].slice(), input[1].slice()];

describe('Delay automation', () => {
  it.each([44100, 48000, 96000] as const)('retains two seconds of history across Time increases and buffer wraps at %i Hz', rate => {
    const { project, track, device } = fixture(rate); device.parameters.time.value = 0.001; device.parameters.feedback.value = 0; device.parameters.mix.value = 1;
    lane(project, device, 'time', [[2880, 2]]);
    const input: Stereo = [new Float32Array(rate * 5), new Float32Array(rate * 5)]; input[0][0] = 4; input[1][0] = -2; input[0][rate * 2 + 17] = 3;
    processDevice(input, device, rate, renderAutomation(project, track).devices.get(device.id));
    expect(input[0][rate * 2]).toBe(4); expect(input[1][rate * 2]).toBe(-2); expect(input[0][rate * 4 + 17]).toBe(3); expect(input[1][rate * 4 + 17]).toBe(0);
  });
  it.each([44100, 48000, 96000] as const)('changes feedback on the current write without discarding existing echoes at %i Hz', rate => {
    const { project, track, device } = fixture(rate); device.parameters.time.value = 0.25; device.parameters.mix.value = 1;
    lane(project, device, 'feedback', [[0, 0.5, 'hold'], [960, 0.25, 'hold'], [1440, 0]]);
    const audio: Stereo = [new Float32Array(rate * 2), new Float32Array(rate * 2)]; audio[0][0] = 4; audio[1][0] = -2; processDevice(audio, device, rate, renderAutomation(project, track).devices.get(device.id));
    for (const [repeat, amplitude] of [[1, 4], [2, 2], [3, 0.5], [4, 0]]) { expect(audio[0][rate / 4 * repeat]).toBe(amplitude); expect(audio[1][rate / 4 * repeat]).toBe(amplitude === 0 ? 0 : -amplitude / 2); }
  });
  it('preserves dry bytes and feedback history through wet re-entry', () => {
    const { project, track, device } = fixture(); device.parameters.time.value = 0.25; device.parameters.feedback.value = 0.5; device.parameters.mix.value = 0;
    lane(project, device, 'mix', [[0, 0, 'hold'], [960, 1, 'hold'], [1440, 0, 'hold'], [1920, 1]]);
    const input: Stereo = [new Float32Array(60000), new Float32Array(60000)]; input[0][0] = 4; input[1][0] = -2; input[0][7] = -0; input[1][8] = -0;
    const audio = copy(input); processDevice(audio, device, 48000, renderAutomation(project, track).devices.get(device.id));
    expect(audio.map(channel => channel.slice(0, 24000))).toEqual(input.map(channel => channel.slice(0, 24000)));
    expect(audio[0][24000]).toBe(2); expect(audio[1][24000]).toBe(-1); expect(audio[0][36000]).toBe(0); expect(audio[0][48000]).toBe(0.5);
  });
  it('matches fractional reads against absolute source positions across repeated buffer wraps', () => {
    const { device } = fixture(); device.parameters.feedback.value = 0; device.parameters.mix.value = 1;
    const rate = 48000; const original = Float32Array.from({ length: rate * 5 }, (_, i) => Math.sin(i * 0.001) * 4); const audio: Stereo = [original.slice(), new Float32Array(original.length)];
    const time = (frame: number) => 0.001 + (1 + Math.sin(frame * 0.00013)) * 0.9995;
    processDevice(audio, device, rate, { tickAt: frame => frame, readers: { time } });
    for (let frame = 0; frame < original.length; frame += 97) {
      const position = frame - time(frame) * rate; const first = Math.floor(position); const fraction = position - first;
      const expected = (original[first] ?? 0) * (1 - fraction) + (original[first + 1] ?? 0) * fraction;
      expect(audio[0][frame]).toBeCloseTo(expected, 6);
    }
    expect(audio[1].every(value => value === 0)).toBe(true);
  });
  it('exposes the expected pitch shift when delay time grows continuously', () => {
    const { device } = fixture(); device.parameters.feedback.value = 0; device.parameters.mix.value = 1; const rate = 48000;
    const audio: Stereo = [Float32Array.from({ length: rate }, (_, i) => Math.sin(2 * Math.PI * 1000 * i / rate)), new Float32Array(rate)];
    processDevice(audio, device, rate, { tickAt: frame => frame, readers: { time: frame => 0.01 + frame / rate * 0.1 } });
    // x(t - (.01 + .1*t)) is a 900 Hz tone, apart from linear-interpolation error.
    for (let i = 2400; i < rate; i += 13) expect(audio[0][i]).toBeCloseTo(Math.sin(2 * Math.PI * 900 * i / rate), 2);
  });
  it('keeps static fractional PCM within float precision under equivalent constant lanes', () => {
    for (const time of [0.001, 60.25 / 48000, 0.25, 2]) {
      const { project, track, device } = fixture(); device.parameters.time.value = time; device.parameters.feedback.value = 0.5;
      const input: Stereo = [Float32Array.from({ length: 110000 }, (_, i) => Math.sin(i * 0.1) * 4), new Float32Array(110000)]; const baseline = copy(input); processDevice(baseline, device, 48000);
      for (const key of ['time', 'feedback', 'mix']) lane(project, device, key, [[0, device.parameters[key].value]]); const audio = copy(input); processDevice(audio, device, 48000, renderAutomation(project, track).devices.get(device.id));
      let error = 0; for (let i = 0; i < audio[0].length; i++) error = Math.max(error, Math.abs(audio[0][i] - baseline[0][i])); expect(error).toBeLessThan(0.000001); expect(audio[1]).toEqual(baseline[1]);
    }
  });
  it('evaluates each control once at the absolute sample and remains dry without a Mix lane', () => {
    const { device } = fixture(); device.parameters.time.value = 0.001; const input: Stereo = [new Float32Array(200), new Float32Array(200)]; const calls: number[][] = [[], [], []];
    processDevice(input, device, 48000, { startSample: 400, tickAt: frame => frame * 2, readers: Object.fromEntries(['time', 'feedback', 'mix'].map((key, index) => [key, (frame: number, tick: number) => { expect(tick).toBe(frame * 2); calls[index].push(frame); return undefined; }])) });
    for (const call of calls) expect(call).toEqual(Array.from({ length: 200 }, (_, i) => i + 400));
    device.parameters.mix.value = 0; input[0][0] = -0; input[1][1] = 2 ** 127; const dry = copy(input); processDevice(input, device, 48000, { tickAt: frame => frame, readers: { time: () => 2, feedback: () => 0.98 } }); expect(input).toEqual(dry);
    device.bypassed = true; processDevice(input, device, 48000, { tickAt: frame => frame, readers: { mix: () => 1 } }); expect(input).toEqual(dry);
  });
  it('maps narrowed/fixed controls through a tempo ramp and equal-tick endpoint precedence', () => {
    const { project, track, device } = fixture(); Object.assign(device.parameters.time, { min: 0.001, max: 0.001, value: 0.001 }); Object.assign(device.parameters.mix, { min: 0.2, max: 0.8 }); device.parameters.feedback.value = 0;
    project.tempoEvents[project.tempoOrder[0]].curve = 'linear'; const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 60, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    lane(project, device, 'time', [[0, 0.001]]); lane(project, device, 'mix', [[0, 0.2, 'bezier', 1], [1920, 0.5], [1920, 0.8]]);
    const middle = ticksToSamples(project, 960); const end = ticksToSamples(project, 1920); const audio: Stereo = [Float32Array.from({ length: end + 1 }, (_, i) => i % 96 < 48 ? 1 : 0), new Float32Array(end + 1)]; const original = audio[0].slice(); processDevice(audio, device, 48000, renderAutomation(project, track).devices.get(device.id));
    const fraction = 2 * (1 - Math.exp(-middle / (48000 * 2))); for (const [frame, mix] of [[middle, 0.2 + 0.3 * (2 * fraction - fraction ** 2)], [end, 0.8]]) expect(audio[0][frame]).toBeCloseTo(original[frame] * (1 - mix) + original[frame - 48] * mix, 7);
  });
  it('bounds feedback accumulation under rapid supported controls without clipping headroom', () => {
    const { device } = fixture(); const audio: Stereo = [new Float32Array(192000).fill(2), new Float32Array(192000).fill(-1)];
    processDevice(audio, device, 48000, { tickAt: frame => frame, readers: { time: frame => frame % 3 ? 0.001 : 2, feedback: frame => frame % 7 ? 0.98 : 0.97, mix: frame => frame % 5 ? 1 : 0 } });
    expect(audio[0].some(value => value > 2)).toBe(true); expect(audio.every(channel => channel.every(value => Number.isFinite(value) && Math.abs(value) <= 100))).toBe(true); expect(audio[1].every((value, i) => value === -audio[0][i] / 2)).toBe(true);
  });
  it.each(['time', 'feedback', 'mix'] as const)('rejects invalid %s ranges and nonautomatable descriptors', parameterId => {
    const { project, track, device } = fixture(); const descriptor = device.parameters[parameterId]; lane(project, device, parameterId, [[0, descriptor.value]]); const original = { ...descriptor };
    descriptor.min -= 0.0001; expect(() => renderAutomation(project, track)).toThrow('finite bounds'); Object.assign(descriptor, original); descriptor.max += 0.0001; expect(() => renderAutomation(project, track)).toThrow('finite bounds'); Object.assign(descriptor, original); descriptor.automatable = false; expect(() => renderAutomation(project, track)).toThrow('automatable');
  });
});

describe('Delay automation project rendering', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-delay-automation-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function source(project: AIMuseProject, trackId: string) {
    const input = Float32Array.from({ length: 96000 }, (_, i) => i % 24000 < 3000 ? 0.5 : 0.001); const audio: Stereo = [input, input.map(value => -value / 2)];
    const bytes = encodeFloat32Wav(audio, 48000); const path = join(root, `source-${sequence++}.wav`); await writeFile(path, bytes);
    const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Delay source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked' as const, externalPath: path, sampleRate: 48000, channels: 2, durationSamples: 96000 }; project.assets[asset.id] = asset;
    const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', name: 'Delay source', trackId, color: '#fff', startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, assetId: asset.id, sourceStartSample: 0, sourceDurationSamples: 96000, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] };
    const track = project.tracks[trackId]; track.kind = 'audio'; project.clips[clip.id] = clip; track.clipIds.push(clip.id);
  }
  async function render(project: AIMuseProject, options: Partial<ProjectRenderRequest> = {}) {
    const destination = join(root, `output-${sequence++}.wav`); await renderProjectToWav({ project, destination, endTick: 3840, ...options }); return decodeWav(await readFile(destination));
  }
  it('preserves repeat/crop history and exact static fallback when all three lanes are bypassed', async () => {
    const { project, track, device } = fixture(); await source(project, track.id); const baseline = await render(project);
    const lanes = [lane(project, device, 'time', [[0, 0.1], [3840, 0.5]]), lane(project, device, 'feedback', [[0, 0.9], [3840, 0.3]]), lane(project, device, 'mix', [[0, 0, 'hold'], [960, 1]])];
    const full = await render(project); expect(full.data).not.toEqual(baseline.data); expect((await render(project)).data).toEqual(full.data); expect((await render(project, { startTick: 1440 })).data).toEqual(full.data.map(channel => channel.slice(36000)));
    for (const lane of lanes) lane.bypassed = true; expect((await render(project)).data).toEqual(baseline.data); for (const lane of lanes) lane.bypassed = false; device.bypassed = true; const dry = await render(project); for (const lane of lanes) lane.bypassed = true; expect((await render(project)).data).toEqual(dry.data);
  });
  it('keeps source/bus/master histories independent and inserts before faders and normalization input', async () => {
    const { project, track, device } = fixture(); await source(project, track.id);
    const bus = createTrack('aux', 'Delayed return', '#fff'); project.tracks[bus.id] = bus; project.trackOrder.push(bus.id); track.routing.outputTrackId = bus.id; bus.gainDb = 3;
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!; master.gainDb = -6;
    const busDevice = makeBuiltinDevice(bus.id, 'delay'); project.devices[busDevice.id] = busDevice; bus.deviceIds.push(busDevice.id);
    const masterDevice = makeBuiltinDevice(master.id, 'delay'); project.devices[masterDevice.id] = masterDevice; master.deviceIds.push(masterDevice.id);
    lane(project, device, 'time', [[0, 0.01], [3840, 0.1]]); lane(project, busDevice, 'feedback', [[0, 0.9], [3840, 0]]); lane(project, masterDevice, 'mix', [[0, 0], [3840, 1]]);
    const stem = await render(project, { trackIds: [track.id], stem: true }); const busStem = await render(project, { trackIds: [bus.id], stem: true }); const raw = await render(project, { skipMasterFader: true }); const full = await render(project);
    const expectedBus: Stereo = [stem.data[0].map(value => 0 + value), stem.data[1].map(value => 0 + value)]; processDevice(expectedBus, busDevice, 48000, renderAutomation(project, bus).devices.get(busDevice.id)); for (const channel of expectedBus) for (let i = 0; i < channel.length; i++) channel[i] *= 10 ** (3 / 20); expect(busStem.data).toEqual(expectedBus);
    const expectedMaster: Stereo = [busStem.data[0].map(value => 0 + value), busStem.data[1].map(value => 0 + value)]; processDevice(expectedMaster, masterDevice, 48000, renderAutomation(project, master).devices.get(masterDevice.id)); expect(raw.data).toEqual(expectedMaster); expect(full.data).toEqual(expectedMaster.map(channel => channel.map(value => value * 10 ** (-6 / 20))));
    const utility = makeBuiltinDevice(track.id, 'saturator'); utility.parameters.drive.value = 24; project.devices[utility.id] = utility; track.deviceIds.push(utility.id); const after = await render(project); track.deviceIds.reverse(); expect((await render(project)).data).not.toEqual(after.data);
  });
  it('rejects duplicate and unsupported controls without overwriting a retained destination', async () => {
    const { project, track, device } = fixture(); await source(project, track.id); lane(project, device, 'feedback', [[0, 0.5]]); const duplicate = lane(project, device, 'feedback', [[0, 0.2]]);
    const destination = join(root, 'retained.wav'); await writeFile(destination, 'retained'); await expect(renderProjectToWav({ project, destination })).rejects.toThrow('multiple populated lanes'); expect(await readFile(destination, 'utf8')).toBe('retained'); duplicate.target = { kind: 'device', deviceId: device.id, parameterId: 'knee' }; await expect(renderProjectToWav({ project, destination })).rejects.toThrow('supported only'); expect(await readFile(destination, 'utf8')).toBe('retained');
  });
});
