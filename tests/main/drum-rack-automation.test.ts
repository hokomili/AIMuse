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
import { loadDrumRack } from '../../src/main/drum-rack-renderer';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { readProjectFolder, saveProjectFolder } from '../../src/main/persistence';

function lane(project: AIMuseProject, device: Device, values: Array<[number, number, AutomationPoint['curve']?, number?]>) {
  const descriptor = deviceAutomationDescriptor(device, 'gain')!; const points = values.map(([tick, native, curve = 'linear', tension]) => ({ ...entityBase('point'), tick, value: descriptor.max === descriptor.min ? 0 : (native - descriptor.min) / (descriptor.max - descriptor.min), curve, tension }));
  const result: AutomationLane = { ...entityBase('lane'), trackId: device.trackId, target: { kind: 'device', deviceId: device.id, parameterId: 'gain' }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false }; project.automationLanes[result.id] = result; project.tracks[device.trackId].automationLaneIds.push(result.id); return result;
}
const energy = (values: Float32Array) => values.reduce((sum, value) => sum + value * value, 0);
function closePCM(actual: Float32Array[], expected: Float32Array[]) { for (let c = 0; c < actual.length; c++) { expect(actual[c].length).toBe(expected[c].length); let error = 0; for (let i = 0; i < actual[c].length; i++) error = Math.max(error, Math.abs(actual[c][i] - expected[c][i])); expect(error).toBeLessThan(5e-7); } }

describe('Drum Rack gain automation rendering', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-drum-automation-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function fixture(rate: 44100 | 48000 | 96000 = 48000) {
    const project = createProject('song'); project.settings.sampleRate = rate; const track = project.tracks[project.trackOrder[0]]; const device = makeBuiltinDevice(track.id, 'drum-rack'); const sources = [];
    for (const [index, sampleRate] of [44100, 96000].entries()) {
      const tone = Float32Array.from({ length: sampleRate * 0.3 }, (_, i) => 0.1 * Math.sin(2 * Math.PI * (index ? 800 : 400) * i / sampleRate)); const zero = new Float32Array(tone.length); const bytes = encodeFloat32Wav(index ? [zero, tone] : [tone, zero], sampleRate); const path = join(root, `sample-${sequence++}.wav`); await writeFile(path, bytes);
      const asset = { ...entityBase('asset'), kind: 'audio' as const, name: `Pad ${index}`, mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'managed-cache' as const, externalPath: path, sampleRate, channels: 2, durationSamples: tone.length }; project.assets[asset.id] = asset; sources.push({ asset, path });
    }
    device.drumRack = { pads: sources.map(({ asset }, index) => ({ note: index ? 38 : 36, assetId: asset.id, gainDb: index ? -12 : 6 })) }; project.devices[device.id] = device; track.deviceIds.push(device.id);
    const notes = [36, 38].map((pitch, index) => ({ ...entityBase('note'), startTick: index * 120, durationTicks: 1, pitch, velocity: 1, releaseVelocity: 0.5, channel: 0, probability: 1 }));
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Drum phrase', trackId: track.id, startTick: 0, durationTicks: 3840, color: track.color, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: Object.fromEntries(notes.map(note => [note.id, note])), noteOrder: notes.map(note => note.id), controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] }; project.clips[clip.id] = clip; track.clipIds.push(clip.id); return { project, track, device, clip, notes, sources };
  }
  async function render(project: AIMuseProject, startTick = 0, endTick = 3840) { const destination = join(root, `render-${sequence++}.wav`); const result = await renderProjectToWav({ project, destination, startTick, endTick }); return { audio: decodeWav(await readFile(destination)).data, result }; }
  it.each([44100, 48000, 96000] as const)('preserves static and equivalent constant rack/pad gains at %i Hz', async rate => {
    const { project, device, clip } = await fixture(rate); clip.gainDb = -3.75;
    for (const gain of [-48, -6, 0, 12]) { device.parameters.gain.value = gain; const baseline = await render(project); const curve = lane(project, device, [[0, gain]]); expectSamePcm((await render(project)).audio, baseline.audio); curve.bypassed = true; expectSamePcm((await render(project)).audio, baseline.audio); delete project.automationLanes[curve.id]; project.tracks[device.trackId].automationLaneIds = []; }
  });
  it('retains pad balance, full one-shots and legacy static fallback through gain changes', async () => {
    const { project, device, notes } = await fixture(); device.parameters = {}; const baseline = await render(project); const before = structuredClone(device); lane(project, device, [[240, -12, 'hold'], [480, 6, 'hold']]); const { audio } = await render(project);
    closePCM(audio, baseline.audio.map(channel => channel.map((value, i) => value * 10 ** ((i < 6000 ? 0 : i < 12000 ? -12 : 6) / 20)))); expect(device).toEqual(before);
    expect(energy(audio[0].slice(100, 12000))).toBeGreaterThan(1); expect(energy(audio[1].slice(3200, 14000))).toBeGreaterThan(0.01); expect(audio[0].slice(14400).every(value => value === 0)).toBe(true); expect(audio[1].slice(17400).every(value => value === 0)).toBe(true);
    notes.forEach(note => { note.durationTicks = 1920; }); expect((await render(project)).audio).toEqual(audio);
  });
  it('rewinds absolute readers across pads, overlapping notes, clip order and loop restarts', async () => {
    const { project, track, device, clip, notes } = await fixture(); clip.loopEnabled = true; clip.loopLengthTicks = 960; clip.fadeIn.durationTicks = 120; clip.fadeOut.durationTicks = 120;
    const repeated = { ...notes[0], id: 'late-hit', startTick: 240, velocity: 0.5 }; clip.notes = { [repeated.id]: repeated, ...clip.notes }; clip.noteOrder.unshift(repeated.id);
    for (const controller of [7, 11]) { const cc = { ...entityBase('cc'), tick: 120, controller, value: 0.7, channel: 0 }; clip.controls[cc.id] = cc; clip.controlOrder.push(cc.id); }
    const bend = { ...entityBase('bend'), tick: 240, value: 0.5, channel: 0 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id);
    const later = structuredClone(clip); later.id = 'later-clip'; later.startTick = 480; later.durationTicks = 2880; later.gainDb = -6; project.clips[later.id] = later; track.clipIds.unshift(later.id);
    const baseline = await render(project); lane(project, device, [[240, -6, 'hold'], [1440, -24, 'hold'], [2880, 6]]); const { audio } = await render(project);
    closePCM(audio, baseline.audio.map(channel => channel.map((value, i) => value * 10 ** ((i < 6000 ? 0 : i < 36000 ? -6 : i < 72000 ? -24 : 6) / 20)))); expect((await render(project, 960)).audio).toEqual(audio.map(channel => channel.slice(24000)));
  });
  it('maps narrowed Bezier curves through tempo ramps and equal-tick precedence', async () => {
    const { project, device, clip } = await fixture(); clip.loopEnabled = true; clip.loopLengthTicks = 480; project.tempoEvents[project.tempoOrder[0]].curve = 'linear'; const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 60, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    const baseline = await render(project, 0, 1920); Object.assign(device.parameters.gain, { min: -12, max: 0 }); lane(project, device, [[0, 0, 'bezier', 1], [960, -12], [960, -6, 'hold']]); const { audio } = await render(project, 0, 1920); const boundary = ticksToSamples(project, 960);
    closePCM(audio, baseline.audio.map(channel => channel.map((value, frame) => { const x = 4 * (1 - Math.exp(-frame / 96000)); const gain = frame >= boundary ? -6 : -12 * (2 * x - x * x); return value * 10 ** (gain / 20); }))); expect((await render(project, 720, 1920)).audio).toEqual(audio.map(channel => channel.slice(ticksToSamples(project, 720))));
  });
  it('preserves fixed global gain before saturation and downstream master gain', async () => {
    const { project, device, track } = await fixture(); const effect = makeBuiltinDevice(track.id, 'saturator'); effect.parameters.drive.value = 24; project.devices[effect.id] = effect; track.deviceIds.push(effect.id); const master = Object.values(project.tracks).find(track => track.kind === 'master')!; master.gainDb = -6;
    Object.assign(device.parameters.gain, { min: -3.12345, max: -3.12345, value: -3.12345, defaultValue: -3.12345 }); const baseline = await render(project); lane(project, device, [[0, -3.12345]]); expect((await render(project)).audio).toEqual(baseline.audio);
    const destination = join(root, 'stem.wav'); await renderProjectToWav({ project, destination, stem: true, trackIds: [track.id], endTick: 3840 }); const stem = decodeWav(await readFile(destination)).data; closePCM(baseline.audio, stem.map(channel => channel.map(value => value * 10 ** (-6 / 20))));
  });
  it('retains pad settings, shared decoding and missing gain through Save/reload with automation', async () => {
    const { project, device, sources } = await fixture(); device.parameters = {}; device.drumRack!.pads[1].assetId = sources[0].asset.id; expect((await loadDrumRack(project, device)).sources.size).toBe(1); lane(project, device, [[0, -6], [960, -12]]); const before = await render(project);
    const saved = await saveProjectFolder(project, join(root, 'Drum automation'), { appVersion: 'test', resolveAssetSource: async asset => sources.find(source => source.asset.id === asset.id)!.path }); expect(saved.warnings).toEqual([]); const loaded = await readProjectFolder(saved.projectPath); expect(loaded.project.devices[device.id].parameters).toEqual({}); expect(loaded.project.devices[device.id].drumRack).toEqual(device.drumRack); expect((await render(loaded.project)).audio).toEqual(before.audio);
  });
  it('retains unmapped silence and rejects duplicate/envelope/choke lanes before overwriting output', async () => {
    const { project, device, track, notes } = await fixture(); const first = lane(project, device, [[0, -6]]); const duplicate = lane(project, device, [[0, -12]]); const destination = join(root, 'retained.wav'); await writeFile(destination, 'retained'); await expect(renderProjectToWav({ project, destination, endTick: 1920 })).rejects.toThrow('multiple populated'); expect(await readFile(destination, 'utf8')).toBe('retained'); duplicate.bypassed = true;
    for (const parameterId of ['attack', 'release', 'choke']) { first.target = { kind: 'device', deviceId: device.id, parameterId }; expect(() => renderAutomation(project, track)).toThrow('supported only'); }
    first.target = { kind: 'device', deviceId: device.id, parameterId: 'gain' }; device.parameters.gain.automatable = false; expect(() => renderAutomation(project, track)).toThrow('automatable descriptor'); device.parameters.gain.automatable = true; notes.forEach(note => { note.pitch = 99; }); const { audio, result } = await render(project); expect(audio.every(channel => channel.every(value => value === 0))).toBe(true); expect(result.warnings).toEqual(['Drum phrase: unmapped Drum Rack note 99 is silent.']);
  });
});
