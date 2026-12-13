import { beforeAll, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, entityBase, ticksToSamples, type AIMuseProject, type MidiClip } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { renderProjectToWav, type ProjectRenderRequest } from '../../src/main/project-renderer';
import { decodeWav } from '../../src/main/wav';
import { packProjectFolder, readProjectFolder, saveProjectFolder, unpackProjectPack } from '../../src/main/persistence';
import { lowPass, processDevice, type Stereo } from '../../src/main/render-dsp';
import { createSynthEnvelope } from '../../src/main/render-envelope';
import { dawProjectXml } from '../../src/main/dawproject-xml';

const ids = ['oscillator2Waveform', 'oscillator2Mix', 'oscillator2Detune'] as const;
const parameters = {
  oscillator2Waveform: { id: 'oscillator2Waveform', name: 'Oscillator 2 waveform', value: 0, defaultValue: 0, min: 0, max: 2, automatable: false },
  oscillator2Mix: { id: 'oscillator2Mix', name: 'Mix', value: 0, defaultValue: 0, min: 0, max: 1, automatable: false },
  oscillator2Detune: { id: 'oscillator2Detune', name: 'Tuning', value: 0, defaultValue: 0, min: -24, max: 24, automatable: false, unit: 'st' },
};
function fixture(rate: 44100 | 48000 | 96000 = 48000) {
  const project = createProject('song'); project.settings.sampleRate = rate; const track = project.tracks[project.trackOrder[0]]; const device = makeBuiltinDevice(track.id, 'subtractive-synth'); project.devices[device.id] = device; track.deviceIds.push(device.id);
  Object.assign(device.parameters, structuredClone(parameters)); device.parameters.attack.value = 0.015; device.parameters.decay.value = 0.08; device.parameters.sustain.value = 0.6; device.parameters.release.value = 0.1;
  const note = { ...entityBase('note'), startTick: 0, durationTicks: 960, pitch: 69, velocity: 0.7, releaseVelocity: 0.5, channel: 0, probability: 1 };
  const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Two oscillator phrase', trackId: track.id, startTick: 0, durationTicks: 1920, color: track.color, muted: false, gainDb: 0, loopEnabled: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] }; project.clips[clip.id] = clip; track.clipIds.push(clip.id); return { project, track, device, clip, note };
}
function isolated(project: AIMuseProject, second: boolean) {
  const result = structuredClone(project); const device = Object.values(result.devices).find(d => d.builtinKind === 'subtractive-synth')!;
  if (second) {
    device.parameters.waveform.value = device.parameters.oscillator2Waveform.value;
    const tuning = device.parameters.oscillator2Detune.value;
    for (const clip of Object.values(result.clips)) if (clip.kind === 'midi') for (const note of Object.values(clip.notes)) note.pitch += tuning;
  }
  for (const id of ids) delete device.parameters[id]; return result;
}
function close(actual: Float32Array[], expected: Float32Array[]) {
  expect(actual).toHaveLength(expected.length); for (let c = 0; c < actual.length; c++) { expect(actual[c].length).toBe(expected[c].length); let error = 0; for (let i = 0; i < actual[c].length; i++) error = Math.max(error, Math.abs(actual[c][i] - expected[c][i])); expect(error).toBeLessThan(3e-7); }
}
describe('static second Muse Synth oscillator shared rendering', () => {
  let root: string; let sequence = 0;
  beforeAll(async () => { root = process.env.AIMUSE_OSCILLATOR_EVIDENCE_DIR ?? await mkdtemp(join(tmpdir(), 'aimuse-second-oscillator-')); await mkdir(root, { recursive: true }); });
  async function render(project: AIMuseProject, options: Partial<ProjectRenderRequest> = {}) {
    const destination = join(root, 'voice-' + sequence++ + '.wav'); await renderProjectToWav({ project, destination, endTick: 1920, ...options }); return decodeWav(await readFile(destination)).data;
  }
  it('mixes an independently pitched second oscillator against separate legacy-voice renders', async () => {
    const { project, device } = fixture(); device.parameters.waveform.value = 1; device.parameters.oscillator2Waveform.value = 2; device.parameters.oscillator2Mix.value = 0.35; device.parameters.oscillator2Detune.value = 7;
    const before = structuredClone(project); const first = await render(isolated(project, false)); const second = await render(isolated(project, true)); const mixed = first.map((channel, c) => channel.map((v, i) => v * 0.65 + second[c][i] * 0.35));
    close(await render(project), mixed); expect(project).toEqual(before);
  });
  it.each([44100, 48000, 96000] as const)('preserves exact disabled output, shape endpoints and octave tuning at %i Hz', async rate => {
    const { project, device } = fixture(rate);
    for (const shape of [0, 1, 2]) { device.parameters.waveform.value = shape; device.parameters.oscillator2Waveform.value = (shape + 1) % 3; device.parameters.oscillator2Detune.value = 24; expect(await render(project)).toEqual(await render(isolated(project, false)));
      device.parameters.oscillator2Waveform.value = shape; device.parameters.oscillator2Detune.value = 12; device.parameters.oscillator2Mix.value = 1; close(await render(project), await render(isolated(project, true))); device.parameters.oscillator2Mix.value = 0; }
  });
  it('matches fractional sine tuning through an independent analytic voice reference', async () => {
    const { project, device } = fixture(); device.parameters.oscillator2Mix.value = 1; device.parameters.oscillator2Detune.value = 0.125;
    const frequency = 440 * 2 ** (1 / 96); const expected = new Float32Array(48000);
    const envelope = createSynthEnvelope(48000, { attack: 0.015, decay: 0.08, sustain: 0.6, release: 0.1 }, 24000);
    const filter = lowPass(48000, 8000, 0.5 + 0.15 * 9.5);
    for (let frame = 0; frame < 28800; frame++) expected[frame] = filter(Math.sin(2 * Math.PI * frequency * frame / 48000) * envelope(frame)) * 0.7 * 0.12;
    const audio = await render(project); close(audio, [expected, expected]); expect(audio[0].some(value => Math.abs(value) > 0.01)).toBe(true);
  });
  it('retains shared sustain, bends, controllers, fades, loop cutoff and tempo/crop timing across independent voices', async () => {
    const { project, track, device, clip, note } = fixture(); device.parameters.oscillator2Mix.value = 0.4; device.parameters.oscillator2Detune.value = -12; device.parameters.oscillator2Waveform.value = 1; note.durationTicks = 120; clip.loopEnabled = true; clip.loopLengthTicks = 640; clip.fadeIn.durationTicks = 90; clip.fadeOut.durationTicks = 110;
    for (const [tick, controller, value] of [[0, 64, 1], [420, 64, 0], [200, 7, 0.6], [300, 11, 0.8]]) { const event = { ...entityBase('cc'), tick, controller, value, channel: 0 }; clip.controls[event.id] = event; clip.controlOrder.push(event.id); }
    const bend = { ...entityBase('bend'), tick: 311, value: 0.25, channel: 0 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id);
    const other = structuredClone(clip); other.id = 'second-clip'; other.startTick = 180; other.gainDb = -9; other.loopEnabled = false; other.durationTicks = 1500; project.clips[other.id] = other; track.clipIds.unshift(other.id); project.tempoEvents[project.tempoOrder[0]].curve = 'linear'; const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 90, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    const first = await render(isolated(project, false)); const second = await render(isolated(project, true)); const expected = first.map((channel, c) => channel.map((v, i) => v * 0.6 + second[c][i] * 0.4)); const actual = await render(project); close(actual, expected);
    expect(await render(project, { startTick: 719 })).toEqual(actual.map(channel => channel.slice(ticksToSamples(project, 719)))); track.clipIds.reverse(); close(await render(project), actual);
  });
  it('retains the existing waveform automation on oscillator one while oscillator two stays static', async () => {
    const { project, track, device } = fixture(); device.parameters.oscillator2Mix.value = 0.5; device.parameters.oscillator2Detune.value = 12; device.parameters.oscillator2Waveform.value = 2;
    const points = [0, 1, 2].map((value, i) => ({ ...entityBase('point'), tick: i * 400, value: value / 2, curve: 'hold' as const })); const lane = { ...entityBase('lane'), trackId: track.id, target: { kind: 'device' as const, deviceId: device.id, parameterId: 'waveform' }, points: Object.fromEntries(points.map(p => [p.id, p])), pointOrder: points.map(p => p.id), armed: false, visible: true }; project.automationLanes[lane.id] = lane; track.automationLaneIds.push(lane.id);
    const first = await render(isolated(project, false)); const secondProject = isolated(project, true); secondProject.automationLanes = {}; secondProject.tracks[track.id].automationLaneIds = []; const second = await render(secondProject);
    close(await render(project), first.map((channel, c) => channel.map((v, i) => (v + second[c][i]) * 0.5)));
  });
  it('round-trips active settings through Save and Pack without mutating source descriptors or changing PCM', async () => {
    const { project, device } = fixture(); device.parameters.oscillator2Mix.value = 0.42; device.parameters.oscillator2Detune.value = -0.25; device.parameters.oscillator2Waveform.value = 1; const before = structuredClone(project); const audio = await render(project);
    const saved = await saveProjectFolder(project, join(root, 'Saved oscillator'), { appVersion: 'test' }); const loaded = await readProjectFolder(saved.projectPath); expect(loaded.project.devices[device.id].parameters).toEqual(device.parameters); expect(await render(loaded.project)).toEqual(audio);
    const packedPath = await packProjectFolder(saved.projectPath, join(root, 'oscillator.aimusepack')); const unpacked = await unpackProjectPack(packedPath, join(root, 'unpacked')); const packed = await readProjectFolder(unpacked); expect(packed.project.devices[device.id].parameters).toEqual(device.parameters); expect(await render(packed.project)).toEqual(audio); expect(project).toEqual(before);
  });
  it('rejects malformed static values and unsupported automation without replacing an existing output', async () => {
    const { project, track, device } = fixture(); const destination = join(root, 'retained.wav'); await writeFile(destination, 'retained');
    for (const [id, value] of [['oscillator2Mix', -0.1], ['oscillator2Mix', 1.1], ['oscillator2Detune', -24.1], ['oscillator2Detune', 24.1], ['oscillator2Waveform', 0.5], ['oscillator2Waveform', 3], ['oscillator2Mix', NaN]] as const) { const original = device.parameters[id].value; device.parameters[id].value = value; await expect(renderProjectToWav({ project, destination })).rejects.toThrow(); expect(await readFile(destination, 'utf8')).toBe('retained'); device.parameters[id].value = original; }
    const point = { ...entityBase('point'), tick: 0, value: 0.5, curve: 'hold' as const }; const lane = { ...entityBase('lane'), trackId: track.id, target: { kind: 'device' as const, deviceId: device.id, parameterId: 'oscillator2Mix' }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true }; project.automationLanes[lane.id] = lane; track.automationLaneIds.push(lane.id); await expect(renderProjectToWav({ project, destination })).rejects.toThrow(/device automation/); expect(await readFile(destination, 'utf8')).toBe('retained');
  });
  it('rejects an active Nyquist crossing after a bend while zero mix preserves legacy high-note output', async () => {
    const { project, device, clip, note } = fixture(44100); note.pitch = 124; device.parameters.oscillator2Detune.value = 12; device.parameters.oscillator2Mix.value = 0.4;
    const bend = { ...entityBase('bend'), tick: 240, value: 1, channel: 0 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id); const before = structuredClone(project); const destination = join(root, 'nyquist-retained.wav'); await writeFile(destination, 'retained');
    await expect(renderProjectToWav({ project, destination, endTick: 1920 })).rejects.toThrow(/oscillator 2 at or above Nyquist/); expect(await readFile(destination, 'utf8')).toBe('retained'); expect(project).toEqual(before);
    device.parameters.oscillator2Mix.value = 0; expect(await render(project)).toEqual(await render(isolated(project, false)));
  });
  it('combines oscillators before nonlinear inserts and preserves post-fader stems and downstream master gain', async () => {
    const { project, track, device } = fixture(); device.parameters.oscillator2Mix.value = 0.4; device.parameters.oscillator2Detune.value = 12; device.parameters.oscillator2Waveform.value = 2;
    const first = await render(isolated(project, false)); const second = await render(isolated(project, true)); const combined = first.map((channel, c) => channel.map((value, i) => value * 0.6 + second[c][i] * 0.4)) as Stereo;
    const effect = makeBuiltinDevice(track.id, 'saturator'); effect.parameters.drive.value = 18; project.devices[effect.id] = effect; track.deviceIds.push(effect.id); processDevice(combined, effect, 48000); track.gainDb = -3; const master = Object.values(project.tracks).find(t => t.kind === 'master')!; master.gainDb = -6;
    close(await render(project, { stem: true, trackIds: [track.id] }), combined.map(channel => channel.map(value => value * 10 ** (-3 / 20)))); close(await render(project), combined.map(channel => channel.map(value => value * 10 ** (-9 / 20))));
  });
  it('retains every static oscillator setting in the complete built-in device interchange omission', () => {
    const { project, device } = fixture(); device.parameters.oscillator2Mix.value = 0.25; device.parameters.oscillator2Detune.value = -0.125; device.parameters.oscillator2Waveform.value = 2;
    const report = dawProjectXml(project); const omission = report.omissions.find(item => item.kind === 'device' && item.sourceId === device.id)!; expect(omission.data).toEqual(device); expect(report.fallbacks.some(text => /Muse Synth/.test(text))).toBe(true); (omission.data as typeof device).parameters.oscillator2Mix.value = 1; expect(device.parameters.oscillator2Mix.value).toBe(0.25);
  });
});
