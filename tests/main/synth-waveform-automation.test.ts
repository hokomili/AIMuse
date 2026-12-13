import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, entityBase, ticksToSamples, type AIMuseProject, type AutomationLane, type AutomationPoint, type Device, type MidiClip } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { deviceAutomationDescriptor } from '../../src/common/device-automation-parameters';
import { renderAutomation } from '../../src/main/render-automation';
import { lowPass, processDevice, type Stereo } from '../../src/main/render-dsp';
import { oscillatorSample } from '../../src/main/render-oscillator';
import { createSynthEnvelope } from '../../src/main/render-envelope';
import { createAutomatedSynthFilter } from '../../src/main/synth-filter';
import { createAutomatedSynthEnvelope } from '../../src/main/synth-envelope-automation';
import { renderProjectToWav, type ProjectRenderRequest } from '../../src/main/project-renderer';
import { decodeWav } from '../../src/main/wav';
import { readProjectFolder, saveProjectFolder } from '../../src/main/persistence';

function closePCM(actual: Float32Array[], expected: Float32Array[]) {
  expect(actual).toHaveLength(expected.length);
  for (let c = 0; c < actual.length; c++) { expect(actual[c].length).toBe(expected[c].length); let error = 0; for (let i = 0; i < actual[c].length; i++) error = Math.max(error, Math.abs(actual[c][i] - expected[c][i])); expect(error).toBeLessThan(5e-7); }
}
function lane(project: AIMuseProject, device: Device, values: Array<[number, number, AutomationPoint['curve']?, number?]>) {
  const descriptor = deviceAutomationDescriptor(device, 'waveform')!;
  const points = values.map(([tick, native, curve = 'hold', tension]) => ({ ...entityBase('point'), tick, value: descriptor.max === descriptor.min ? 0 : (native - descriptor.min) / (descriptor.max - descriptor.min), curve, tension }));
  const result: AutomationLane = { ...entityBase('lane'), trackId: device.trackId, target: { kind: 'device', deviceId: device.id, parameterId: 'waveform' }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false };
  project.automationLanes[result.id] = result; project.tracks[device.trackId].automationLaneIds.push(result.id); return result;
}

describe('Muse Synth waveform automation project rendering', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-synth-waveform-automation-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  function fixture(rate: 44100 | 48000 | 96000 = 48000) {
    const project = createProject('song'); project.settings.sampleRate = rate; const track = project.tracks[project.trackOrder[0]];
    const device = makeBuiltinDevice(track.id, 'subtractive-synth'); project.devices[device.id] = device; track.deviceIds.push(device.id);
    Object.assign(device.parameters.attack, { value: 0.015 }); device.parameters.decay.value = 0.08; device.parameters.sustain.value = 0.6; device.parameters.release.value = 0.2; device.parameters.cutoff.value = 1800; device.parameters.resonance.value = 0.4;
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 1000, pitch: 72, velocity: 0.5, releaseVelocity: 0.5, channel: 0, probability: 1 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Shape phrase', trackId: track.id, startTick: 0, durationTicks: 1920, color: track.color, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    project.clips[clip.id] = clip; track.clipIds.push(clip.id); return { project, track, device, clip, note };
  }
  async function render(project: AIMuseProject, options: Partial<ProjectRenderRequest> = {}) {
    const destination = join(root, `render-${sequence++}.wav`); await renderProjectToWav({ project, destination, endTick: 1920, ...options }); return decodeWav(await readFile(destination)).data;
  }
  it.each([44100, 48000, 96000] as const)('matches static PCM for all constant shapes and bypasses lanes exactly at %i Hz', async rate => {
    const { project, device } = fixture(rate);
    for (const waveform of [0, 1, 2]) {
      device.parameters.waveform.value = waveform; const baseline = await render(project); const curve = lane(project, device, [[0, waveform]]);
      expect(await render(project)).toEqual(baseline); curve.bypassed = true; expect(await render(project)).toEqual(baseline);
      delete project.automationLanes[curve.id]; project.tracks[device.trackId].automationLaneIds = [];
    }
  });
  it.each([44100, 48000, 96000] as const)('switches held and release shapes without restarting phase, controllers, envelope or filter at %i Hz', async rate => {
    const { project, device, clip, note } = fixture(rate);
    const bend = { ...entityBase('bend'), tick: 311, value: 0.25, channel: 0 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id);
    for (const [tick, controller, value] of [[430, 11, 0.4], [781, 7, 0.8]]) { const cc = { ...entityBase('cc'), tick, controller, value, channel: 0 }; clip.controls[cc.id] = cc; clip.controlOrder.push(cc.id); }
    const baseline = await render(project); lane(project, device, [[200, 1], [620, 2], [1100, 0]]); const audio = await render(project);
    const frames = (tick: number) => ticksToSamples(project, tick); const expected = new Float32Array(frames(1920)); const noteEnd = frames(note.durationTicks); const voiceEnd = Math.min(expected.length, noteEnd + Math.ceil(rate * 0.2));
    const envelope = createSynthEnvelope(rate, { attack: 0.015, decay: 0.08, sustain: 0.6, release: 0.2 }, noteEnd); const filter = lowPass(rate, 1800, 0.5 + 0.4 * 9.5); let phase = 0;
    for (let frame = 0; frame < voiceEnd; frame++) {
      const waveform = frame < frames(200) ? 0 : frame < frames(620) ? 1 : frame < frames(1100) ? 2 : 0;
      const step = 2 * Math.PI * 440 * 2 ** ((72 - 69 + (frame < frames(311) ? 0 : 0.5)) / 12) / rate;
      expected[frame] = filter(oscillatorSample(phase, step / (2 * Math.PI), waveform) * envelope(frame)) * 0.5 * 0.12 * (frame < frames(430) ? 1 : 0.4) * (frame < frames(781) ? 1 : 0.8);
      phase = (phase + step) % (2 * Math.PI);
    }
    closePCM(audio, [expected, expected]); expect(audio.map(channel => channel.slice(0, frames(200)))).toEqual(baseline.map(channel => channel.slice(0, frames(200))));
    expect(audio[0].slice(frames(1100), voiceEnd).some(value => Math.abs(value) > 0.001)).toBe(true); expect(audio[0].every(Number.isFinite)).toBe(true);
  });
  it('switches shapes while concurrent filter and sustain curves retain their voice histories', async () => {
    const { project, track, device } = fixture(); lane(project, device, [[200, 1], [620, 2], [1100, 0]]);
    for (const [parameterId, values] of [['cutoff', [[311, 440], [721, 6000]]], ['sustain', [[720, 0.25], [1100, 0.99]]]] as const) {
      const descriptor = device.parameters[parameterId]; const points = values.map(([tick, native]) => ({ ...entityBase('point'), tick, value: (native - descriptor.min) / (descriptor.max - descriptor.min), curve: 'hold' as const }));
      const curve: AutomationLane = { ...entityBase('lane'), trackId: track.id, target: { kind: 'device', deviceId: device.id, parameterId }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false }; project.automationLanes[curve.id] = curve; track.automationLaneIds.push(curve.id);
    }
    const frames = (tick: number) => ticksToSamples(project, tick); const values = { attack: 0.015, decay: 0.08, sustain: 0.6, release: 0.2 }; const envelope = createAutomatedSynthEnvelope(48000, frames(1000), values);
    const filter = createAutomatedSynthFilter(48000, 1800, 0.4, { tickAt: frame => frame, readers: { cutoff: frame => frame < frames(311) ? undefined : frame < frames(721) ? 440 : 6000 } });
    const expected = new Float32Array(frames(1920)); let phase = 0; const step = 2 * Math.PI * 440 * 2 ** ((72 - 69) / 12) / 48000;
    for (let frame = 0; frame < Math.min(expected.length, frames(1000) + 9600); frame++) {
      values.sustain = frame < frames(720) ? 0.6 : frame < frames(1100) ? 0.25 : 0.99; const level = envelope.at(frame, values); if (envelope.finished) break;
      const shape = frame < frames(200) ? 0 : frame < frames(620) ? 1 : frame < frames(1100) ? 2 : 0;
      expected[frame] = filter(oscillatorSample(phase, step / (2 * Math.PI), shape) * level, frame) * 0.5 * 0.12; phase = (phase + step) % (2 * Math.PI);
    }
    closePCM(await render(project), [expected, expected]);
  });
  it('maps linear and bezier curves to discrete shapes at absolute tempo ticks with equal-tick precedence', async () => {
    const { project, track, device } = fixture(); project.tempoEvents[project.tempoOrder[0]].curve = 'linear';
    const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 60, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    const curve = lane(project, device, [[0, 0, 'linear'], [1920, 2], [1920, 0.49, 'hold']]); let context = renderAutomation(project, track).devices.get(device.id)!;
    expect([479, 480, 1439, 1440].map(tick => context.readers.waveform!(ticksToSamples(project, tick), tick))).toEqual([0, 1, 1, 2]);
    const first = curve.points[curve.pointOrder[0]]; first.curve = 'bezier'; first.tension = 1; context = renderAutomation(project, track).devices.get(device.id)!;
    expect(context.readers.waveform!(ticksToSamples(project, 960), 960)).toBe(2); const boundary = ticksToSamples(project, 1920); expect(context.readers.waveform!(boundary, context.tickAt(boundary))).toBe(0);
    const full = await render(project); expect(await render(project, { startTick: 720 })).toEqual(full.map(channel => channel.slice(ticksToSamples(project, 720))));
  });
  it('keeps shape choices inside narrowed and fixed descriptor bounds', async () => {
    const { project, device } = fixture(); Object.assign(device.parameters.waveform, { min: 0.2, max: 1.9, value: 1, defaultValue: 1 }); const staticSaw = await render(project);
    lane(project, device, [[0, 0.2, 'linear'], [1920, 1.9]]); expect(await render(project)).toEqual(staticSaw);
    Object.assign(device.parameters.waveform, { min: 1, max: 1 }); expect(await render(project)).toEqual(staticSaw);
  });
  it('gives overlapped loop voices independent phase and retains absolute shape timing across reordered clips and crops', async () => {
    const { project, track, device, clip, note } = fixture(); clip.loopEnabled = true; clip.loopLengthTicks = 640; note.durationTicks = 240; note.pitch = 60;
    const otherNote = { ...note, ...entityBase('note'), pitch: 76, durationTicks: 450 }; const other: MidiClip = { ...structuredClone(clip), ...entityBase('clip'), startTick: 130, loopEnabled: false, notes: { [otherNote.id]: otherNote }, noteOrder: [otherNote.id] };
    project.clips[other.id] = other; track.clipIds.unshift(other.id); lane(project, device, [[0, 2], [417, 0], [801, 1], [1233, 2]]);
    const full = await render(project); expect(await render(project, { startTick: 721 })).toEqual(full.map(channel => channel.slice(ticksToSamples(project, 721))));
    const onlyLoop = structuredClone(project); delete onlyLoop.clips[other.id]; onlyLoop.tracks[track.id].clipIds = [clip.id]; const loopPCM = await render(onlyLoop);
    const onlyOther = structuredClone(project); delete onlyOther.clips[clip.id]; onlyOther.tracks[track.id].clipIds = [other.id]; const otherPCM = await render(onlyOther);
    closePCM(full, loopPCM.map((channel, c) => channel.map((value, i) => value + otherPCM[c][i])));
    track.clipIds.reverse(); closePCM(await render(project), full);
  });
  it('preserves shape automation through saved projects, nonlinear inserts, stems and master faders', async () => {
    const { project, track, device } = fixture(); lane(project, device, [[0, 0, 'linear'], [1600, 2]]); const dry = await render(project);
    const effect = makeBuiltinDevice(track.id, 'saturator'); effect.parameters.drive.value = 18; project.devices[effect.id] = effect; track.deviceIds.push(effect.id);
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!; master.gainDb = -6;
    const expected = dry.map(channel => channel.slice()) as Stereo; processDevice(expected, effect, 48000); expect(await render(project, { stem: true, trackIds: [track.id] })).toEqual(expected);
    const audio = await render(project); closePCM(audio, expected.map(channel => channel.map(value => value * 10 ** (-6 / 20))));
    const before = structuredClone(project); const saved = await saveProjectFolder(project, join(root, 'Shape automation'), { appVersion: 'test' }); const loaded = await readProjectFolder(saved.projectPath); expect(await render(loaded.project)).toEqual(audio); expect(project).toEqual(before);
  });
  it('reads missing legacy shape defaults without mutation and leaves opted-out or malformed output destinations intact', async () => {
    const { project, track, device } = fixture(); delete device.parameters.waveform; const baseline = await render(project); const before = structuredClone(project); lane(project, device, [[0, 0]]); expect(await render(project)).toEqual(baseline); expect(device).toEqual(before.devices[device.id]);
    device.parameters.waveform = { id: 'waveform', name: 'Waveform', min: 0, max: 2, value: 0, defaultValue: 0, automatable: true }; const original = { ...device.parameters.waveform }; const destination = join(root, 'retained.wav'); await writeFile(destination, 'retained');
    for (const changes of [{ automatable: false }, { min: -0.1 }, { max: 2.1 }, { value: 0.5 }, { id: 'other' }]) {
      device.parameters.waveform = { ...original, ...changes }; await expect(renderProjectToWav({ project, destination, endTick: 1920 })).rejects.toThrow(); expect(await readFile(destination, 'utf8')).toBe('retained');
    }
    device.parameters.waveform = original; const duplicate = lane(project, device, [[0, 1]]); expect(() => renderAutomation(project, track)).toThrow('multiple populated'); duplicate.bypassed = true;
    device.bypassed = true; const guide = await render(project); Object.values(project.automationLanes).forEach(curve => { curve.bypassed = true; }); expect(await render(project)).toEqual(guide);
  });
});
