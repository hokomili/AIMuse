import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, createTrack, entityBase, ticksToSamples, type AIMuseProject, type AudioClip, type AutomationLane, type Track } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { renderProjectToWav, type ProjectRenderRequest } from '../../src/main/project-renderer';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { processCompressor } from '../../src/main/render-compressor';
import { processDevice, type Stereo } from '../../src/main/render-dsp';
import { renderAutomation } from '../../src/main/render-automation';
import * as wavSource from '../../src/main/render-wav-source';
import { readProjectFolder, saveProjectFolder } from '../../src/main/persistence';

function closePCM(actual: Float32Array[], expected: Float32Array[]) { expect(actual.length).toBe(expected.length); for (let c = 0; c < actual.length; c++) { expect(actual[c].length).toBe(expected[c].length); let error = 0; for (let i = 0; i < actual[c].length; i++) error = Math.max(error, Math.abs(actual[c][i] - expected[c][i])); expect(error).toBeLessThan(5e-7); } }
function curve(project: AIMuseProject, track: Track, target: AutomationLane['target'], minimum: number, maximum: number, values: Array<[number, number]>) {
  const points = values.map(([tick, value]) => ({ ...entityBase('point'), tick, value: (value - minimum) / (maximum - minimum), curve: 'hold' as const }));
  const lane: AutomationLane = { ...entityBase('lane'), trackId: track.id, target, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false }; project.automationLanes[lane.id] = lane; track.automationLaneIds.push(lane.id);
}

describe('rendered Compressor sidechain routing', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-compressor-sidechain-')); });
  afterEach(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });
  async function fixture(rate: 44100 | 48000 | 96000 = 48000) {
    const project = createProject('song'); project.settings.sampleRate = rate; const target = project.tracks[project.trackOrder[0]]; target.kind = 'audio';
    const key = createTrack('audio', 'Key', '#abcdef'); project.tracks[key.id] = key; project.trackOrder.push(key.id);
    async function audio(track: Track, left: number, right: number) {
      const path = join(root, `${track.name}-${sequence++}.wav`); const bytes = encodeFloat32Wav([new Float32Array(rate).fill(left), new Float32Array(rate).fill(right)], rate); await writeFile(path, bytes);
      const asset = { ...entityBase('asset'), kind: 'audio' as const, name: track.name, mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked' as const, externalPath: path }; project.assets[asset.id] = asset;
      const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', name: track.name, trackId: track.id, assetId: asset.id, startTick: 0, durationTicks: 1920, color: track.color, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, sourceStartSample: 0, sourceDurationSamples: rate, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] }; project.clips[clip.id] = clip; track.clipIds.push(clip.id); return { asset, clip };
    }
    const program = await audio(target, 0.1, -0.04); const detector = await audio(key, 0.8, -0.4);
    const device = makeBuiltinDevice(target.id, 'compressor'); device.parameters.attack.value = 0.001; project.devices[device.id] = device; target.deviceIds.push(device.id);
    const route = { ...entityBase('sidechain'), sourceTrackId: key.id, destinationDeviceId: device.id, busIndex: 0, enabled: true }; project.sidechains[route.id] = route;
    const render = async (options: Partial<ProjectRenderRequest> = {}) => { const destination = join(root, `render-${sequence++}.wav`); await renderProjectToWav({ project, destination, endTick: 1920, ...options }); return decodeWav(await readFile(destination)).data; };
    const stem = (track: Track) => render({ trackIds: [track.id], stem: true });
    return { project, target, key, device, route, program, detector, render, stem };
  }
  it.each([44100, 48000, 96000] as const)('keeps the external key out of target stems and applies analytical linked attenuation at %i Hz', async rate => {
    const h = await fixture(rate); const key = await h.stem(h.key); h.device.bypassed = true; const dry = await h.stem(h.target); h.device.bypassed = false;
    const expected = dry.map(channel => channel.slice()) as Stereo; processCompressor(expected, h.device, rate, undefined, key as Stereo); const compressed = await h.stem(h.target); expect(compressed).toEqual(expected);
    expect(compressed[0][rate - 1] / dry[0][rate - 1]).toBeCloseTo((10 ** (-18 / 20) / 0.8) ** 0.75, 6);
    closePCM(await h.render(), compressed.map((channel, c) => channel.map((value, i) => value + key[c][i]))); expect(await h.stem(h.key)).toEqual(key);
  });
  it('retains a full detector in selected and solo output without making it audible or giving it program meters', async () => {
    const h = await fixture(); const expected = await h.stem(h.target); expect(await h.render({ trackIds: [h.target.id] })).toEqual(expected);
    h.target.solo = true; expect(await h.render()).toEqual(expected); expect(await h.stem(h.target)).toEqual(expected);
    const result = await renderProjectToWav({ project: h.project, destination: join(root, 'analysis.wav'), endTick: 1920, analysisOnly: true }); expect(result.analysis!.tracks[h.key.id]).toEqual({ peakL: 0, peakR: 0, rmsL: 0, rmsR: 0 }); expect(result.analysis!.tracks[h.target.id].rmsL).toBeGreaterThan(0); expect(result.analysis!.tracks[h.target.id].rmsL).toBeLessThan(0.05);
    h.key.mute = true; const mutedKey = await h.stem(h.target); expect(mutedKey[0].every(value => value === Math.fround(0.1))).toBe(true); h.key.mute = false; h.route.enabled = false; expect(await h.stem(h.target)).toEqual(mutedKey);
  });
  it('uses the source after inserts, volume and stereo balance but before its downstream master', async () => {
    const h = await fixture(); const utility = makeBuiltinDevice(h.key.id, 'utility'); utility.parameters.gain.value = -6; h.project.devices[utility.id] = utility; h.key.deviceIds.push(utility.id); h.key.gainDb = -6; h.key.pan = 1;
    const key = await h.stem(h.key); h.device.bypassed = true; const dry = await h.stem(h.target); h.device.bypassed = false; const expected = dry.map(channel => channel.slice()) as Stereo; processCompressor(expected, h.device, 48000, undefined, key as Stereo); expect(await h.stem(h.target)).toEqual(expected);
    const master = Object.values(h.project.tracks).find(track => track.kind === 'master')!; master.gainDb = -24; expect(await h.stem(h.target)).toEqual(expected);
  });
  it('uses complete aux inputs as a post-fader detector without adding aux/key audio to a selected mix', async () => {
    const h = await fixture(); const bus = createTrack('aux', 'Key return', '#fedcba'); h.project.tracks[bus.id] = bus; h.project.trackOrder.push(bus.id); h.key.routing.outputTrackId = bus.id; bus.gainDb = -3; h.route.sourceTrackId = bus.id;
    const key = await h.stem(bus); h.device.bypassed = true; const dry = await h.stem(h.target); h.device.bypassed = false; const expected = dry.map(channel => channel.slice()) as Stereo; processCompressor(expected, h.device, 48000, undefined, key as Stereo);
    expect(await h.render({ trackIds: [h.target.id] })).toEqual(expected); expect(await h.stem(h.target)).toEqual(expected);
  });
  it('shares one complete key render between multiple detector consumers and separates its excluded program cache', async () => {
    const h = await fixture(); const second = createTrack('audio', 'Second program', '#fedcba'); h.project.tracks[second.id] = second; h.project.trackOrder.push(second.id); const clip = { ...structuredClone(h.program.clip), ...entityBase('clip'), trackId: second.id }; h.project.clips[clip.id] = clip; second.clipIds.push(clip.id);
    const device = { ...structuredClone(h.device), ...entityBase('device'), trackId: second.id }; h.project.devices[device.id] = device; second.deviceIds.push(device.id); const route = { ...h.route, ...entityBase('sidechain'), destinationDeviceId: device.id }; h.project.sidechains[route.id] = route;
    const spy = vi.spyOn(wavSource, 'readRenderWav'); const both = await h.render({ trackIds: [h.target.id, second.id] }); expect(spy.mock.calls.filter(call => call[1].id === h.detector.asset.id)).toHaveLength(1);
    const one = await h.stem(h.target); closePCM(both, one.map(channel => channel.map(value => 2 * value)));
  });
  it('keeps absolute key/parameter automation and crop history through source timing, level changes and inserted effects', async () => {
    const h = await fixture(); h.detector.clip.startTick = 240; h.detector.clip.loopEnabled = true; h.detector.clip.loopLengthTicks = 480;
    curve(h.project, h.key, { kind: 'track', parameter: 'gainDb' }, -60, 12, [[0, 0], [960, -24]]);
    curve(h.project, h.target, { kind: 'device', deviceId: h.device.id, parameterId: 'threshold' }, -60, 0, [[0, -18], [721, -24], [1300, -6]]);
    curve(h.project, h.target, { kind: 'device', deviceId: h.device.id, parameterId: 'release' }, 0.01, 3, [[0, 0.12], [1100, 0.4]]);
    const key = await h.stem(h.key); h.device.bypassed = true; const dry = await h.stem(h.target); h.device.bypassed = false; const expected = dry.map(channel => channel.slice()) as Stereo;
    processCompressor(expected, h.device, 48000, renderAutomation(h.project, h.target).devices.get(h.device.id), key as Stereo); expect(await h.stem(h.target)).toEqual(expected);
    const effect = makeBuiltinDevice(h.target.id, 'saturator'); effect.parameters.drive.value = 18; h.project.devices[effect.id] = effect; h.target.deviceIds.push(effect.id); processDevice(expected, effect, 48000); expect(await h.stem(h.target)).toEqual(expected);
    expect(await h.render({ trackIds: [h.target.id], stem: true, startTick: 817 })).toEqual(expected.map(channel => channel.slice(ticksToSamples(h.project, 817))));
  });
  it('preserves canonical sidechains and their sound across project save/load', async () => {
    const h = await fixture(); const audio = await h.stem(h.target); const before = structuredClone(h.project); const saved = await saveProjectFolder(h.project, join(root, 'Sidechain project'), { appVersion: 'test' }); const loaded = await readProjectFolder(saved.projectPath);
    expect(loaded.project.sidechains).toEqual(h.project.sidechains); expect(await h.render({ project: loaded.project, trackIds: [h.target.id], stem: true })).toEqual(audio); expect(h.project).toEqual(before);
  });
  it('rejects unsupported bus/device/source, duplicate and feedback routes before replacing a destination', async () => {
    const h = await fixture(); const destination = join(root, 'retained.wav'); await writeFile(destination, 'retained');
    const rejected = async (pattern: string) => { await expect(renderProjectToWav({ project: h.project, destination, endTick: 1920 })).rejects.toThrow(pattern); expect(await readFile(destination, 'utf8')).toBe('retained'); };
    h.route.busIndex = 1; await rejected('external bus 0'); h.route.busIndex = 0; h.device.builtinKind = 'utility'; await rejected('external bus 0'); h.device.builtinKind = 'compressor';
    h.key.kind = 'folder'; await rejected('audio-producing'); h.key.kind = 'audio'; const duplicate = { ...h.route, ...entityBase('sidechain') }; h.project.sidechains[duplicate.id] = duplicate; await rejected('multiple enabled'); delete h.project.sidechains[duplicate.id];
    h.route.sourceTrackId = h.target.id; await rejected('Cyclic output/send/sidechain'); const bus = createTrack('aux', 'Feedback return', '#abc'); h.project.tracks[bus.id] = bus; h.project.trackOrder.push(bus.id); h.target.routing.outputTrackId = bus.id; h.route.sourceTrackId = bus.id; await rejected('Cyclic output/send/sidechain');
    h.target.routing.outputTrackId = undefined; const send = { ...entityBase('send'), sourceTrackId: h.target.id, destinationTrackId: bus.id, gainDb: 0, preFader: true, enabled: true }; h.project.sends[send.id] = send; await rejected('Cyclic output/send/sidechain');
    send.enabled = false; h.route.sourceTrackId = h.key.id; h.detector.asset.externalPath = join(root, 'missing-key.wav'); await rejected('ENOENT');
    h.device.bypassed = true; h.route.busIndex = 1; expect((await h.stem(h.target))[0].every(value => value === Math.fround(0.1))).toBe(true); h.device.bypassed = false; h.route.enabled = false; expect((await h.stem(h.target))[0].every(value => value === Math.fround(0.1))).toBe(true);
  });
});
