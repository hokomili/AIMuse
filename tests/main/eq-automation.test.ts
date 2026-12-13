import { expectSamePcm } from '../fixtures/exact-audio';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createProject, createTrack, entityBase, ticksToSamples, type AIMuseProject, type AudioClip, type AutomationLane, type Device } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { renderAutomation, type DeviceAutomationContext } from '../../src/main/render-automation';
import { processDevice, type Stereo } from '../../src/main/render-dsp';
import { renderProjectToWav, type ProjectRenderRequest } from '../../src/main/project-renderer';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';

const bands = ['lowGain', 'midGain', 'highGain'] as const;
function fixture(rate: 44100 | 48000 | 96000 = 48000) {
  const project = createProject('song', 'EQ automation'); project.settings.sampleRate = rate; const track = project.tracks[project.trackOrder[0]];
  const device = makeBuiltinDevice(track.id, 'eq'); project.devices[device.id] = device; track.deviceIds.push(device.id);
  return { project, track, device };
}
function lane(project: AIMuseProject, device: Device, parameterId: string, values: Array<[number, number, ('hold' | 'linear' | 'bezier')?, number?]>): AutomationLane {
  const points = values.map(([tick, value, curve = 'linear', tension]) => ({ ...entityBase('point'), tick, value, curve, tension }));
  const result: AutomationLane = { ...entityBase('lane'), trackId: device.trackId, target: { kind: 'device', deviceId: device.id, parameterId }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false };
  project.automationLanes[result.id] = result; project.tracks[device.trackId].automationLaneIds.push(result.id); return result;
}
const copy = (data: Stereo): Stereo => [data[0].slice(), data[1].slice()];
function signal(rate: number, seconds = 1): Stereo {
  const left = Float32Array.from({ length: rate * seconds }, (_, i) => 0.1 * (Math.sin(2 * Math.PI * 120 * i / rate) + Math.sin(2 * Math.PI * 1000 * i / rate) + Math.sin(2 * Math.PI * 6000 * i / rate)));
  return [left, left.map(value => -value)];
}
function maxDifference(a: Float32Array, b: Float32Array): number { let maximum = 0; for (let i = 0; i < a.length; i++) maximum = Math.max(maximum, Math.abs(a[i] - b[i])); return maximum; }
function peak(a: Float32Array): number { let maximum = 0; for (const value of a) maximum = Math.max(maximum, Math.abs(value)); return maximum; }
function rms(a: Float32Array): number { return Math.sqrt(a.reduce((sum, value) => sum + value * value, 0) / a.length); }

describe('automated EQ signal path', () => {
  it.each([44100, 48000, 96000] as const)('matches the established static impulse/tone response at %i Hz', rate => {
    const impulse: Stereo = [new Float32Array(rate), new Float32Array(rate)];
    impulse[0][0] = 0.5;
    const inputs = [signal(rate), impulse];
    for (const band of bands) for (const gain of [-18, -6, 0, 6, 18]) {
      const { device } = fixture(rate); device.parameters[band].value = gain;
      for (const input of inputs) {
        const plain = copy(input); const automated = copy(input); processDevice(plain, device, rate);
        processDevice(automated, device, rate, { readers: { [band]: () => gain }, tickAt: () => 0 });
        for (const channel of [0, 1]) expect(maxDifference(plain[channel], automated[channel])).toBeLessThan(1e-6);
        if (gain === 0) expectSamePcm(automated, input);
      }
    }
  });

  it.each(bands)('uses static %s before its first point and reaches the authored gain', band => {
    const { project, track, device } = fixture(); device.parameters[band].value = -6;
    lane(project, device, band, [[960, 5 / 6, 'hold']]);
    const frequency = band === 'lowGain' ? 120 : band === 'midGain' ? 1000 : 6000;
    const input: Stereo = [Float32Array.from({ length: 96000 }, (_, i) => 0.1 * Math.sin(2 * Math.PI * frequency * i / 48000)), new Float32Array(96000)];
    const actual = copy(input); const staticAudio = copy(input); processDevice(staticAudio, device, 48000); processDevice(actual, device, 48000, renderAutomation(project, track).devices.get(device.id));
    expect(maxDifference(actual[0].subarray(0, 24000), staticAudio[0].subarray(0, 24000))).toBeLessThan(1e-6);
    const db = 20 * Math.log10(rms(actual[0].subarray(72000)) / rms(input[0].subarray(72000)));
    expect(db).toBeCloseTo(band === 'midGain' ? 12 : 6, 3); expect(actual[1].every(value => value === 0)).toBe(true);
  });

  it.each([44100, 48000, 96000] as const)('keeps rapidly changing gain-extreme impulse responses bounded and decaying at %i Hz', rate => {
    const { device } = fixture(rate);
    for (const band of bands) for (const period of [1, 7, 31, 127]) {
      const audio: Stereo = [Float32Array.from({ length: rate }, (_, i) => i === 0 ? 1 : 0), new Float32Array(rate)];
      const context: DeviceAutomationContext = { readers: { [band]: (frame: number) => Math.floor(frame / period) % 2 ? -18 : 18 }, tickAt: () => 0 };
      processDevice(audio, device, rate, context); expect(audio[0].every(Number.isFinite)).toBe(true); expect(peak(audio[0])).toBeLessThan(10);
      expect(peak(audio[0].subarray(rate - 100))).toBeLessThan(1e-9); expect(audio[1].every(value => value === 0)).toBe(true);
    }
  });

  it('retains state across gain jumps and continues tracking input at zero gain', () => {
    const { device } = fixture(); const input: Stereo = [Float32Array.from({ length: 500 }, (_, i) => i === 0 ? 1 : 0), new Float32Array(500)];
    const audio = copy(input); processDevice(audio, device, 48000, { readers: { lowGain: frame => frame < 8 ? 0 : 12 }, tickAt: () => 0 });
    expect(audio[0].slice(0, 8)).toEqual(input[0].slice(0, 8)); expect(peak(audio[0].slice(8))).toBeGreaterThan(0.001);
    const continuous = copy(input); processDevice(continuous, device, 48000, { readers: { lowGain: frame => frame < 8 ? 12 : 6 }, tickAt: () => 0 }); expect(peak(continuous[0].slice(8))).toBeGreaterThan(0.001);
  });

  it('maps narrower/fixed ranges, preserves stereo polarity and follows tempo/Bezier curves', () => {
    const { project, track, device } = fixture(); Object.assign(device.parameters.lowGain, { min: -6, max: 6 }); Object.assign(device.parameters.midGain, { min: 3, max: 3, value: 3, defaultValue: 3 });
    project.tempoEvents[project.tempoOrder[0]].curve = 'linear'; const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 60, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    lane(project, device, 'lowGain', [[0, 0, 'bezier', 1], [1920, 1]]); lane(project, device, 'midGain', [[0, 0], [1920, 1]]);
    const context = renderAutomation(project, track).devices.get(device.id)!; const half = ticksToSamples(project, 960);
    expect(context.readers.lowGain!(half, context.tickAt(half))).toBeCloseTo(3, 3); expect(context.readers.midGain!(half, context.tickAt(half))).toBe(3);
    const audio = signal(48000, 2); processDevice(audio, device, 48000, context); expect(audio[0].every(Number.isFinite)).toBe(true); expect(audio[1].every((value, i) => value === -audio[0][i])).toBe(true);
  });
});

describe('EQ automation in shared project renders', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-eq-automation-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function source(project: AIMuseProject, trackId: string) {
    const data = signal(project.settings.sampleRate, 2); const bytes = encodeFloat32Wav(data, project.settings.sampleRate); const path = join(root, `source-${sequence++}.wav`); await writeFile(path, bytes);
    const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'EQ source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked' as const, externalPath: path, sampleRate: project.settings.sampleRate, channels: 2, durationSamples: data[0].length }; project.assets[asset.id] = asset;
    const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', name: 'EQ source', trackId, color: '#fff', startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, assetId: asset.id, sourceStartSample: 0, sourceDurationSamples: data[0].length, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] };
    const track = project.tracks[trackId]; track.kind = 'audio'; project.clips[clip.id] = clip; track.clipIds.push(clip.id);
  }
  async function render(project: AIMuseProject, options: Partial<ProjectRenderRequest> = {}) {
    const destination = join(root, `output-${sequence++}.wav`); await renderProjectToWav({ project, destination, endTick: 3840, ...options }); return decodeWav(await readFile(destination));
  }
  it('retains deterministic range preroll, exact bypass fallback and independent insert instances', async () => {
    const { project, track, device } = fixture(); await source(project, track.id); device.parameters.lowGain.value = -6;
    const baseline = await render(project); const automation = lane(project, device, 'lowGain', [[480, 1, 'hold'], [960, 0, 'linear'], [3840, 1]]);
    const other = makeBuiltinDevice(track.id, 'eq'); project.devices[other.id] = other; track.deviceIds.push(other.id); const otherLane = lane(project, other, 'midGain', [[0, 0], [3840, 1]]);
    const full = await render(project); expectSamePcm((await render(project)).data, full.data); expectSamePcm((await render(project, { startTick: 960 })).data, full.data.map(channel => channel.slice(24000)));
    expect(full.data).not.toEqual(baseline.data); automation.bypassed = true; otherLane.bypassed = true; expectSamePcm((await render(project)).data, baseline.data);
    automation.bypassed = false; device.bypassed = true; const dry = await render(project); automation.bypassed = true; expectSamePcm((await render(project)).data, dry.data);
  });
  it('processes automated bus/master EQ before their faders and downstream nonlinear inserts', async () => {
    const { project, track, device } = fixture(); await source(project, track.id);
    const bus = createTrack('aux', 'EQ return', '#fff'); project.tracks[bus.id] = bus; project.trackOrder.push(bus.id); track.routing.outputTrackId = bus.id;
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!;
    bus.gainDb = -3; master.gainDb = -6;
    const busEq = makeBuiltinDevice(bus.id, 'eq'); project.devices[busEq.id] = busEq; bus.deviceIds.push(busEq.id);
    const masterEq = makeBuiltinDevice(master.id, 'eq'); project.devices[masterEq.id] = masterEq; master.deviceIds.push(masterEq.id);
    lane(project, device, 'lowGain', [[0, 0], [3840, 1]]); lane(project, busEq, 'midGain', [[0, 1], [3840, 0]]); lane(project, masterEq, 'highGain', [[0, 0], [3840, 1]]);
    const sourceStem = await render(project, { trackIds: [track.id], stem: true }); const busStem = await render(project, { trackIds: [bus.id], stem: true }); const full = await render(project);
    const expectedBus = copy(sourceStem.data as Stereo); processDevice(expectedBus, busEq, 48000, renderAutomation(project, bus).devices.get(busEq.id)); for (const channel of expectedBus) for (let i = 0; i < channel.length; i++) channel[i] *= 10 ** (-3 / 20); expectSamePcm(busStem.data, expectedBus);
    const preMaster = copy(busStem.data as Stereo); processDevice(preMaster, masterEq, 48000, renderAutomation(project, master).devices.get(masterEq.id)); expectSamePcm((await render(project, { skipMasterFader: true })).data, preMaster);
    const expectedMaster = preMaster.map(channel => channel.map(value => value * 10 ** (-6 / 20))); expectSamePcm(full.data, expectedMaster);
    const saturator = makeBuiltinDevice(master.id, 'saturator'); project.devices[saturator.id] = saturator; master.deviceIds.push(saturator.id);
    const after = await render(project); const expectedAfter = copy(preMaster); processDevice(expectedAfter, saturator, 48000); for (const channel of expectedAfter) for (let i = 0; i < channel.length; i++) channel[i] *= 10 ** (-6 / 20); expectSamePcm(after.data, expectedAfter);
    master.deviceIds.reverse(); expect((await render(project)).data).not.toEqual(after.data);
  });
  it('rejects duplicate and unsupported EQ targets without overwriting a destination', async () => {
    const { project, track, device } = fixture(); await source(project, track.id); lane(project, device, 'midGain', [[0, 1]]); const duplicate = lane(project, device, 'midGain', [[0, 0]]);
    const destination = join(root, 'keep.wav'); await writeFile(destination, 'retained');
    await expect(renderProjectToWav({ project, destination })).rejects.toThrow('multiple populated lanes'); expect(await readFile(destination, 'utf8')).toBe('retained');
    duplicate.bypassed = true; duplicate.target = { kind: 'device', deviceId: device.id, parameterId: 'frequency' }; await render(project);
    duplicate.bypassed = false; await expect(renderProjectToWav({ project, destination })).rejects.toThrow('supported only'); expect(await readFile(destination, 'utf8')).toBe('retained');
  });
});
