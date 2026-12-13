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
  const project = createProject('song', 'Reverb automation'); project.settings.sampleRate = rate; const track = project.tracks[project.trackOrder[0]];
  const device = makeBuiltinDevice(track.id, 'reverb'); project.devices[device.id] = device; track.deviceIds.push(device.id); return { project, track, device };
}
function lane(project: AIMuseProject, device: Device, parameterId: string, values: Array<[number, number, AutomationPoint['curve']?, number?]>): AutomationLane {
  const descriptor = device.parameters[parameterId];
  const points = values.map(([tick, native, curve = 'linear', tension]) => ({ ...entityBase('point'), tick, value: descriptor.max === descriptor.min ? 0 : (native - descriptor.min) / (descriptor.max - descriptor.min), curve, tension }));
  const result: AutomationLane = { ...entityBase('lane'), trackId: device.trackId, target: { kind: 'device', deviceId: device.id, parameterId }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false };
  project.automationLanes[result.id] = result; project.tracks[device.trackId].automationLaneIds.push(result.id); return result;
}
const copy = (input: Stereo): Stereo => [input[0].slice(), input[1].slice()];
const energy = (data: Float32Array, start = 0, end = data.length) => data.subarray(start, end).reduce((sum, value) => sum + value * value, 0);
const firstLengths = { 44100: [[659, 691], [1741, 1777], [2621, 2657]], 48000: [[719, 751], [1889, 1931], [2851, 2887]], 96000: [[1427, 1499], [3779, 3851], [5711, 5779]] };

describe('Reverb automation', () => {
  it.each([44100, 48000, 96000] as const)('retains excitation history when Size changes before its first reflection at %i Hz', sampleRate => {
    for (const [before, after] of [[0, 1], [1, 0]]) {
      const { project, track, device } = fixture(sampleRate); device.parameters.size.value = before; device.parameters.mix.value = 1; lane(project, device, 'size', [[1, after]]);
      const audio: Stereo = [new Float32Array(sampleRate / 5), new Float32Array(sampleRate / 5)]; audio[0][0] = 1; processDevice(audio, device, sampleRate, renderAutomation(project, track).devices.get(device.id));
      for (let c = 0; c < 2; c++) {
        const initialLength = firstLengths[sampleRate][before * 2][c]; const finalLength = firstLengths[sampleRate][after * 2][c];
        const feedback = 10 ** (-3 * initialLength / (sampleRate * 2.2));
        // First comb return: cross-feed, stored excitation, comb mix .5, two -.5 feedthroughs.
        const expected = Math.fround((c ? 0.25 : 0.75) * Math.sqrt(1 - feedback * feedback)) / 8;
        expect(audio[c].findIndex(value => value !== 0)).toBe(finalLength); expect(audio[c][finalLength]).toBe(expected);
      }
    }
  });
  it.each([44100, 48000, 96000] as const)('changes Decay feedback without erasing pending reflections at %i Hz', sampleRate => {
    for (const [before, after] of [[0.1, 20], [20, 0.1]]) {
      const { project, track, device } = fixture(sampleRate); device.parameters.decay.value = before; device.parameters.mix.value = 1;
      const input: Stereo = [new Float32Array(sampleRate * 2), new Float32Array(sampleRate * 2)]; input[0][0] = 1; const baseline = copy(input); processDevice(baseline, device, sampleRate);
      lane(project, device, 'decay', [[1, after]]); const audio = copy(input); processDevice(audio, device, sampleRate, renderAutomation(project, track).devices.get(device.id));
      for (let c = 0; c < 2; c++) {
        const length = firstLengths[sampleRate][1][c]; const feedback = 10 ** (-3 * length / (sampleRate * before));
        expect(audio[c][length]).toBe(Math.fround((c ? 0.25 : 0.75) * Math.sqrt(1 - feedback * feedback)) / 8);
        if (after > before) expect(energy(audio[c], sampleRate)).toBeGreaterThan(energy(baseline[c], sampleRate) * 100 + 1e-6);
        else expect(energy(audio[c], sampleRate)).toBeLessThan(energy(baseline[c], sampleRate) * 0.001);
      }
    }
  });
  it.each([44100, 48000, 96000] as const)('preserves static PCM with equivalent constant controls and the larger Size history at %i Hz', sampleRate => {
    for (const [size, decay, mix] of [[0, 0.1, 1], [0.55, 2.2, 0.22], [1, 20, 1]]) {
      const { project, track, device } = fixture(sampleRate); const values = { size, decay, mix }; for (const [key, value] of Object.entries(values)) device.parameters[key].value = value;
      const input: Stereo = [Float32Array.from({ length: Math.ceil(sampleRate / 4) }, (_, i) => i < 8 ? -0 : Math.sin(i * 0.01) * 4), new Float32Array(Math.ceil(sampleRate / 4))]; const baseline = copy(input); processDevice(baseline, device, sampleRate);
      for (const [key, value] of Object.entries(values)) lane(project, device, key, [[0, value]]); const audio = copy(input); processDevice(audio, device, sampleRate, renderAutomation(project, track).devices.get(device.id)); expect(audio).toEqual(baseline);
      device.bypassed = true; const bypass = copy(input); processDevice(bypass, device, sampleRate, renderAutomation(project, track).devices.get(device.id)); expect(bypass).toEqual(input);
      device.bypassed = false; device.parameters.mix.value = 0; processDevice(bypass, device, sampleRate, { tickAt: frame => frame, readers: { size: () => 1, decay: () => 20 } }); expect(bypass).toEqual(input);
    }
  });
  it('keeps exact dry bytes and changing Size/Decay history through wet re-entry', () => {
    const { project, track, device } = fixture(); device.parameters.mix.value = 1; lane(project, device, 'size', [[0, 0], [1920, 1]]); lane(project, device, 'decay', [[0, 1], [1920, 5]]);
    const source = Float32Array.from({ length: 48000 }, (_, i) => i < 8 ? -0 : i < 2000 ? Math.sin(i * 0.003) * 4 : 0); const input: Stereo = [source, source.map(value => -value)]; const wet = copy(input); processDevice(wet, device, 48000, renderAutomation(project, track).devices.get(device.id));
    device.parameters.mix.value = 0; lane(project, device, 'mix', [[0, 0, 'hold'], [480, 1, 'hold'], [960, 0, 'hold'], [1440, 1]]); const audio = copy(input); processDevice(audio, device, 48000, renderAutomation(project, track).devices.get(device.id));
    for (let c = 0; c < 2; c++) { expect(audio[c].slice(0, 12000)).toEqual(input[c].slice(0, 12000)); expect(audio[c].slice(12000, 24000)).toEqual(wet[c].slice(12000, 24000)); expect(audio[c].slice(24000, 36000)).toEqual(input[c].slice(24000, 36000)); expect(audio[c].slice(36000)).toEqual(wet[c].slice(36000)); expect(energy(audio[c], 12000, 24000)).toBeGreaterThan(1e-6); }
  });
  it('maps narrowed Size, fixed Decay and Mix curves through tempo and equal-tick precedence', () => {
    const { project, track, device } = fixture(); Object.assign(device.parameters.size, { min: 0.2, max: 0.8 }); Object.assign(device.parameters.decay, { min: 3, max: 3, value: 3 }); device.parameters.mix.value = 1;
    project.tempoEvents[project.tempoOrder[0]].curve = 'linear'; const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 60, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    lane(project, device, 'size', [[0, 0.2], [1920, 0.8]]); lane(project, device, 'decay', [[0, 3]]);
    const middle = ticksToSamples(project, 960); const end = ticksToSamples(project, 1920); const source = Float32Array.from({ length: end + 1 }, (_, i) => Math.sin(i * 0.01)); const input: Stereo = [source, source.map(value => -value / 2)]; const wet = copy(input); processDevice(wet, device, 48000, renderAutomation(project, track).devices.get(device.id));
    Object.assign(device.parameters.mix, { min: 0.2, max: 0.8, value: 0.5 }); lane(project, device, 'mix', [[0, 0.2, 'bezier', 1], [1920, 0.5], [1920, 0.8]]); const audio = copy(input); processDevice(audio, device, 48000, renderAutomation(project, track).devices.get(device.id));
    const fraction = 2 * (1 - Math.exp(-middle / (48000 * 2)));
    for (const [frame, mix] of [[middle, 0.2 + 0.3 * (2 * fraction - fraction ** 2)], [end, 0.8]]) for (let c = 0; c < 2; c++) expect(audio[c][frame]).toBeCloseTo(input[c][frame] * (1 - mix) + wet[c][frame] * mix, 6);
  });
  it('reads independent controls once per absolute sample, including dry spans', () => {
    const { device } = fixture(); const calls: number[][] = [[], [], []]; const audio: Stereo = [new Float32Array(200), new Float32Array(200)];
    processDevice(audio, device, 48000, { startSample: 400, tickAt: frame => frame * 2, readers: Object.fromEntries(['size', 'decay', 'mix'].map((key, index) => [key, (frame: number, tick: number) => { expect(tick).toBe(frame * 2); calls[index].push(frame); return key === 'mix' ? 0 : undefined; }])) });
    for (const call of calls) expect(call).toEqual(Array.from({ length: 200 }, (_, i) => i + 400));
  });
  it('bounds rapid full-range controls and decays after they settle without clipping input', () => {
    const { device } = fixture(); const source = Float32Array.from({ length: 96000 }, (_, i) => i < 1000 ? (i % 2 ? 4 : -4) : 0); const input: Stereo = [source, source.map(value => -value)];
    const render = () => { const audio = copy(input); processDevice(audio, device, 48000, { tickAt: frame => frame, readers: { size: frame => frame < 48000 ? (frame % 3 ? 1 : 0) : 0.55, decay: frame => frame < 48000 ? (frame % 7 ? 20 : 0.1) : 0.1, mix: frame => frame % 5 ? 1 : 0 } }); return audio; };
    const audio = render(); expect(render()).toEqual(audio); expect(audio.every(channel => channel.every(value => Number.isFinite(value) && Math.abs(value) < 4096))).toBe(true);
    expect(energy(audio[0], 4800, 48000) + energy(audio[1], 4800, 48000)).toBeGreaterThan(1e-6); expect(energy(audio[0], 72000) + energy(audio[1], 72000)).toBeLessThan(1e-8);
    const silence: Stereo = [new Float32Array(1000), new Float32Array(1000)]; processDevice(silence, device, 48000, { tickAt: frame => frame, readers: { size: frame => frame % 2, decay: () => 20 } }); expect(silence.every(channel => channel.every(value => value === 0))).toBe(true);
  });
  it.each(['size', 'decay', 'mix'] as const)('rejects invalid %s ranges and nonautomatable descriptors', parameterId => {
    const { project, track, device } = fixture(); const descriptor = device.parameters[parameterId]; lane(project, device, parameterId, [[0, descriptor.value]]); const original = { ...descriptor };
    descriptor.min -= 0.0001; expect(() => renderAutomation(project, track)).toThrow('finite bounds'); Object.assign(descriptor, original); descriptor.max += 0.0001; expect(() => renderAutomation(project, track)).toThrow('finite bounds'); Object.assign(descriptor, original); descriptor.automatable = false; expect(() => renderAutomation(project, track)).toThrow('automatable');
  });
});

describe('Reverb automation project rendering', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-reverb-automation-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function source(project: AIMuseProject, trackId: string) {
    const input = Float32Array.from({ length: 96000 }, (_, i) => i % 24000 < 3000 ? 0.5 : 0.001); const audio: Stereo = [input, input.map(value => -value / 2)];
    const bytes = encodeFloat32Wav(audio, 48000); const path = join(root, `source-${sequence++}.wav`); await writeFile(path, bytes);
    const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Reverb source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked' as const, externalPath: path, sampleRate: 48000, channels: 2, durationSamples: 96000 }; project.assets[asset.id] = asset;
    const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', name: 'Reverb source', trackId, color: '#fff', startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, assetId: asset.id, sourceStartSample: 0, sourceDurationSamples: 96000, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] };
    const track = project.tracks[trackId]; track.kind = 'audio'; project.clips[clip.id] = clip; track.clipIds.push(clip.id);
  }
  async function render(project: AIMuseProject, options: Partial<ProjectRenderRequest> = {}) {
    const destination = join(root, `output-${sequence++}.wav`); await renderProjectToWav({ project, destination, endTick: 3840, ...options }); return decodeWav(await readFile(destination));
  }
  it('preserves repeat/crop history and exact static fallback when all three lanes are bypassed', async () => {
    const { project, track, device } = fixture(); await source(project, track.id);
    project.tempoEvents[project.tempoOrder[0]].curve = 'linear'; const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 90, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id); const baseline = await render(project);
    const lanes = [lane(project, device, 'size', [[0, 0.1], [3840, 1]]), lane(project, device, 'decay', [[0, 10], [3840, 0.3]]), lane(project, device, 'mix', [[0, 0, 'hold'], [960, 1]])];
    const full = await render(project); expect(full.data).not.toEqual(baseline.data); expect((await render(project)).data).toEqual(full.data); expect((await render(project, { startTick: 1440 })).data).toEqual(full.data.map(channel => channel.slice(ticksToSamples(project, 1440))));
    for (const lane of lanes) lane.bypassed = true; expect((await render(project)).data).toEqual(baseline.data); for (const lane of lanes) lane.bypassed = false; device.bypassed = true; const dry = await render(project); for (const lane of lanes) lane.bypassed = true; expect((await render(project)).data).toEqual(dry.data);
  });
  it('keeps source/bus/master histories independent and inserts before faders and normalization input', async () => {
    const { project, track, device } = fixture(); await source(project, track.id);
    const bus = createTrack('aux', 'Reverb return', '#fff'); project.tracks[bus.id] = bus; project.trackOrder.push(bus.id); track.routing.outputTrackId = bus.id; bus.gainDb = 3;
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!; master.gainDb = -6;
    const busDevice = makeBuiltinDevice(bus.id, 'reverb'); project.devices[busDevice.id] = busDevice; bus.deviceIds.push(busDevice.id);
    const masterDevice = makeBuiltinDevice(master.id, 'reverb'); project.devices[masterDevice.id] = masterDevice; master.deviceIds.push(masterDevice.id);
    lane(project, device, 'size', [[0, 0.01], [3840, 1]]); lane(project, busDevice, 'decay', [[0, 10], [3840, 0.1]]); lane(project, masterDevice, 'mix', [[0, 0], [3840, 1]]);
    const stem = await render(project, { trackIds: [track.id], stem: true }); const busStem = await render(project, { trackIds: [bus.id], stem: true }); const raw = await render(project, { skipMasterFader: true }); const full = await render(project);
    const expectedBus: Stereo = [stem.data[0].map(value => 0 + value), stem.data[1].map(value => 0 + value)]; processDevice(expectedBus, busDevice, 48000, renderAutomation(project, bus).devices.get(busDevice.id)); for (const channel of expectedBus) for (let i = 0; i < channel.length; i++) channel[i] *= 10 ** (3 / 20); expect(busStem.data).toEqual(expectedBus);
    const expectedMaster: Stereo = [busStem.data[0].map(value => 0 + value), busStem.data[1].map(value => 0 + value)]; processDevice(expectedMaster, masterDevice, 48000, renderAutomation(project, master).devices.get(masterDevice.id)); expect(raw.data).toEqual(expectedMaster); expect(full.data).toEqual(expectedMaster.map(channel => channel.map(value => value * 10 ** (-6 / 20))));
    const utility = makeBuiltinDevice(track.id, 'saturator'); utility.parameters.drive.value = 24; project.devices[utility.id] = utility; track.deviceIds.push(utility.id); const after = await render(project); track.deviceIds.reverse(); expect((await render(project)).data).not.toEqual(after.data);
  });
  it('rejects duplicate and unsupported controls without overwriting a retained destination', async () => {
    const { project, track, device } = fixture(); await source(project, track.id); lane(project, device, 'size', [[0, 0.5]]); const duplicate = lane(project, device, 'size', [[0, 0.2]]);
    const destination = join(root, 'retained.wav'); await writeFile(destination, 'retained'); await expect(renderProjectToWav({ project, destination })).rejects.toThrow('multiple populated lanes'); expect(await readFile(destination, 'utf8')).toBe('retained'); duplicate.target = { kind: 'device', deviceId: device.id, parameterId: 'knee' }; await expect(renderProjectToWav({ project, destination })).rejects.toThrow('supported only'); expect(await readFile(destination, 'utf8')).toBe('retained');
  });
});
