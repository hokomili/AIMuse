import { expectSamePcm } from '../fixtures/exact-audio';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, entityBase, ticksToSamples, type AIMuseProject, type AutomationLane, type AutomationPoint, type Device, type MidiClip } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { deviceAutomationDescriptor } from '../../src/common/device-automation-parameters';
import { renderAutomation } from '../../src/main/render-automation';
import { lowPass } from '../../src/main/render-dsp';
import { renderProjectToWav } from '../../src/main/project-renderer';
import { decodeWav } from '../../src/main/wav';
import { readProjectFolder, saveProjectFolder } from '../../src/main/persistence';

const ids = ['attack', 'decay', 'sustain', 'release'] as const;
function lane(project: AIMuseProject, device: Device, parameterId: typeof ids[number], values: Array<[number, number, AutomationPoint['curve']?, number?]>) {
  const descriptor = deviceAutomationDescriptor(device, parameterId)!; const points = values.map(([tick, native, curve = 'hold', tension]) => ({ ...entityBase('point'), tick, value: descriptor.max === descriptor.min ? 0 : (native - descriptor.min) / (descriptor.max - descriptor.min), curve, tension }));
  const result: AutomationLane = { ...entityBase('lane'), trackId: device.trackId, target: { kind: 'device', deviceId: device.id, parameterId }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false }; project.automationLanes[result.id] = result; project.tracks[device.trackId].automationLaneIds.push(result.id); return result;
}
function peak(values: Float32Array) { let result = 0; for (const value of values) result = Math.max(result, Math.abs(value)); return result; }
function closePCM(actual: Float32Array[], expected: Float32Array[]) { for (let c = 0; c < actual.length; c++) { expect(actual[c].length).toBe(expected[c].length); let error = 0; for (let i = 0; i < actual[c].length; i++) error = Math.max(error, Math.abs(actual[c][i] - expected[c][i])); expect(error).toBeLessThan(5e-7); } }
describe('Muse Synth ADSR automation renders', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-synth-adsr-')); }); afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  function fixture(rate: 44100 | 48000 | 96000 = 48000) {
    const project = createProject('song'); project.settings.sampleRate = rate; const track = project.tracks[project.trackOrder[0]]; const device = makeBuiltinDevice(track.id, 'subtractive-synth'); project.devices[device.id] = device; track.deviceIds.push(device.id);
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 960, pitch: 69, velocity: 1, releaseVelocity: 0.5, channel: 0, probability: 1 }; const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Envelope phrase', trackId: track.id, startTick: 0, durationTicks: 3840, color: track.color, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] }; project.clips[clip.id] = clip; track.clipIds.push(clip.id); return { project, track, device, clip, note };
  }
  async function render(project: AIMuseProject, startTick = 0, endTick = 3840) { const destination = join(root, `render-${sequence++}.wav`); await renderProjectToWav({ project, destination, startTick, endTick }); return decodeWav(await readFile(destination)).data; }
  it.each([44100, 48000, 96000] as const)('preserves static ADSR PCM for constant controls at %i Hz and exact lane bypass', async rate => {
    const { project, device } = fixture(rate);
    for (const waveform of [0, 1, 2]) for (const values of [[0, 0, 1, 0], [0.021, 0.031, 0.25, 0.123], [5, 10, 0, 10]]) {
      device.parameters.waveform.value = waveform; ids.forEach((id, i) => { device.parameters[id].value = values[i]; }); const baseline = await render(project); const lanes = ids.map((id, i) => lane(project, device, id, [[0, values[i]]])); closePCM(await render(project), baseline); lanes.forEach(lane => { lane.bypassed = true; }); expectSamePcm(await render(project), baseline); project.automationLanes = {}; project.tracks[device.trackId].automationLaneIds = [];
    }
  });
  it('matches an analytical moving ADSR before filtering and extends release without reviving its voice', async () => {
    const { project, device } = fixture(); for (const [i, id] of ids.entries()) device.parameters[id].value = [0.2, 0.1, 0.5, 0.1][i];
    lane(project, device, 'attack', [[192, 0.1]]); lane(project, device, 'decay', [[384, 0.2]]); lane(project, device, 'sustain', [[480, 1], [672, 0.25]]); lane(project, device, 'release', [[960, 0.2], [1152, 0.4], [1728, 10]]);
    const audio = await render(project); const expected = new Float32Array(96000); const filter = lowPass(48000, 8000, 0.5 + 0.15 * 9.5); const step = 2 * Math.PI * 440 / 48000; let phase = 0;
    for (let frame = 0; frame < 38400; frame++) { const t = frame / 48000; const sustain = t < 0.25 ? 0.5 : t < 0.35 ? 1 : 0.25; const decay = t < 0.2 ? (t - 0.15) / 0.1 : 0.5 + (t - 0.2) / 0.2; const level = t < 0.1 ? t / 0.2 : t < 0.15 ? 0.5 + (t - 0.1) / 0.1 : t < 0.3 ? 1 - (1 - sustain) * decay : t < 0.5 ? sustain : t < 0.6 ? 0.25 * (1 - (t - 0.5) / 0.2) : 0.25 * (0.5 - (t - 0.6) / 0.4); expected[frame] = filter(Math.sin(phase) * level) * 0.12; phase = (phase + step) % (2 * Math.PI); }
    closePCM(audio, [expected, expected]); expect(peak(audio[0].slice(30000, 38000))).toBeGreaterThan(0.001); expect(peak(audio[0].slice(38400))).toBe(0); expect(await render(project, 1152, 1920)).toEqual(audio.map(channel => channel.slice(28800, 48000)));
  });
  it('retains independent envelopes and absolute curves across out-of-order voices, clips, sustain and loops', async () => {
    const { project, track, device, clip, note } = fixture(); note.durationTicks = 120; clip.loopEnabled = true; clip.loopLengthTicks = 960; clip.fadeIn.durationTicks = 120; clip.fadeOut.durationTicks = 120;
    const second = { ...note, id: 'second', startTick: 240, pitch: 76, velocity: 0.3 }; clip.notes = { [second.id]: second, [note.id]: note }; clip.noteOrder = [second.id, note.id]; for (const [tick, controller, value] of [[0, 64, 1], [720, 64, 0], [120, 7, 0.7], [120, 11, 0.8]]) { const cc = { ...entityBase('cc'), tick, controller, value, channel: 0 }; clip.controls[cc.id] = cc; clip.controlOrder.push(cc.id); } const bend = { ...entityBase('bend'), tick: 360, value: 0.5, channel: 0 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id);
    const later = structuredClone(clip); later.id = 'later'; later.startTick = 480; later.durationTicks = 2400; later.gainDb = -12; project.clips[later.id] = later; track.clipIds.unshift(later.id);
    lane(project, device, 'attack', [[240, 0.2], [1920, 0.01]]); lane(project, device, 'decay', [[0, 0.1], [1920, 0]]); lane(project, device, 'sustain', [[0, 0.5, 'linear'], [2880, 1]]); lane(project, device, 'release', [[0, 0.5], [960, 1]]);
    const audio = await render(project); const sum = audio.map(channel => new Float32Array(channel.length)); for (const clipId of track.clipIds) for (const noteId of Object.keys((project.clips[clipId] as MidiClip).notes)) { const isolated = structuredClone(project); isolated.tracks[track.id].clipIds = [clipId]; const selected = isolated.clips[clipId] as MidiClip; selected.notes = { [noteId]: selected.notes[noteId] }; selected.noteOrder = [noteId]; const one = await render(isolated); for (let c = 0; c < 2; c++) for (let i = 0; i < sum[c].length; i++) sum[c][i] += one[c][i]; } closePCM(audio, sum); expect(await render(project, 720, 3360)).toEqual(audio.map(channel => channel.slice(18000, 84000))); expect(peak(audio[0].slice(22000, 24000))).toBeGreaterThan(0.001);
    track.clipIds = [clip.id]; clip.durationTicks = 1100; const short = await render(project); expect(peak(short[0].slice(27500))).toBe(0);
  });
  it('preserves narrowed/fixed descriptors, tempo/Bezier/equal-tick timing and missing defaults through save/reload', async () => {
    const { project, track, device } = fixture(); delete device.parameters.decay; delete device.parameters.sustain; const original = structuredClone(device); Object.assign(device.parameters.attack, { min: 0.01, max: 0.1, value: 0.02 }); Object.assign(device.parameters.release, { min: 0.312345, max: 0.312345, value: 0.312345, defaultValue: 0.312345 });
    project.tempoEvents[project.tempoOrder[0]].curve = 'linear'; const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 60, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    lane(project, device, 'attack', [[0, 0.01, 'bezier', 1], [1920, 0.1], [1920, 0.02]]); lane(project, device, 'decay', [[0, 0.1]]); lane(project, device, 'sustain', [[0, 0.3]]); lane(project, device, 'release', [[0, 0.312345]]); const context = renderAutomation(project, track).devices.get(device.id)!; const mid = ticksToSamples(project, 960); expect(context.readers.attack!(mid, context.tickAt(mid))).toBeCloseTo(0.0775, 5); expect(context.readers.release!(mid, context.tickAt(mid))).toBe(0.312345); const boundary = ticksToSamples(project, 1920); expect(context.readers.attack!(boundary, context.tickAt(boundary))).toBeCloseTo(0.02, 14);
    const audio = await render(project); expect(await render(project, 720)).toEqual(audio.map(channel => channel.slice(ticksToSamples(project, 720)))); const saved = await saveProjectFolder(project, join(root, 'Envelope automation'), { appVersion: 'test' }); const loaded = await readProjectFolder(saved.projectPath); expect(loaded.project.devices[device.id].parameters.decay).toBeUndefined(); expect(loaded.project.devices[device.id].parameters.sustain).toBeUndefined(); expect(await render(loaded.project)).toEqual(audio); expect(device.parameters.cutoff).toEqual(original.parameters.cutoff);
  });
  it('keeps the filter ringing through a zero-level release until its duration completes', async () => {
    const { project, device, note } = fixture(); device.parameters.cutoff.value = 440; device.parameters.resonance.value = 1; device.parameters.attack.value = 0; device.parameters.decay.value = 0; device.parameters.release.value = 0.1; note.durationTicks = 192;
    const baseline = await render(project); lane(project, device, 'sustain', [[192, 0]]); const audio = await render(project); expect(peak(audio[0].slice(4800, 6000))).toBeGreaterThan(0.01); expect(peak(audio[0].slice(9600))).toBe(0); expect(audio).not.toEqual(baseline);
  });
  it('rejects duplicate or nonautomatable envelopes while bypass and invalid-output preservation remain intact', async () => {
    const { project, device, track } = fixture(); const first = lane(project, device, 'sustain', [[0, 0.5]]); const duplicate = lane(project, device, 'sustain', [[0, 1]]); const destination = join(root, 'retained.wav'); await writeFile(destination, 'retained'); await expect(renderProjectToWav({ project, destination })).rejects.toThrow('multiple populated'); duplicate.bypassed = true; device.parameters.sustain.automatable = false; expect(() => renderAutomation(project, track)).toThrow('automatable descriptor'); first.bypassed = true; const baseline = await render(project); first.bypassed = false; device.bypassed = true; const guide = await render(project); first.bypassed = true; expect(await render(project)).toEqual(guide); expect(guide).not.toEqual(baseline); expect(await readFile(destination, 'utf8')).toBe('retained');
  });
});
