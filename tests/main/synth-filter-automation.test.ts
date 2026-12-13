import { expectSamePcm } from '../fixtures/exact-audio';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, entityBase, ticksToSamples, type AIMuseProject, type AutomationLane, type AutomationPoint, type Device, type MidiClip } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { deviceAutomationDescriptor } from '../../src/common/device-automation-parameters';
import { renderAutomation } from '../../src/main/render-automation';
import { createAutomatedSynthFilter } from '../../src/main/synth-filter';
import { lowPass, processDevice, type Stereo } from '../../src/main/render-dsp';
import { renderProjectToWav, type ProjectRenderRequest } from '../../src/main/project-renderer';
import { decodeWav } from '../../src/main/wav';
import { readProjectFolder, saveProjectFolder } from '../../src/main/persistence';

function peak(values: Float64Array | Float32Array) { let maximum = 0; for (const value of values) maximum = Math.max(maximum, Math.abs(value)); return maximum; }
function rms(values: Float64Array | Float32Array) { let sum = 0; for (const value of values) sum += value * value; return Math.sqrt(sum / values.length); }
function closePCM(actual: Float32Array[], expected: Float32Array[]) { for (let c = 0; c < actual.length; c++) { expect(actual[c].length).toBe(expected[c].length); let error = 0; for (let i = 0; i < actual[c].length; i++) error = Math.max(error, Math.abs(actual[c][i] - expected[c][i])); expect(error).toBeLessThan(5e-7); } }
function lane(project: AIMuseProject, device: Device, parameterId: 'cutoff' | 'resonance', values: Array<[number, number, AutomationPoint['curve']?, number?]>) {
  const descriptor = deviceAutomationDescriptor(device, parameterId)!; const points = values.map(([tick, native, curve = 'linear', tension]) => ({ ...entityBase('point'), tick, value: descriptor.max === descriptor.min ? 0 : (native - descriptor.min) / (descriptor.max - descriptor.min), curve, tension }));
  const result: AutomationLane = { ...entityBase('lane'), trackId: device.trackId, target: { kind: 'device', deviceId: device.id, parameterId }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false }; project.automationLanes[result.id] = result; project.tracks[device.trackId].automationLaneIds.push(result.id); return result;
}

describe('time-varying Muse Synth low-pass', () => {
  it.each([8000, 44100, 48000, 96000, 192000])('matches static impulse and driven response at %i Hz including Nyquist clamping', rate => {
    for (const cutoff of [20, 440, 8000, 20000]) for (const resonance of [0, 0.15, 1]) for (const impulse of [true, false]) {
      const fixed = lowPass(rate, cutoff, 0.5 + resonance * 9.5); const automated = createAutomatedSynthFilter(rate, 8000, 0.15, { tickAt: frame => frame, readers: { cutoff: () => cutoff, resonance: () => resonance } });
      let maximum = 0;
      for (let frame = 0; frame < 16000; frame++) { const input = impulse ? Number(frame === 0) : 0.1 * (Math.sin(2 * Math.PI * 440 * frame / rate) + Math.sin(2 * Math.PI * 3000 * frame / rate)); maximum = Math.max(maximum, Math.abs(automated(input, frame) - fixed(input))); }
      expect(maximum).toBeLessThan(1e-8);
    }
  });
  it.each([44100, 48000, 96000])('stays finite and decays under rapid cutoff and resonance extremes at %i Hz', rate => {
    for (const period of [1, 7, 31, 127]) {
      const filter = createAutomatedSynthFilter(rate, 8000, 0.15, { tickAt: frame => frame, readers: { cutoff: frame => Math.floor(frame / period) % 2 ? 20 : 20000, resonance: frame => Math.floor(frame / (period + 1)) % 2 ? 0 : 1 } });
      const values = Float64Array.from({ length: rate * 2 }, (_, frame) => filter(frame < rate / 4 ? Math.sin(frame * 0.153) : 0, frame));
      expect(values.every(Number.isFinite)).toBe(true); expect(peak(values)).toBeLessThan(32); expect(peak(values.subarray(rate * 2 - 100))).toBeLessThan(1e-9);
    }
  });
  it('retains a ringing voice across control jumps instead of clearing history or clipping resonance', () => {
    const filter = createAutomatedSynthFilter(48000, 440, 1, { tickAt: frame => frame, readers: { cutoff: frame => frame < 1000 ? 440 : 880, resonance: frame => frame < 1100 ? 1 : 0.5 } });
    const values = Float64Array.from({ length: 4000 }, (_, frame) => filter(frame < 1000 ? Math.sin(2 * Math.PI * 440 * frame / 48000) : 0, frame));
    expect(peak(values.subarray(500, 1000))).toBeGreaterThan(8); expect(peak(values.subarray(1000, 1100))).toBeGreaterThan(1); expect(peak(values.subarray(1100, 1200))).toBeGreaterThan(0.1); expect(peak(values.subarray(3000))).toBeLessThan(1e-6);
  });
});

describe('Muse Synth filter automation project rendering', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-synth-filter-automation-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  function fixture(rate: 44100 | 48000 | 96000 = 48000) {
    const project = createProject('song'); project.settings.sampleRate = rate; const track = project.tracks[project.trackOrder[0]]; const device = makeBuiltinDevice(track.id, 'subtractive-synth'); project.devices[device.id] = device; track.deviceIds.push(device.id);
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 2400, pitch: 69, velocity: 0.5, releaseVelocity: 0.5, channel: 0, probability: 1 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Synth phrase', trackId: track.id, startTick: 0, durationTicks: 3840, color: track.color, gainDb: -3, muted: false, fadeIn: { durationTicks: 120, curve: 'linear' }, fadeOut: { durationTicks: 120, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] }; project.clips[clip.id] = clip; track.clipIds.push(clip.id); return { project, track, device, clip, note };
  }
  async function render(project: AIMuseProject, options: Partial<ProjectRenderRequest> = {}) { const destination = join(root, `render-${sequence++}.wav`); await renderProjectToWav({ project, destination, endTick: 3840, ...options }); return decodeWav(await readFile(destination)).data; }
  it.each([44100, 48000, 96000] as const)('matches constant controls for every waveform at %i Hz and bypasses lanes exactly', async rate => {
    const { project, device } = fixture(rate);
    for (const waveform of [0, 1, 2]) for (const [cutoff, resonance] of [[20, 0], [440, 1], [20000, 0.15]]) {
      device.parameters.waveform.value = waveform; device.parameters.cutoff.value = cutoff; device.parameters.resonance.value = resonance;
      const baseline = await render(project); const curves = [lane(project, device, 'cutoff', [[0, cutoff]]), lane(project, device, 'resonance', [[0, resonance]])]; closePCM(await render(project), baseline);
      curves.forEach(curve => { curve.bypassed = true; }); expectSamePcm(await render(project), baseline); curves.forEach(curve => { delete project.automationLanes[curve.id]; }); project.tracks[device.trackId].automationLaneIds = [];
    }
  });
  it('keeps static pre-point controls, follows both controls on held notes and continues through pedal release', async () => {
    const { project, device, clip, note } = fixture(); note.durationTicks = 960;
    for (const [tick, value] of [[0, 1], [2880, 0]]) { const cc = { ...entityBase('cc'), tick, controller: 64, value, channel: 0 }; clip.controls[cc.id] = cc; clip.controlOrder.push(cc.id); }
    const baseline = await render(project); const cutoff = lane(project, device, 'cutoff', [[960, 20, 'hold'], [1920, 440, 'hold']]); const resonance = lane(project, device, 'resonance', [[1920, 1, 'hold']]); const audio = await render(project);
    closePCM(audio.map(channel => channel.slice(0, 24000)), baseline.map(channel => channel.slice(0, 24000))); expect(rms(audio[0].slice(30000, 47000))).toBeLessThan(rms(baseline[0].slice(30000, 47000)) * 0.01); expect(rms(audio[0].slice(60000, 70000))).toBeGreaterThan(rms(baseline[0].slice(60000, 70000)) * 8); expect(peak(audio[0].slice(73000, 80000))).toBeGreaterThan(0.01); expect(peak(audio[0].slice(91200))).toBe(0);
    cutoff.bypassed = resonance.bypassed = true; expect(await render(project)).toEqual(baseline); device.bypassed = true; const guide = await render(project); cutoff.bypassed = resonance.bypassed = false; expect(await render(project)).toEqual(guide);
  });
  it('gives overlapping voices independent filter histories with absolute lanes across out-of-order clips and loops', async () => {
    const { project, track, device, clip, note } = fixture(); device.parameters.waveform.value = 1; clip.loopEnabled = true; clip.loopLengthTicks = 960; note.durationTicks = 360;
    const second = { ...note, id: 'late-note', pitch: 76, startTick: 240, velocity: 0.3 }; clip.notes = { [second.id]: second, [note.id]: note }; clip.noteOrder = [second.id, note.id];
    for (const controller of [7, 11]) { const cc = { ...entityBase('cc'), tick: 120, controller, value: 0.7, channel: 0 }; clip.controls[cc.id] = cc; clip.controlOrder.push(cc.id); }
    const bend = { ...entityBase('bend'), tick: 360, value: 0.5, channel: 0 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id);
    const later = structuredClone(clip); later.id = 'later-clip'; later.startTick = 480; later.durationTicks = 2400; later.gainDb = -12; project.clips[later.id] = later; track.clipIds.unshift(later.id);
    lane(project, device, 'cutoff', [[240, 440, 'hold'], [1440, 20, 'linear'], [2880, 12000]]); lane(project, device, 'resonance', [[0, 1], [960, 0], [1920, 0.5]]); const audio = await render(project);
    const sum = audio.map(channel => new Float32Array(channel.length));
    for (const clipId of track.clipIds) for (const noteId of Object.keys((project.clips[clipId] as MidiClip).notes)) {
      const isolated = structuredClone(project); isolated.tracks[track.id].clipIds = [clipId]; const selected = isolated.clips[clipId] as MidiClip; selected.notes = { [noteId]: selected.notes[noteId] }; selected.noteOrder = [noteId]; const one = await render(isolated); for (let c = 0; c < 2; c++) for (let i = 0; i < sum[c].length; i++) sum[c][i] += one[c][i];
    }
    closePCM(audio, sum); expect(await render(project, { startTick: 720, endTick: 3360 })).toEqual(audio.map(channel => channel.slice(18000, 84000))); expect(await render(project)).toEqual(audio);
  });
  it('maps narrowed Bezier/hold curves through tempo ramps with equal-tick precedence and fixed resonance', async () => {
    const { project, track, device } = fixture(); Object.assign(device.parameters.cutoff, { min: 100, max: 1000, value: 800 }); Object.assign(device.parameters.resonance, { min: 0.312345, max: 0.312345, value: 0.312345, defaultValue: 0.312345 });
    project.tempoEvents[project.tempoOrder[0]].curve = 'linear'; const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 60, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    lane(project, device, 'cutoff', [[0, 100, 'bezier', 1], [1920, 1000], [1920, 200, 'hold']]); lane(project, device, 'resonance', [[0, 0.312345], [1920, 0.312345]]);
    const context = renderAutomation(project, track).devices.get(device.id)!; const mid = ticksToSamples(project, 960); expect(context.readers.cutoff!(mid, context.tickAt(mid))).toBeCloseTo(775, 1); expect(context.readers.resonance!(mid, context.tickAt(mid))).toBe(0.312345); const boundary = ticksToSamples(project, 1920); expect(context.readers.cutoff!(boundary, context.tickAt(boundary))).toBe(200); expect(context.readers.cutoff!(0, 0)).toBe(100);
    const full = await render(project); expect(await render(project, { startTick: 720 })).toEqual(full.map(channel => channel.slice(ticksToSamples(project, 720)))); expect(full[0].every(Number.isFinite)).toBe(true);
  });
  it('filters before nonlinear inserts and faders, with matching stems and saved project renders', async () => {
    const { project, track, device } = fixture(); lane(project, device, 'cutoff', [[0, 500], [1920, 4000]]); lane(project, device, 'resonance', [[0, 0.8], [1920, 0.1]]); const dry = await render(project);
    const effect = makeBuiltinDevice(track.id, 'saturator'); effect.parameters.drive.value = 24; project.devices[effect.id] = effect; track.deviceIds.push(effect.id); const master = Object.values(project.tracks).find(track => track.kind === 'master')!; master.gainDb = -6;
    const expected = dry.map(channel => channel.slice()) as Stereo; processDevice(expected, effect, 48000); const stem = await render(project, { stem: true, trackIds: [track.id] }); expect(stem).toEqual(expected); const audio = await render(project); closePCM(audio, expected.map(channel => channel.map(value => value * 10 ** (-6 / 20))));
    const before = structuredClone(project); const saved = await saveProjectFolder(project, join(root, 'Synth automation'), { appVersion: 'test' }); expect(saved.warnings).toEqual([]); const loaded = await readProjectFolder(saved.projectPath); expect(await render(loaded.project)).toEqual(audio); expect(project).toEqual(before);
  });
  it('rejects duplicate, unsupported and malformed descriptor lanes without replacing output', async () => {
    const { project, track, device } = fixture(); const first = lane(project, device, 'cutoff', [[0, 440]]); const duplicate = lane(project, device, 'cutoff', [[0, 880]]); const destination = join(root, 'retained.wav'); await writeFile(destination, 'retained'); await expect(renderProjectToWav({ project, destination })).rejects.toThrow('multiple populated'); expect(await readFile(destination, 'utf8')).toBe('retained'); duplicate.bypassed = true;
    for (const parameterId of ['gain', 'width']) { first.target = { kind: 'device', deviceId: device.id, parameterId }; expect(() => renderAutomation(project, track)).toThrow('supported only'); }
    first.target = { kind: 'device', deviceId: device.id, parameterId: 'cutoff' }; const original = { ...device.parameters.cutoff };
    for (const changes of [{ automatable: false }, { min: 0 }, { max: 20001 }, { value: NaN }, { id: 'other' }]) { device.parameters.cutoff = { ...original, ...changes }; expect(() => renderAutomation(project, track)).toThrow('automatable descriptor'); }
    delete device.parameters.cutoff; expect(() => renderAutomation(project, track)).toThrow('automatable descriptor'); first.bypassed = true; await render(project); expect(await readFile(destination, 'utf8')).toBe('retained');
  });
});
