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
  const project = createProject('song', 'Chorus automation'); project.settings.sampleRate = rate; const track = project.tracks[project.trackOrder[0]];
  const device = makeBuiltinDevice(track.id, 'chorus'); project.devices[device.id] = device; track.deviceIds.push(device.id); return { project, track, device };
}
function lane(project: AIMuseProject, device: Device, parameterId: string, values: Array<[number, number, AutomationPoint['curve']?, number?]>): AutomationLane {
  const descriptor = device.parameters[parameterId];
  const points = values.map(([tick, native, curve = 'linear', tension]) => ({ ...entityBase('point'), tick, value: descriptor.max === descriptor.min ? 0 : (native - descriptor.min) / (descriptor.max - descriptor.min), curve, tension }));
  const result: AutomationLane = { ...entityBase('lane'), trackId: device.trackId, target: { kind: 'device', deviceId: device.id, parameterId }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false };
  project.automationLanes[result.id] = result; project.tracks[device.trackId].automationLaneIds.push(result.id); return result;
}
const copy = (input: Stereo): Stereo => [input[0].slice(), input[1].slice()];

describe('Chorus automation', () => {
  it.each([44100, 48000, 96000] as const)('retains the accumulated phase across Rate changes at %i Hz', sampleRate => {
    const { project, track, device } = fixture(sampleRate); device.parameters.rate.value = 0.8; device.parameters.depth.value = 1; device.parameters.mix.value = 1;
    lane(project, device, 'rate', [[480, 3, 'hold'], [960, 0.5]]);
    const ramp = Float32Array.from({ length: sampleRate * 2 }, (_, i) => i / sampleRate); const audio: Stereo = [ramp.slice(), ramp.slice()]; processDevice(audio, device, sampleRate, renderAutomation(project, track).devices.get(device.id));
    for (const tick of [192, 480, 481, 768, 960, 961, 1440, 2880]) {
      const frame = ticksToSamples(project, tick); const time = frame / sampleRate;
      const cycles = Math.min(time, 0.25) * 0.8 + Math.max(0, Math.min(time, 0.5) - 0.25) * 3 + Math.max(0, time - 0.5) * 0.5;
      for (let c = 0; c < 2; c++) expect(audio[c][frame]).toBeCloseTo(time - 0.015 - 0.005 * Math.sin(2 * Math.PI * cycles + c * Math.PI / 2), 6);
    }
  });
  it.each([44100, 48000, 96000] as const)('integrates a linear Rate curve rather than multiplying the current rate by time at %i Hz', sampleRate => {
    const { project, track, device } = fixture(sampleRate); device.parameters.depth.value = 1; device.parameters.mix.value = 1;
    lane(project, device, 'rate', [[0, 0.01], [1920, 10]]);
    const ramp = Float32Array.from({ length: sampleRate + 1 }, (_, i) => i / sampleRate); const audio: Stereo = [ramp.slice(), ramp.slice()]; processDevice(audio, device, sampleRate, renderAutomation(project, track).devices.get(device.id));
    for (let frame = Math.ceil(sampleRate * 0.025); frame <= sampleRate; frame += 137) {
      // Sum rates for completed sample intervals: .01 + 9.99*n/sampleRate.
      const cycles = 0.01 * frame / sampleRate + 9.99 * frame * (frame - 1) / (2 * sampleRate ** 2);
      for (let c = 0; c < 2; c++) expect(audio[c][frame]).toBeCloseTo(frame / sampleRate - 0.015 - 0.005 * Math.sin(2 * Math.PI * cycles + c * Math.PI / 2), 6);
    }
  });
  it('keeps modulation phase while Depth is zero and exposes it when Depth returns', () => {
    const { project, track, device } = fixture(); device.parameters.rate.value = 1; device.parameters.depth.value = 0; device.parameters.mix.value = 1;
    lane(project, device, 'rate', [[480, 2]]); lane(project, device, 'depth', [[960, 1, 'hold'], [1440, 0]]);
    const ramp = Float32Array.from({ length: 48000 }, (_, i) => i / 48000); const audio: Stereo = [ramp.slice(), ramp.slice()]; processDevice(audio, device, 48000, renderAutomation(project, track).devices.get(device.id));
    for (const frame of [6000, 18000, 24000, 30000, 36000, 42000]) {
      const time = frame / 48000; const cycles = Math.min(time, 0.25) + Math.max(0, time - 0.25) * 2; const depth = frame >= 24000 && frame < 36000 ? 1 : 0;
      for (let c = 0; c < 2; c++) expect(audio[c][frame]).toBeCloseTo(time - 0.015 - 0.005 * depth * Math.sin(2 * Math.PI * cycles + c * Math.PI / 2), 7);
    }
  });
  it('keeps exact dry bytes while Rate/Depth and delayed history continue into wet re-entry', () => {
    const { project, track, device } = fixture(); device.parameters.mix.value = 1;
    lane(project, device, 'rate', [[0, 0.1], [1920, 10]]); lane(project, device, 'depth', [[0, 0], [1920, 1]]);
    const source = Float32Array.from({ length: 48000 }, (_, i) => i < 8 ? -0 : Math.sin(i * 0.003) * 4); const input: Stereo = [source, source.map(value => -value / 2)]; const wet = copy(input); processDevice(wet, device, 48000, renderAutomation(project, track).devices.get(device.id));
    device.parameters.mix.value = 0; lane(project, device, 'mix', [[0, 0, 'hold'], [960, 1, 'hold'], [1440, 0, 'hold'], [1728, 1]]); const audio = copy(input); processDevice(audio, device, 48000, renderAutomation(project, track).devices.get(device.id));
    for (let c = 0; c < 2; c++) {
      expect(audio[c].slice(0, 24000)).toEqual(input[c].slice(0, 24000)); expect(audio[c].slice(24000, 36000)).toEqual(wet[c].slice(24000, 36000)); expect(audio[c].slice(36000, 43200)).toEqual(input[c].slice(36000, 43200)); expect(audio[c].slice(43200)).toEqual(wet[c].slice(43200));
    }
    expect(audio[0][24000]).not.toBe(0);
  });
  it('preserves static PCM under equivalent constant lanes, bypass and no-Mix-lane dry output', () => {
    for (const [rate, depth, mix] of [[0.01, 0, 0.3], [0.8, 0.35, 0.3], [10, 1, 1]]) {
      const { project, track, device } = fixture(); const values = { rate, depth, mix }; for (const [key, value] of Object.entries(values)) device.parameters[key].value = value;
      const input: Stereo = [Float32Array.from({ length: 24000 }, (_, i) => i < 8 ? -0 : Math.sin(i * 0.01) * 4), new Float32Array(24000)]; const baseline = copy(input); processDevice(baseline, device, 48000);
      for (const [key, value] of Object.entries(values)) lane(project, device, key, [[0, value]]); const audio = copy(input); processDevice(audio, device, 48000, renderAutomation(project, track).devices.get(device.id)); expect(audio).toEqual(baseline); expect(audio[1].every(value => value === 0)).toBe(true);
      device.bypassed = true; const bypass = copy(input); processDevice(bypass, device, 48000, renderAutomation(project, track).devices.get(device.id)); expect(bypass).toEqual(input);
      device.bypassed = false; device.parameters.mix.value = 0; processDevice(bypass, device, 48000, { tickAt: frame => frame, readers: { rate: () => 10, depth: () => 1 } }); expect(bypass).toEqual(input);
    }
  });
  it('maps narrowed Depth/Mix and fixed Rate through a tempo ramp and equal-tick precedence', () => {
    const { project, track, device } = fixture(); Object.assign(device.parameters.rate, { min: 2, max: 2, value: 2 }); Object.assign(device.parameters.depth, { min: 0.2, max: 0.8 }); Object.assign(device.parameters.mix, { min: 0.2, max: 0.8 });
    project.tempoEvents[project.tempoOrder[0]].curve = 'linear'; const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 60, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    lane(project, device, 'rate', [[0, 2]]); lane(project, device, 'depth', [[0, 0.2, 'bezier', 1], [1920, 0.8]]); lane(project, device, 'mix', [[0, 0.2], [1920, 0.5], [1920, 0.8]]);
    const middle = ticksToSamples(project, 960); const end = ticksToSamples(project, 1920); const ramp = Float32Array.from({ length: end + 1 }, (_, i) => i / 48000); const audio: Stereo = [ramp.slice(), ramp.slice()]; processDevice(audio, device, 48000, renderAutomation(project, track).devices.get(device.id));
    const fraction = 2 * (1 - Math.exp(-middle / (48000 * 2)));
    for (const [frame, depth, mix] of [[middle, 0.2 + 0.6 * (2 * fraction - fraction ** 2), 0.2 + 0.3 * fraction], [end, 0.8, 0.8]]) {
      const time = frame / 48000; for (let c = 0; c < 2; c++) { const delay = 0.015 + 0.005 * depth * Math.sin(2 * Math.PI * 2 * time + c * Math.PI / 2); expect(audio[c][frame]).toBeCloseTo(time - mix * delay, 6); }
    }
  });
  it('reads independent controls once per absolute sample, including dry spans', () => {
    const { device } = fixture(); const calls: number[][] = [[], [], []]; const audio: Stereo = [new Float32Array(200), new Float32Array(200)];
    processDevice(audio, device, 48000, { startSample: 400, tickAt: frame => frame * 2, readers: Object.fromEntries(['rate', 'depth', 'mix'].map((key, index) => [key, (frame: number, tick: number) => { expect(tick).toBe(frame * 2); calls[index].push(frame); return key === 'mix' ? 0 : undefined; }])) });
    for (const call of calls) expect(call).toEqual(Array.from({ length: 200 }, (_, i) => i + 400));
  });
  it('bounds finite headroom and the wet tail under rapid full-range controls', () => {
    const { device } = fixture(); const source = Float32Array.from({ length: 4096 }, (_, i) => i < 1000 ? (i % 2 ? 2 ** 127 : -(2 ** 127)) : 0); const audio: Stereo = [source.slice(), new Float32Array(source.length)];
    processDevice(audio, device, 48000, { tickAt: frame => frame, readers: { rate: frame => frame % 3 ? 0.01 : 10, depth: frame => frame % 5 ? 1 : 0, mix: frame => frame % 7 ? 1 : 0 } });
    expect(audio[0].every(value => Number.isFinite(value) && Math.abs(value) <= 2 ** 127)).toBe(true); expect(audio[0].subarray(1961).every(value => value === 0)).toBe(true); expect(audio[1].every(value => value === 0)).toBe(true);
  });
  it.each(['rate', 'depth', 'mix'] as const)('rejects invalid %s ranges and nonautomatable descriptors', parameterId => {
    const { project, track, device } = fixture(); const descriptor = device.parameters[parameterId]; lane(project, device, parameterId, [[0, descriptor.value]]); const original = { ...descriptor };
    descriptor.min -= 0.0001; expect(() => renderAutomation(project, track)).toThrow('finite bounds'); Object.assign(descriptor, original); descriptor.max += 0.0001; expect(() => renderAutomation(project, track)).toThrow('finite bounds'); Object.assign(descriptor, original); descriptor.automatable = false; expect(() => renderAutomation(project, track)).toThrow('automatable');
  });
});

describe('Chorus automation project rendering', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-chorus-automation-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function source(project: AIMuseProject, trackId: string) {
    const input = Float32Array.from({ length: 96000 }, (_, i) => i % 24000 < 3000 ? 0.5 : 0.001); const audio: Stereo = [input, input.map(value => -value / 2)];
    const bytes = encodeFloat32Wav(audio, 48000); const path = join(root, `source-${sequence++}.wav`); await writeFile(path, bytes);
    const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Chorus source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked' as const, externalPath: path, sampleRate: 48000, channels: 2, durationSamples: 96000 }; project.assets[asset.id] = asset;
    const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', name: 'Chorus source', trackId, color: '#fff', startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, assetId: asset.id, sourceStartSample: 0, sourceDurationSamples: 96000, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] };
    const track = project.tracks[trackId]; track.kind = 'audio'; project.clips[clip.id] = clip; track.clipIds.push(clip.id);
  }
  async function render(project: AIMuseProject, options: Partial<ProjectRenderRequest> = {}) {
    const destination = join(root, `output-${sequence++}.wav`); await renderProjectToWav({ project, destination, endTick: 3840, ...options }); return decodeWav(await readFile(destination));
  }
  it('preserves repeat/crop history and exact static fallback when all three lanes are bypassed', async () => {
    const { project, track, device } = fixture(); await source(project, track.id);
    project.tempoEvents[project.tempoOrder[0]].curve = 'linear'; const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 90, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id); const baseline = await render(project);
    const lanes = [lane(project, device, 'rate', [[0, 0.1], [3840, 10]]), lane(project, device, 'depth', [[0, 0.9], [3840, 0.3]]), lane(project, device, 'mix', [[0, 0, 'hold'], [960, 1]])];
    const full = await render(project); expect(full.data).not.toEqual(baseline.data); expect((await render(project)).data).toEqual(full.data); expect((await render(project, { startTick: 1440 })).data).toEqual(full.data.map(channel => channel.slice(ticksToSamples(project, 1440))));
    for (const lane of lanes) lane.bypassed = true; expect((await render(project)).data).toEqual(baseline.data); for (const lane of lanes) lane.bypassed = false; device.bypassed = true; const dry = await render(project); for (const lane of lanes) lane.bypassed = true; expect((await render(project)).data).toEqual(dry.data);
  });
  it('keeps source/bus/master histories independent and inserts before faders and normalization input', async () => {
    const { project, track, device } = fixture(); await source(project, track.id);
    const bus = createTrack('aux', 'Chorus return', '#fff'); project.tracks[bus.id] = bus; project.trackOrder.push(bus.id); track.routing.outputTrackId = bus.id; bus.gainDb = 3;
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!; master.gainDb = -6;
    const busDevice = makeBuiltinDevice(bus.id, 'chorus'); project.devices[busDevice.id] = busDevice; bus.deviceIds.push(busDevice.id);
    const masterDevice = makeBuiltinDevice(master.id, 'chorus'); project.devices[masterDevice.id] = masterDevice; master.deviceIds.push(masterDevice.id);
    lane(project, device, 'rate', [[0, 0.01], [3840, 10]]); lane(project, busDevice, 'depth', [[0, 0.9], [3840, 0]]); lane(project, masterDevice, 'mix', [[0, 0], [3840, 1]]);
    const stem = await render(project, { trackIds: [track.id], stem: true }); const busStem = await render(project, { trackIds: [bus.id], stem: true }); const raw = await render(project, { skipMasterFader: true }); const full = await render(project);
    const expectedBus: Stereo = [stem.data[0].map(value => 0 + value), stem.data[1].map(value => 0 + value)]; processDevice(expectedBus, busDevice, 48000, renderAutomation(project, bus).devices.get(busDevice.id)); for (const channel of expectedBus) for (let i = 0; i < channel.length; i++) channel[i] *= 10 ** (3 / 20); expect(busStem.data).toEqual(expectedBus);
    const expectedMaster: Stereo = [busStem.data[0].map(value => 0 + value), busStem.data[1].map(value => 0 + value)]; processDevice(expectedMaster, masterDevice, 48000, renderAutomation(project, master).devices.get(masterDevice.id)); expect(raw.data).toEqual(expectedMaster); expect(full.data).toEqual(expectedMaster.map(channel => channel.map(value => value * 10 ** (-6 / 20))));
    const utility = makeBuiltinDevice(track.id, 'saturator'); utility.parameters.drive.value = 24; project.devices[utility.id] = utility; track.deviceIds.push(utility.id); const after = await render(project); track.deviceIds.reverse(); expect((await render(project)).data).not.toEqual(after.data);
  });
  it('rejects duplicate and unsupported controls without overwriting a retained destination', async () => {
    const { project, track, device } = fixture(); await source(project, track.id); lane(project, device, 'depth', [[0, 0.5]]); const duplicate = lane(project, device, 'depth', [[0, 0.2]]);
    const destination = join(root, 'retained.wav'); await writeFile(destination, 'retained'); await expect(renderProjectToWav({ project, destination })).rejects.toThrow('multiple populated lanes'); expect(await readFile(destination, 'utf8')).toBe('retained'); duplicate.target = { kind: 'device', deviceId: device.id, parameterId: 'knee' }; await expect(renderProjectToWav({ project, destination })).rejects.toThrow('supported only'); expect(await readFile(destination, 'utf8')).toBe('retained');
  });
});
