import { expectSamePcm } from '../fixtures/exact-audio';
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
  const project = createProject('song', 'Saturator automation'); project.settings.sampleRate = rate; const track = project.tracks[project.trackOrder[0]];
  const device = makeBuiltinDevice(track.id, 'saturator'); project.devices[device.id] = device; track.deviceIds.push(device.id); return { project, track, device };
}
function lane(project: AIMuseProject, device: Device, parameterId: string, values: Array<[number, number, AutomationPoint['curve']?, number?]>): AutomationLane {
  const points = values.map(([tick, value, curve = 'linear', tension]) => ({ ...entityBase('point'), tick, value, curve, tension }));
  const result: AutomationLane = { ...entityBase('lane'), trackId: device.trackId, target: { kind: 'device', deviceId: device.id, parameterId }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false };
  project.automationLanes[result.id] = result; project.tracks[device.trackId].automationLaneIds.push(result.id); return result;
}
const copy = (input: Stereo): Stereo => [input[0].slice(), input[1].slice()];
const softClip = (input: number, db: number, mix: number) => Math.fround(input * (1 - mix) + Math.tanh(input * 10 ** (db / 20)) * mix);

describe('Saturator automation', () => {
  it.each([44100, 48000, 96000] as const)('follows independently authored drive/mix at exact musical positions at %i Hz', rate => {
    const { project, track, device } = fixture(rate); device.parameters.drive.value = 6; device.parameters.mix.value = 0.25;
    lane(project, device, 'drive', [[480, 0, 'linear'], [1440, 1, 'hold'], [1920, 0]]);
    lane(project, device, 'mix', [[960, 0, 'linear'], [1920, 1]]);
    const audio: Stereo = [new Float32Array(rate * 2).fill(0.125), new Float32Array(rate * 2).fill(-0.75)]; const original = copy(audio);
    processDevice(audio, device, rate, renderAutomation(project, track).devices.get(device.id));
    for (const [tick, db, mix] of [[0, 6, 0.25], [480, 0, 0.25], [960, 18, 0], [1440, 36, 0.5], [1920, 0, 1], [2400, 0, 1]]) {
      const frame = ticksToSamples(project, tick); for (const channel of [0, 1]) expect(audio[channel][frame]).toBeCloseTo(softClip(original[channel][frame], db, mix), 5);
    }
    expect(audio.every(channel => channel.every(Number.isFinite))).toBe(true);
  });

  it('keeps dry spans exact and catches up skipped drive points when the mix becomes wet', () => {
    const { project, track, device } = fixture(); device.parameters.mix.value = 0;
    lane(project, device, 'drive', [[0, 0, 'hold'], [1, 0.5, 'hold'], [2, 1, 'hold']]);
    const mix = lane(project, device, 'mix', [[0, 0, 'hold'], [3, 1, 'hold'], [4, 0]]);
    const input = Float32Array.from({ length: 150 }, (_, i) => [0, -0, 0.125, -0.5, 2, -3, 3e38, -3e38][i % 8]); const audio: Stereo = [input.slice(), input.slice()];
    processDevice(audio, device, 48000, renderAutomation(project, track).devices.get(device.id));
    for (let i = 0; i < input.length; i++) for (const channel of audio) expect(Object.is(channel[i], i >= 75 && i < 100 ? softClip(input[i], 36, 1) : input[i])).toBe(true);
    mix.bypassed = true; const dry: Stereo = [input.slice(), input.slice()]; processDevice(dry, device, 48000, renderAutomation(project, track).devices.get(device.id)); expectSamePcm(dry, [input, input]);
  });

  it('preserves static PCM exactly for constant automation, bypass and independent channels', () => {
    for (const drive of [0, 3, 18, 36]) for (const mix of [0, 0.25, 1]) {
      const { project, track, device } = fixture(); device.parameters.drive.value = drive; device.parameters.mix.value = mix;
      const source: Stereo = [Float32Array.from({ length: 1024 }, (_, i) => i % 2 ? -0 : 1.5 * Math.sin(i / 12)), new Float32Array(1024)]; const plain = copy(source); processDevice(plain, device, 48000);
      lane(project, device, 'drive', [[0, drive / 36]]); lane(project, device, 'mix', [[0, mix]]);
      const actual = copy(source); processDevice(actual, device, 48000, renderAutomation(project, track).devices.get(device.id)); expectSamePcm(actual, plain);
      device.bypassed = true; const dry = copy(source); processDevice(dry, device, 48000, renderAutomation(project, track).devices.get(device.id)); expectSamePcm(dry, source);
    }
  });

  it('maps narrower/fixed descriptor bounds and Bezier controls through tempo ramps', () => {
    const { project, track, device } = fixture(); Object.assign(device.parameters.drive, { min: 6, max: 18, value: 12, defaultValue: 12 }); Object.assign(device.parameters.mix, { min: 0.25, max: 0.25, value: 0.25, defaultValue: 0.25 });
    project.tempoEvents[project.tempoOrder[0]].curve = 'linear'; const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 60, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    lane(project, device, 'drive', [[0, 0, 'bezier', 1], [1920, 1]]); lane(project, device, 'mix', [[0, 0], [1920, 1]]);
    const context = renderAutomation(project, track).devices.get(device.id)!; const frame = ticksToSamples(project, 960); const audio: Stereo = [new Float32Array(frame + 1).fill(0.25), new Float32Array(frame + 1).fill(-0.125)]; processDevice(audio, device, 48000, context);
    expect(audio[0][frame]).toBeCloseTo(softClip(0.25, 15, 0.25), 5); expect(audio[1][frame]).toBeCloseTo(softClip(-0.125, 15, 0.25), 5);
  });

  it('uses the final equal-tick value, keeps absolute sample offsets and rejects nonfinite wet input', () => {
    const { project, track, device } = fixture(); lane(project, device, 'drive', [[0, 0], [960, 1], [960, 0.5]]); lane(project, device, 'mix', [[0, 0], [1920, 1]]);
    const input: Stereo = [new Float32Array(48001).fill(0.125), new Float32Array(48001).fill(-0.125)]; const full = copy(input); processDevice(full, device, 48000, renderAutomation(project, track).devices.get(device.id));
    const context = renderAutomation(project, track).devices.get(device.id)!; const partial: Stereo = [input[0].slice(24000), input[1].slice(24000)]; processDevice(partial, device, 48000, { ...context, startSample: 24000 }); expectSamePcm(partial, full.map(channel => channel.slice(24000))); expect(full[0][24000]).toBe(softClip(0.125, 18, 0.5));
    expect(() => processDevice([new Float32Array([NaN]), new Float32Array(1)], device, 48000, { ...renderAutomation(project, track).devices.get(device.id)!, startSample: 24000 })).toThrow('finite input');
  });

  it.each(['drive', 'mix'] as const)('rejects unsupported %s bounds rather than clipping a descriptor', parameterId => {
    const { project, track, device } = fixture(); lane(project, device, parameterId, [[0, 0.5]]); const descriptor = device.parameters[parameterId];
    descriptor.min = -0.01; expect(() => renderAutomation(project, track)).toThrow('finite bounds'); descriptor.min = 0;
    descriptor.max = parameterId === 'drive' ? 36.01 : 1.01; expect(() => renderAutomation(project, track)).toThrow('finite bounds'); descriptor.max = parameterId === 'drive' ? 36 : 1;
    descriptor.automatable = false; expect(() => renderAutomation(project, track)).toThrow('automatable');
  });
});

describe('Saturator automation project rendering', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-saturator-automation-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function source(project: AIMuseProject, trackId: string) {
    const audio: Stereo = [Float32Array.from({ length: 96000 }, (_, i) => 0.3 * Math.sin(2 * Math.PI * i / 96)), Float32Array.from({ length: 96000 }, (_, i) => 0.1 * Math.cos(2 * Math.PI * i / 43))];
    const bytes = encodeFloat32Wav(audio, 48000); const path = join(root, `source-${sequence++}.wav`); await writeFile(path, bytes);
    const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Saturator source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked' as const, externalPath: path, sampleRate: 48000, channels: 2, durationSamples: 96000 }; project.assets[asset.id] = asset;
    const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', name: 'Saturator source', trackId, color: '#fff', startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, assetId: asset.id, sourceStartSample: 0, sourceDurationSamples: 96000, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] };
    const track = project.tracks[trackId]; track.kind = 'audio'; project.clips[clip.id] = clip; track.clipIds.push(clip.id);
  }
  async function render(project: AIMuseProject, options: Partial<ProjectRenderRequest> = {}) {
    const destination = join(root, `output-${sequence++}.wav`); await renderProjectToWav({ project, destination, endTick: 3840, ...options }); return decodeWav(await readFile(destination));
  }
  it('preserves repeated renders, absolute cropping and exact static fallback with both lanes bypassed', async () => {
    const { project, track, device } = fixture(); await source(project, track.id); const baseline = await render(project);
    const drive = lane(project, device, 'drive', [[0, 0], [3840, 1]]); const mix = lane(project, device, 'mix', [[0, 0], [1920, 1], [3840, 0]]);
    const full = await render(project); expect(full.data).not.toEqual(baseline.data); expectSamePcm((await render(project)).data, full.data); expectSamePcm((await render(project, { startTick: 960 })).data, full.data.map(channel => channel.slice(24000)));
    drive.bypassed = true; mix.bypassed = true; expectSamePcm((await render(project)).data, baseline.data);
    drive.bypassed = false; mix.bypassed = false; device.bypassed = true; const dry = await render(project); drive.bypassed = true; mix.bypassed = true; expectSamePcm((await render(project)).data, dry.data);
  });
  it('keeps nonlinear source/bus/master processing in order before faders and master normalization input', async () => {
    const { project, track, device } = fixture(); await source(project, track.id);
    const bus = createTrack('aux', 'Saturated return', '#fff'); project.tracks[bus.id] = bus; project.trackOrder.push(bus.id); track.routing.outputTrackId = bus.id;
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!; master.gainDb = -6;
    const busDevice = makeBuiltinDevice(bus.id, 'saturator'); project.devices[busDevice.id] = busDevice; bus.deviceIds.push(busDevice.id);
    const masterDevice = makeBuiltinDevice(master.id, 'saturator'); project.devices[masterDevice.id] = masterDevice; master.deviceIds.push(masterDevice.id);
    lane(project, device, 'drive', [[0, 1]]); lane(project, busDevice, 'drive', [[0, 0], [3840, 0.5]]); lane(project, masterDevice, 'mix', [[0, 0], [3840, 1]]);
    const sourceStem = await render(project, { trackIds: [track.id], stem: true }); const busStem = await render(project, { trackIds: [bus.id], stem: true }); const rawMaster = await render(project, { skipMasterFader: true }); const full = await render(project);
    const expectedBus = copy(sourceStem.data as Stereo); processDevice(expectedBus, busDevice, 48000, renderAutomation(project, bus).devices.get(busDevice.id)); expectSamePcm(busStem.data, expectedBus);
    const expectedMaster = copy(busStem.data as Stereo); processDevice(expectedMaster, masterDevice, 48000, renderAutomation(project, master).devices.get(masterDevice.id)); expectSamePcm(rawMaster.data, expectedMaster); expectSamePcm(full.data, expectedMaster.map(channel => channel.map(value => value * 10 ** (-6 / 20))));
    const utility = makeBuiltinDevice(track.id, 'utility'); utility.parameters.gain.value = -12; project.devices[utility.id] = utility; track.deviceIds.push(utility.id); const attenuatedAfter = await render(project); track.deviceIds.reverse(); expect((await render(project)).data).not.toEqual(attenuatedAfter.data);
  });
  it('rejects duplicate/unsupported lanes before replacing an existing destination', async () => {
    const { project, track, device } = fixture(); await source(project, track.id); lane(project, device, 'mix', [[0, 1]]); const duplicate = lane(project, device, 'mix', [[0, 0]]);
    const destination = join(root, 'keep.wav'); await writeFile(destination, 'retained'); await expect(renderProjectToWav({ project, destination })).rejects.toThrow('multiple populated lanes'); expect(await readFile(destination, 'utf8')).toBe('retained');
    duplicate.bypassed = true; await render(project); duplicate.target = { kind: 'device', deviceId: device.id, parameterId: 'tone' }; duplicate.bypassed = false; await expect(renderProjectToWav({ project, destination })).rejects.toThrow('supported only'); expect(await readFile(destination, 'utf8')).toBe('retained');
  });
});
