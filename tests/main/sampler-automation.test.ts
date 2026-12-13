import { expectSamePcm } from '../fixtures/exact-audio';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, entityBase, ticksToSamples, type AIMuseProject, type AutomationLane, type AutomationPoint, type Device, type MidiClip } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { deviceAutomationDescriptor } from '../../src/common/device-automation-parameters';
import { renderAutomation } from '../../src/main/render-automation';
import { renderProjectToWav } from '../../src/main/project-renderer';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { readProjectFolder, saveProjectFolder } from '../../src/main/persistence';

function lane(project: AIMuseProject, device: Device, parameterId: string, values: Array<[number, number, AutomationPoint['curve']?, number?]>) {
  const descriptor = deviceAutomationDescriptor(device, parameterId)!;
  const points = values.map(([tick, native, curve = 'linear', tension]) => ({ ...entityBase('point'), tick, value: descriptor.max === descriptor.min ? 0 : (native - descriptor.min) / (descriptor.max - descriptor.min), curve, tension }));
  const result: AutomationLane = { ...entityBase('lane'), trackId: device.trackId, target: { kind: 'device', deviceId: device.id, parameterId }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false };
  project.automationLanes[result.id] = result; project.tracks[device.trackId].automationLaneIds.push(result.id); return result;
}
const energy = (values: Float32Array) => values.reduce((sum, value) => sum + value * value, 0);
function closePCM(actual: Float32Array[], expected: Float32Array[]) { for (let c = 0; c < actual.length; c++) { expect(actual[c].length).toBe(expected[c].length); let error = 0; for (let i = 0; i < actual[c].length; i++) error = Math.max(error, Math.abs(actual[c][i] - expected[c][i])); expect(error).toBeLessThan(3e-7); } }

describe('Sampler control automation rendering', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-sampler-automation-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function fixture(rate: 44100 | 48000 | 96000 = 48000, tone = false) {
    const project = createProject('song'); project.settings.sampleRate = rate; const track = project.tracks[project.trackOrder[0]]; const device = makeBuiltinDevice(track.id, 'sampler'); device.parameters.attack.value = 0;
    const source = Float32Array.from({ length: 512 }, (_, i) => tone ? 0.5 * Math.sin(2 * Math.PI * i / 32) : 0.5); const bytes = encodeFloat32Wav([source, source.map(value => -value / 2)], 48000); const path = join(root, `source-${sequence++}.wav`); await writeFile(path, bytes);
    const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Sample.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'managed-cache' as const, externalPath: path, sampleRate: 48000, channels: 2, durationSamples: 512 }; project.assets[asset.id] = asset;
    device.sampler = { assetId: asset.id, rootNote: 60, loopEnabled: true }; project.devices[device.id] = device; track.deviceIds.push(device.id);
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 960, pitch: 60, velocity: 1, releaseVelocity: 0.5, channel: 0, probability: 1 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Sample phrase', trackId: track.id, startTick: 0, durationTicks: 3840, color: track.color, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] }; project.clips[clip.id] = clip; track.clipIds.push(clip.id);
    return { project, device, track, clip, note, asset, path };
  }
  async function render(project: AIMuseProject, startTick = 0, endTick = 3840) { const destination = join(root, `render-${sequence++}.wav`); await renderProjectToWav({ project, destination, startTick, endTick }); return decodeWav(await readFile(destination)).data; }
  it.each([44100, 48000, 96000] as const)('keeps exact PCM for equivalent constant controls at %i Hz', async rate => {
    for (const values of [{ gain: 0, attack: 0, release: 0 }, { gain: -6, attack: 0.021, release: 0.031 }, { gain: 12, attack: 5, release: 10 }]) {
      const { project, device } = await fixture(rate, true); for (const [key, value] of Object.entries(values)) device.parameters[key].value = value; const baseline = await render(project);
      for (const [key, value] of Object.entries(values)) lane(project, device, key, [[0, value]]); expectSamePcm(await render(project), baseline);
      for (const automation of Object.values(project.automationLanes)) automation.bypassed = true; expectSamePcm(await render(project), baseline);
    }
  });
  it('changes attack/release speed continuously and extends release past the former static end', async () => {
    const { project, device } = await fixture(); device.parameters.attack.value = 1; device.parameters.release.value = 0.2; lane(project, device, 'attack', [[240, 0.5, 'hold']]); lane(project, device, 'release', [[1152, 1, 'hold']]); const audio = await render(project);
    for (const [seconds, level] of [[0, 0], [0.125, 0.0625], [0.375, 0.3125], [0.5, 0.4375], [0.6, 0.21875], [0.7, 0.175], [1.1, 0]]) { const frame = Math.round(seconds * 48000); expect(audio[0][frame]).toBeCloseTo(level, 7); expect(audio[1][frame]).toBeCloseTo(-level / 2, 7); }
    expect(energy(audio[0].slice(36000, 48000))).toBeGreaterThan(1); expect(audio[0].slice(52800).every(value => value === 0)).toBe(true); expect(await render(project, 1152)).toEqual(audio.map(channel => channel.slice(28800)));
  });
  it('does not resurrect completed envelopes and retains source/clip tail bounds', async () => {
    const { project, device, note, clip } = await fixture(); note.durationTicks = 240; device.parameters.release.value = 0.1; lane(project, device, 'release', [[0, 0.1, 'hold'], [960, 10]]); const ended = await render(project); expect(energy(ended[0].slice(6000, 10000))).toBeGreaterThan(1); expect(ended[0].slice(10800).every(value => value === 0)).toBe(true);
    device.sampler!.loopEnabled = false; expect((await render(project))[0].slice(512).every(value => value === 0)).toBe(true);
    device.sampler!.loopEnabled = true; clip.durationTicks = 300; expect((await render(project))[0].slice(7500).every(value => value === 0)).toBe(true);
  });
  it('keeps sample position, controllers, bend and overlapping note/clip order with absolute loop gain', async () => {
    const { project, device, track, note, clip } = await fixture(48000, true); clip.loopEnabled = true; clip.loopLengthTicks = 960; note.durationTicks = 480; clip.fadeIn.durationTicks = 120; device.sampler!.reverse = true;
    const overlapping = { ...note, id: 'later-note', startTick: 240, pitch: 67, velocity: 0.5 }; clip.notes = { [overlapping.id]: overlapping, [note.id]: note }; clip.noteOrder.unshift(overlapping.id);
    for (const [controller, value] of [[7, 0.8], [11, 0.7], [64, 1]]) { const cc = { ...entityBase('cc'), tick: 0, controller, value, channel: 0 }; clip.controls[cc.id] = cc; clip.controlOrder.push(cc.id); }
    const bend = { ...entityBase('bend'), tick: 240, value: 0.5, channel: 0 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id);
    const later = structuredClone(clip); later.id = 'later-clip'; later.startTick = 480; later.durationTicks = 2880; later.gainDb = -6; project.clips[later.id] = later; track.clipIds.unshift(later.id);
    const baseline = await render(project); lane(project, device, 'gain', [[240, -6, 'hold'], [1440, -24, 'hold'], [2880, 6]]); const actual = await render(project);
    closePCM(actual, baseline.map(channel => channel.map((value, frame) => value * 10 ** ((frame < 6000 ? 0 : frame < 36000 ? -6 : frame < 72000 ? -24 : 6) / 20)))); expect(energy(actual[0].slice(72000))).toBeGreaterThan(1); expect(await render(project, 960)).toEqual(actual.map(channel => channel.slice(24000)));
  });
  it('uses fractional musical ticks through tempo ramps and maps narrowed Bezier gain', async () => {
    const { project, device, note } = await fixture(); note.durationTicks = 3840; project.tempoEvents[project.tempoOrder[0]].curve = 'linear'; const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 60, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    const baseline = await render(project, 0, 1920); Object.assign(device.parameters.gain, { min: -12, max: 0 }); lane(project, device, 'gain', [[0, 0, 'bezier', 1], [1920, -12]]); const actual = await render(project, 0, 1920);
    closePCM(actual, baseline.map(channel => channel.map((value, frame) => { const x = 2 * (1 - Math.exp(-frame / 96000)); return value * 10 ** ((-12 * (2 * x - x * x)) / 20); })));
    const crop = await render(project, 960, 1920); expect(crop).toEqual(actual.map(channel => channel.slice(ticksToSamples(project, 960))));
  });
  it('starts release at pedal-up and saves/restores legacy controls and lanes without descriptor backfill', async () => {
    const { project, device, clip, note, path } = await fixture(); device.parameters = {}; note.durationTicks = 240;
    for (const [tick, value] of [[0, 1], [960, 0]]) { const cc = { ...entityBase('cc'), tick, controller: 64, value, channel: 0 }; clip.controls[cc.id] = cc; clip.controlOrder.push(cc.id); }
    lane(project, device, 'attack', [[0, 0.01]]); lane(project, device, 'release', [[0, 0.5]]); lane(project, device, 'gain', [[0, -6]]); const audio = await render(project); const peak = 0.5 * 10 ** (-6 / 20);
    expect(audio[0][12000]).toBeCloseTo(peak, 7); expect(audio[0][24000]).toBeCloseTo(peak, 7); expect(audio[0][36000]).toBeCloseTo(peak / 2, 7); expect(audio[0].slice(48000).every(value => value === 0)).toBe(true);
    const saved = await saveProjectFolder(project, join(root, 'Legacy'), { appVersion: 'test', resolveAssetSource: async () => path }); expect(saved.warnings).toEqual([]); const restored = await readProjectFolder(saved.projectPath); expect(restored.project.devices[device.id].parameters).toEqual({}); expect(await render(restored.project)).toEqual(audio);
  });
  it('rejects duplicate and invalid control descriptors without replacing output', async () => {
    const { project, device, track } = await fixture(); const first = lane(project, device, 'attack', [[0, 0.1]]); const duplicate = lane(project, device, 'attack', [[0, 0.2]]); const destination = join(root, 'retained.wav'); await writeFile(destination, 'retained');
    await expect(renderProjectToWav({ project, destination, endTick: 1920 })).rejects.toThrow('multiple populated'); expect(await readFile(destination, 'utf8')).toBe('retained'); duplicate.bypassed = true;
    device.parameters.attack.min = -1; expect(() => renderAutomation(project, track)).toThrow('finite bounds'); device.parameters.attack.min = 0; first.target = { kind: 'device', deviceId: device.id, parameterId: 'rootNote' }; expect(() => renderAutomation(project, track)).toThrow('supported only');
  });
  it('keeps fixed envelopes and places automated gain before saturation and master gain', async () => {
    const { project, device, track } = await fixture(48000, true); const effect = makeBuiltinDevice(track.id, 'saturator'); effect.parameters.drive.value = 24; project.devices[effect.id] = effect; track.deviceIds.push(effect.id); const master = Object.values(project.tracks).find(track => track.kind === 'master')!; master.gainDb = -6;
    Object.assign(device.parameters.attack, { min: 0.12345, max: 0.12345, value: 0.12345, defaultValue: 0.12345 }); Object.assign(device.parameters.release, { min: 0.456789, max: 0.456789, value: 0.456789, defaultValue: 0.456789 }); device.parameters.gain.value = -12; const staticAudio = await render(project);
    lane(project, device, 'attack', [[0, 0.12345]]); lane(project, device, 'release', [[0, 0.456789]]); lane(project, device, 'gain', [[0, -12]]); device.parameters.gain.value = 0; expect(await render(project)).toEqual(staticAudio);
    const destination = join(root, 'stem.wav'); await renderProjectToWav({ project, destination, trackIds: [track.id], stem: true, endTick: 3840 }); const stem = decodeWav(await readFile(destination)).data; closePCM(staticAudio, stem.map(channel => channel.map(value => value * 10 ** (-6 / 20))));
  });
});
