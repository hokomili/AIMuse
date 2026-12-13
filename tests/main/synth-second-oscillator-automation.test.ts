import { beforeAll, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, createTempoMap, entityBase, ticksToSamples, type AIMuseProject, type AutomationLane, type AutomationPoint, type Device, type MidiClip } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { renderProjectToWav, type ProjectRenderRequest } from '../../src/main/project-renderer';
import { renderAutomation } from '../../src/main/render-automation';
import { lowPass, processDevice, type Stereo } from '../../src/main/render-dsp';
import { createSynthEnvelope } from '../../src/main/render-envelope';
import { oscillatorSample } from '../../src/main/render-oscillator';
import { decodeWav } from '../../src/main/wav';
import { packProjectFolder, readProjectFolder, saveProjectFolder, unpackProjectPack } from '../../src/main/persistence';

const ids = ['oscillator2Waveform', 'oscillator2Mix', 'oscillator2Detune'] as const;
type Control = typeof ids[number] | 'waveform';
type ReferenceControl = (id: Control, tick: number) => number | undefined;
function fixture(rate: 44100 | 48000 | 96000 = 48000) {
  const project = createProject('song'); project.settings.sampleRate = rate; const track = project.tracks[project.trackOrder[0]];
  const device = makeBuiltinDevice(track.id, 'subtractive-synth'); project.devices[device.id] = device; track.deviceIds.push(device.id);
  for (const id of ids) device.parameters[id].automatable = true;
  device.parameters.attack.value = 0.015; device.parameters.decay.value = 0.08; device.parameters.sustain.value = 0.6; device.parameters.release.value = 0.1;
  const note = { ...entityBase('note'), startTick: 0, durationTicks: 1200, pitch: 69, velocity: 0.7, releaseVelocity: 0.5, channel: 0, probability: 1 };
  const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Automated oscillator phrase', trackId: track.id, startTick: 0, durationTicks: 2400, color: track.color, muted: false, gainDb: 0, loopEnabled: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
  project.clips[clip.id] = clip; track.clipIds.push(clip.id); return { project, track, device, clip, note };
}
function lane(project: AIMuseProject, device: Device, id: Control, values: Array<[number, number, AutomationPoint['curve']?, number?]>) {
  const descriptor = device.parameters[id]; const points = values.map(([tick, value, curve = 'hold', tension]) => ({ ...entityBase('point'), tick, value: descriptor.max === descriptor.min ? 0 : (value - descriptor.min) / (descriptor.max - descriptor.min), curve, tension }));
  const result: AutomationLane = { ...entityBase('lane'), trackId: device.trackId, target: { kind: 'device' as const, deviceId: device.id, parameterId: id }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false };
  project.automationLanes[result.id] = result; project.tracks[device.trackId].automationLaneIds.push(result.id); return result;
}
function close(actual: Float32Array[], expected: Float32Array[]) {
  expect(actual).toHaveLength(expected.length); for (let c = 0; c < actual.length; c++) { expect(actual[c].length).toBe(expected[c].length); let error = 0; for (let i = 0; i < actual[c].length; i++) error = Math.max(error, Math.abs(actual[c][i] - expected[c][i])); expect(error).toBeLessThan(5e-7); }
}

/** Independent native-control/turn integration. No renderAutomation readers or renderMidi are used. */
function reference(project: AIMuseProject, nativeAt: ReferenceControl, resetWhileDry = false): Stereo {
  const rate = project.settings.sampleRate, tempo = createTempoMap(project), result: Stereo = [new Float32Array(ticksToSamples(project, 2400)), new Float32Array(ticksToSamples(project, 2400))];
  const device = Object.values(project.devices).find(d => d.builtinKind === 'subtractive-synth')!;
  const sample = (turn: number, step: number, shape: number) => shape === 0 ? Math.sin(2 * Math.PI * turn) : oscillatorSample(2 * Math.PI * turn, step, shape as 1 | 2);
  for (const clip of Object.values(project.clips)) if (clip.kind === 'midi') {
    const period = clip.loopEnabled ? clip.loopLengthTicks! : clip.durationTicks;
    for (let offset = 0; offset < clip.durationTicks; offset += period) for (const note of Object.values(clip.notes)) {
      if (note.startTick >= period) continue;
      const origin = clip.startTick + offset, start = ticksToSamples(project, origin + note.startTick), boundary = ticksToSamples(project, Math.min(clip.startTick + clip.durationTicks, origin + period));
      const off = ticksToSamples(project, Math.min(origin + note.startTick + note.durationTicks, clip.startTick + clip.durationTicks, origin + period));
      const envelope = createSynthEnvelope(rate, { attack: device.parameters.attack.value, decay: device.parameters.decay.value, sustain: device.parameters.sustain.value, release: device.parameters.release.value }, off - start);
      const filter = lowPass(rate, device.parameters.cutoff.value, 0.5 + device.parameters.resonance.value * 9.5);
      const end = Math.min(result[0].length, boundary, off + Math.ceil(rate * device.parameters.release.value));
      let firstTurns = 0, secondTurns = 0;
      for (let frame = start; frame < end; frame++) {
        const tick = tempo.tickAtSeconds(frame / rate); let volume = 1, expression = 1, bend = 0;
        for (const id of clip.controlOrder) { const event = clip.controls[id]; if (event.channel === note.channel && ticksToSamples(project, origin + event.tick) <= frame) { if (event.controller === 7) volume = event.value; if (event.controller === 11) expression = event.value; } }
        for (const id of clip.pitchBendOrder) { const event = clip.pitchBends[id]; if (event.channel === note.channel && ticksToSamples(project, origin + event.tick) <= frame) bend = event.value; }
        const frequency = 440 * 2 ** ((note.pitch - 69 + bend * 2) / 12), tuning = nativeAt('oscillator2Detune', tick) ?? device.parameters.oscillator2Detune.value, mix = nativeAt('oscillator2Mix', tick) ?? device.parameters.oscillator2Mix.value;
        const firstStep = frequency / rate, secondStep = frequency * 2 ** (tuning / 12) / rate;
        const first = sample(firstTurns, firstStep, nativeAt('waveform', tick) ?? device.parameters.waveform.value);
        const voice = mix === 0 ? first : first * (1 - mix) + sample(secondTurns, secondStep, nativeAt('oscillator2Waveform', tick) ?? device.parameters.oscillator2Waveform.value) * mix;
        const value = filter(voice * envelope(frame - start)) * note.velocity * volume * expression * 0.12;
        result[0][frame] += value; result[1][frame] += value;
        firstTurns = (firstTurns + firstStep) % 1; secondTurns = resetWhileDry && mix === 0 ? 0 : (secondTurns + secondStep) % 1;
      }
    }
  }
  return result;
}

describe('second Muse Synth oscillator automation shared PCM', () => {
  let root: string; let sequence = 0;
  beforeAll(async () => { root = process.env.AIMUSE_SECOND_AUTOMATION_EVIDENCE_DIR ?? await mkdtemp(join(tmpdir(), 'aimuse-second-automation-')); await mkdir(root, { recursive: true }); });
  async function render(project: AIMuseProject, options: Partial<ProjectRenderRequest> = {}) { const destination = join(root, 'voice-' + sequence++ + '.wav'); await renderProjectToWav({ project, destination, endTick: 2400, ...options }); return decodeWav(await readFile(destination)).data; }
  it('renders independently referenced linear blend and tuning with unchanged descriptors', async () => {
    const { project, device } = fixture(); device.parameters.oscillator2Mix.value = 0.2; device.parameters.oscillator2Detune.value = -0.25;
    lane(project, device, 'oscillator2Mix', [[143, 0, 'linear'], [1200, 0.8]]); lane(project, device, 'oscillator2Detune', [[71, -0.25, 'linear'], [1000, 7.125]]);
    const native: ReferenceControl = (id, tick) => id === 'oscillator2Mix' ? tick < 143 ? undefined : tick >= 1200 ? 0.8 : 0.8 * (tick - 143) / 1057 : id === 'oscillator2Detune' ? tick < 71 ? undefined : tick >= 1000 ? 7.125 : -0.25 + 7.375 * (tick - 71) / 929 : undefined;
    const before = structuredClone(project); close(await render(project), reference(project, native)); expect(project).toEqual(before);
  });
  it.each([44100, 48000, 96000] as const)('matches all constant static shapes exactly at %i Hz', async rate => {
    const { project, device } = fixture(rate); device.parameters.oscillator2Mix.value = 0.35; device.parameters.oscillator2Detune.value = 12;
    for (const shape of [0, 1, 2]) { device.parameters.oscillator2Waveform.value = shape; for (const id of ids) lane(project, device, id, [[0, device.parameters[id].value]]); const automated = await render(project); project.automationLanes = {}; project.tracks[device.trackId].automationLaneIds = []; expect(await render(project)).toEqual(automated); }
  });
  it('retains continuous second phase through dry intervals, stepped tuning and release', async () => {
    const { project, device } = fixture(); lane(project, device, 'oscillator2Mix', [[0, 0], [143, 1], [480, 0], [719, 1]]); lane(project, device, 'oscillator2Detune', [[0, 0.125], [600, 12.125], [1200, -0.125]]);
    const native: ReferenceControl = (id, tick) => id === 'oscillator2Mix' ? tick < 143 || (tick >= 480 && tick < 719) ? 0 : 1 : id === 'oscillator2Detune' ? tick < 600 ? 0.125 : tick < 1200 ? 12.125 : -0.125 : undefined;
    const expected = reference(project, native); close(await render(project), expected); const reset = reference(project, native, true); let difference = 0; for (let i = 0; i < reset[0].length; i++) difference = Math.max(difference, Math.abs(reset[0][i] - expected[0][i])); expect(difference).toBeGreaterThan(0.01);
  });
  it('switches second shapes independently at rounded linear thresholds with no phase restart', async () => {
    const { project, device } = fixture(); device.parameters.oscillator2Mix.value = 0.45; device.parameters.oscillator2Detune.value = 0.125;
    lane(project, device, 'oscillator2Waveform', [[0, 0, 'linear'], [1200, 2]]); lane(project, device, 'waveform', [[0, 2], [719, 1]]);
    close(await render(project), reference(project, (id, tick) => id === 'oscillator2Waveform' ? Math.min(2, Math.floor(tick / 600 + 0.5)) : id === 'waveform' ? tick < 719 ? 2 : 1 : undefined));
  });
  it('maps bounded Bezier tuning, native narrowed values and equal-tick order before a first point', async () => {
    const { project, device } = fixture(); device.parameters.oscillator2Mix.value = 1; Object.assign(device.parameters.oscillator2Detune, { min: -0.25, max: 0.25, value: -0.125 });
    lane(project, device, 'oscillator2Detune', [[143, -0.25, 'bezier', 1], [1000, 0.25], [1000, 0.125]]);
    close(await render(project), reference(project, (id, tick) => id !== 'oscillator2Detune' || tick < 143 ? undefined : tick >= 1000 ? 0.125 : (() => { const x = (tick - 143) / 857; return -0.25 + 0.5 * (x + x * (1 - x)); })()));
  });
  it('reads absolute time through overlaps, out-of-order notes, clip cycles, bends, tempo ramps and crop preroll', async () => {
    const { project, device, track, clip, note } = fixture(); clip.startTick = 120; clip.loopEnabled = true; clip.loopLengthTicks = 720; clip.durationTicks = 2160; note.durationTicks = 400;
    const overlap = { ...note, ...entityBase('note'), startTick: 143, durationTicks: 480, pitch: 72, channel: 1 }; clip.notes = { [overlap.id]: overlap, [note.id]: note }; clip.noteOrder = [overlap.id, note.id];
    const second = { ...structuredClone(clip), ...entityBase('clip'), startTick: 240, durationTicks: 1440 }; project.clips[second.id] = second; track.clipIds.push(second.id);
    for (const current of [clip, second]) { const cc = { ...entityBase('cc'), tick: 240, controller: 11, value: 0.4, channel: 1 }; current.controls[cc.id] = cc; current.controlOrder.push(cc.id); const bend = { ...entityBase('bend'), tick: 300, value: 0.5, channel: 1 }; current.pitchBends[bend.id] = bend; current.pitchBendOrder.push(bend.id); }
    project.tempoEvents[project.tempoOrder[0]].curve = 'linear'; const tempo = { ...entityBase('tempo'), tick: 1200, bpm: 90, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    lane(project, device, 'oscillator2Mix', [[0, 0.2, 'linear'], [2400, 0.8]]); lane(project, device, 'oscillator2Detune', [[0, -0.125, 'linear'], [2400, 7.125]]);
    const native: ReferenceControl = (id, tick) => id === 'oscillator2Mix' ? 0.2 + 0.6 * tick / 2400 : id === 'oscillator2Detune' ? -0.125 + 7.25 * tick / 2400 : undefined;
    const actual = await render(project); close(actual, reference(project, native)); expect(await render(project, { startTick: 719 })).toEqual(actual.map(channel => channel.slice(ticksToSamples(project, 719))));
  });
  it('preserves exact zero-mix output even with silent high tuning and hidden/unarmed active lanes', async () => {
    const { project, device, note } = fixture(44100); note.pitch = 127; device.parameters.oscillator2Detune.value = 24; lane(project, device, 'oscillator2Mix', [[0, 0]]); lane(project, device, 'oscillator2Detune', [[0, 24]]);
    const actual = await render(project); project.automationLanes = {}; project.tracks[device.trackId].automationLaneIds = []; expect(await render(project)).toEqual(actual);
  });
  it('rejects an audible automated Nyquist crossing without changing input or replacing output', async () => {
    const { project, device, note } = fixture(44100); note.pitch = 124; lane(project, device, 'oscillator2Mix', [[0, 0], [719, 0.5]]); lane(project, device, 'oscillator2Detune', [[0, 24]]); const before = structuredClone(project); const destination = join(root, 'nyquist-retained.wav'); await writeFile(destination, 'retained');
    await expect(renderProjectToWav({ project, destination, endTick: 2400 })).rejects.toThrow(/oscillator 2 at or above Nyquist/); expect(await readFile(destination, 'utf8')).toBe('retained'); expect(project).toEqual(before);
  });
  it.each(ids)('retains output for opted-out or malformed %s and leaves bypassed lanes inaudible', async id => {
    const { project, device, track } = fixture(); const curve = lane(project, device, id, [[0, 0]]); const original = { ...device.parameters[id] }, destination = join(root, 'invalid-' + id + '.wav'); await writeFile(destination, 'retained');
    for (const changes of [{ automatable: false }, { min: original.min - 0.1 }, { max: original.max + 0.1 }, { id: 'foreign' }, { value: NaN }, ...(id === 'oscillator2Waveform' ? [{ value: 0.5 }] : [])]) { device.parameters[id] = { ...original, ...changes }; await expect(renderProjectToWav({ project, destination, endTick: 2400 })).rejects.toThrow(); expect(await readFile(destination, 'utf8')).toBe('retained'); }
    device.parameters[id] = original; const duplicate = lane(project, device, id, [[0, 0]]); expect(() => renderAutomation(project, track)).toThrow('multiple populated'); duplicate.bypassed = true; curve.bypassed = true; const staticAudio = await render(project); project.automationLanes = {}; expect(await render(project)).toEqual(staticAudio);
  });
  it('combines animated oscillators before nonlinear inserts, stems and master gain', async () => {
    const { project, device, track } = fixture(); lane(project, device, 'oscillator2Mix', [[0, 0.2, 'linear'], [1200, 0.8]]); lane(project, device, 'oscillator2Detune', [[0, 0.125]]);
    const expected = reference(project, (id, tick) => id === 'oscillator2Mix' ? tick >= 1200 ? 0.8 : 0.2 + 0.6 * tick / 1200 : id === 'oscillator2Detune' ? 0.125 : undefined); const effect = makeBuiltinDevice(track.id, 'saturator'); effect.parameters.drive.value = 18; project.devices[effect.id] = effect; track.deviceIds.push(effect.id); processDevice(expected, effect, 48000); track.gainDb = -3; Object.values(project.tracks).find(t => t.kind === 'master')!.gainDb = -6;
    close(await render(project, { stem: true, trackIds: [track.id] }), expected.map(channel => channel.map(v => v * 10 ** (-3 / 20)))); close(await render(project), expected.map(channel => channel.map(v => v * 10 ** (-9 / 20))));
  });
  it('round trips explicit opt-ins and musical curves through Save/Pack without mutating project state', async () => {
    const { project, device } = fixture(); lane(project, device, 'oscillator2Mix', [[0, 0.2, 'linear'], [1200, 0.8]]); lane(project, device, 'oscillator2Detune', [[0, -0.125], [719, 7.125]]); lane(project, device, 'oscillator2Waveform', [[0, 1], [1000, 2]]);
    const before = structuredClone(project), audio = await render(project), saved = await saveProjectFolder(project, join(root, 'Saved automation'), { appVersion: 'test' }); const loaded = await readProjectFolder(saved.projectPath); expect(await render(loaded.project)).toEqual(audio); expect(loaded.project.devices[device.id].parameters).toEqual(device.parameters);
    const pack = await packProjectFolder(saved.projectPath, join(root, 'automation.aimusepack')); const unpacked = await unpackProjectPack(pack, join(root, 'unpacked')); expect(await render((await readProjectFolder(unpacked)).project)).toEqual(audio); expect(project).toEqual(before);
  });
});
