import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createProject, createTrack, entityBase, type AIMuseProject, type AudioClip, type BuiltinDeviceKind, type Device, type MidiClip } from '@aimuse/core';
import { renderProjectToWav, type ProjectRenderRequest } from '../../src/main/project-renderer';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';

function fixture(): { project: AIMuseProject; clip: MidiClip } {
  const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
  const note = { ...entityBase('note'), startTick: 0, durationTicks: 960, pitch: 69, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
  const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Tone', trackId: track.id, startTick: 0, durationTicks: 1920, color: track.color, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
  project.clips[clip.id] = clip; track.clipIds.push(clip.id); return { project, clip };
}
function addDevice(project: AIMuseProject, kind: BuiltinDeviceKind, values: Record<string, number> = {}): Device {
  const track = project.tracks[project.trackOrder[0]];
  const device: Device = { ...entityBase('device'), name: kind, trackId: track.id, format: 'builtin', builtinKind: kind, bypassed: false, degraded: false, latencySamples: 0, parameters: Object.fromEntries(Object.entries(values).map(([id, value]) => [id, { id, name: id, value, defaultValue: value, min: -100, max: 20000, automatable: true }])) };
  project.devices[device.id] = device; track.deviceIds.push(device.id); return device;
}
function rms(samples: Float32Array): number { return Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length); }
function crossings(samples: Float32Array): number { let count = 0; for (let i = 1; i < samples.length; i += 1) if (samples[i - 1] <= 0 && samples[i] > 0) count += 1; return count; }

describe('authored audio render behavior', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-render-contract-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function render(project: AIMuseProject, options: Partial<ProjectRenderRequest> = {}) { const destination = join(root, `${sequence++}.wav`); const result = await renderProjectToWav({ project, destination, endTick: 1920, ...options }); return { ...result, pcm: decodeWav(await readFile(destination)) }; }
  async function wavFixture(sampleRate: number, frequency: number) {
    const { project, clip: midi } = fixture(); const track = project.tracks[project.trackOrder[0]]; const path = join(root, `${sampleRate}-${frequency}.wav`);
    const source = Float32Array.from({ length: sampleRate }, (_, index) => 0.4 * Math.sin(2 * Math.PI * frequency * index / sampleRate));
    const bytes = encodeFloat32Wav([source], sampleRate); await writeFile(path, bytes);
    const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked' as const, externalPath: path, sampleRate, channels: 1, durationSamples: source.length };
    project.assets[asset.id] = asset;
    const clip: AudioClip = { ...entityBase('clip'), name: midi.name, kind: 'audio', trackId: track.id, color: track.color, startTick: 0, durationTicks: 1920, muted: false, gainDb: 0, fadeIn: midi.fadeIn, fadeOut: midi.fadeOut, loopEnabled: false, assetId: asset.id, sourceStartSample: 0, sourceDurationSamples: source.length, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] };
    project.clips = { [clip.id]: clip }; track.clipIds = [clip.id]; return { project, clip, path };
  }
  it('honors synth attack/filter and inserts; bypass restores the guide voice', async () => {
    const { project } = fixture(); const plain = await render(project);
    const synth = addDevice(project, 'subtractive-synth', { attack: 0.4, cutoff: 100, resonance: 0 });
    const filtered = await render(project); expect(rms(filtered.pcm.data[0])).toBeLessThan(rms(plain.pcm.data[0]) * 0.1);
    synth.parameters.cutoff.value = 8000; const open = await render(project); expect(rms(open.pcm.data[0].slice(0, 4800))).toBeLessThan(rms(plain.pcm.data[0].slice(0, 4800)) * 0.4);
    synth.bypassed = true; const bypassed = await render(project); expect(bypassed.pcm.data).toEqual(plain.pcm.data);
    addDevice(project, 'utility', { gain: -18 }); const quiet = await render(project); expect(rms(quiet.pcm.data[0]) / rms(plain.pcm.data[0])).toBeCloseTo(10 ** (-18 / 20), 5);
  });
  it('preserves the legacy Muse Synth sine PCM with authored bends and envelopes', async () => {
    const { project, clip } = fixture(); addDevice(project, 'subtractive-synth', { cutoff: 7200, resonance: 0.2, attack: 0.02, release: 0.25 });
    const bend = { ...entityBase('bend'), tick: 480, value: 0.375, channel: 0 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id);
    const result = await render(project);
    expect(createHash('sha256').update(await readFile(result.destination)).digest('hex')).toBe('c7c54fe3e52c8166e07d159cd8cb31f0dc1c17fb2ddab0dbe2d5859e24098845');
  });
  it.each(['guide', 'synth'] as const)('sustains the %s like a held note without altering bend, expression or range history', async kind => {
    const { project, clip } = fixture(); const note = Object.values(clip.notes)[0]; note.durationTicks = 240;
    if (kind === 'synth') addDevice(project, 'subtractive-synth', { attack: 0.02, decay: 0.1, sustain: 0.6, release: 0.1 });
    const down = { ...entityBase('cc'), tick: 0, controller: 64, value: 1, channel: 0 };
    const up = { ...entityBase('cc'), tick: 1200, controller: 64, value: 0, channel: 0 };
    const expression = { ...entityBase('cc'), tick: 480, controller: 11, value: 0.4, channel: 0 };
    const bend = { ...entityBase('bend'), tick: 720, value: 0.7, channel: 0 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id);
    clip.controls = { [down.id]: down, [up.id]: up, [expression.id]: expression }; clip.controlOrder = [down.id, up.id, expression.id];
    const sustained = await render(project); const cropped = await render(project, { startTick: 480 });
    expect(cropped.pcm.data[0].every((value, i) => value === sustained.pcm.data[0][i + 12000])).toBe(true);
    clip.controls = { [expression.id]: expression }; clip.controlOrder = [expression.id]; note.durationTicks = 1200;
    const held = await render(project); expect(sustained.pcm.data[0].every((value, i) => value === held.pcm.data[0][i])).toBe(true);
    expect(rms(sustained.pcm.data[0].subarray(20000, 24000))).toBeGreaterThan(0.01);
    expect(sustained.pcm.data[0].subarray(34800).every(value => value === 0)).toBe(true);
  });
  it('applies compressor and delayed wet signal using their authored controls', async () => {
    const { project } = fixture(); const original = await render(project);
    const compressor = addDevice(project, 'compressor', { threshold: -40, ratio: 20, attack: 0.0001 });
    expect(rms((await render(project)).pcm.data[0])).toBeLessThan(rms(original.pcm.data[0]) * 0.3); compressor.bypassed = true;
    addDevice(project, 'delay', { time: 0.2, mix: 1, feedback: 0 }); const delayed = await render(project);
    expect(rms(delayed.pcm.data[0].slice(0, 9600))).toBe(0); expect(rms(delayed.pcm.data[0].slice(9600))).toBeGreaterThan(0.01);
  });
  it.each([1, 2])('renders waveform %i through envelopes, bends, filter, loops and cropped preroll', async waveform => {
    const { project, clip } = fixture(); const synth = addDevice(project, 'subtractive-synth', { waveform, cutoff: 12000, resonance: 0.1, attack: 0.01, release: 0.1 });
    clip.loopEnabled = true; clip.loopLengthTicks = 960;
    const bend = { ...entityBase('bend'), tick: 480, value: 1, channel: 0 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id);
    const full = await render(project); const cropped = await render(project, { startTick: 960 });
    expect(full.pcm.data[0].every(Number.isFinite)).toBe(true); expect(rms(full.pcm.data[0])).toBeGreaterThan(0.025);
    expect(cropped.pcm.data[0].every((value, i) => value === full.pcm.data[0][i + 24000])).toBe(true);
    expect(full.pcm.data[0].subarray(0, 24000).every((value, i) => value === full.pcm.data[0][i + 24000])).toBe(true);
    synth.parameters.cutoff.value = 80; expect(rms((await render(project)).pcm.data[0])).toBeLessThan(rms(full.pcm.data[0]) * 0.1);
    synth.parameters.waveform.value = 0.5; await expect(render(project)).rejects.toThrow(/parameter waveform=0.5/);
    synth.parameters.waveform.value = 3; await expect(render(project)).rejects.toThrow(/parameter waveform=3/);
    synth.bypassed = true; const bypassed = await render(project); delete project.devices[synth.id]; project.tracks[synth.trackId].deviceIds = [];
    expect((await render(project)).pcm.data[0].every((value, i) => value === bypassed.pcm.data[0][i])).toBe(true);
  });
  it.each([0, 1, 2])('renders synth %i decay/sustain and preserves cropped, looped and bypassed behavior', async waveform => {
    const { project, clip } = fixture();
    const synth = addDevice(project, 'subtractive-synth', { waveform, attack: 0.01, release: 0.1, decay: 0, sustain: 1 });
    const original = await render(project); synth.parameters.decay.value = 0.1; synth.parameters.sustain.value = 0.25;
    const shaped = await render(project); const rate = project.settings.sampleRate;
    const heldRms = (samples: Float32Array) => rms(samples.subarray(rate * 0.2, rate * 0.4));
    expect(heldRms(shaped.pcm.data[0]) / heldRms(original.pcm.data[0])).toBeCloseTo(0.25, 6);
    expect(shaped.pcm.data[0].subarray(rate * 0.7).every(value => Math.abs(value) < 1e-20)).toBe(true);
    const cropped = await render(project, { startTick: 480 });
    expect(cropped.pcm.data[0].every((value, i) => value === shaped.pcm.data[0][i + rate * 0.25])).toBe(true);
    synth.parameters.sustain.value = 0; const plucked = await render(project);
    expect(heldRms(plucked.pcm.data[0])).toBeLessThan(1e-20);
    clip.loopEnabled = true; clip.loopLengthTicks = 960; Object.values(clip.notes)[0].durationTicks = 480;
    const looped = await render(project);
    expect(looped.pcm.data[0].subarray(0, rate / 2).every((value, i) => value === looped.pcm.data[0][i + rate / 2])).toBe(true);
    synth.bypassed = true; const bypassed = await render(project); delete project.devices[synth.id]; project.tracks[synth.trackId].deviceIds = [];
    expect((await render(project)).pcm.data[0].every((value, i) => value === bypassed.pcm.data[0][i])).toBe(true);
  });
  it('rejects invalid synth decay/sustain before replacing a destination', async () => {
    const { project } = fixture(); const synth = addDevice(project, 'subtractive-synth', { decay: 0, sustain: 1 });
    const destination = join(root, 'invalid-envelope.wav'); await writeFile(destination, 'preserved');
    for (const [id, value] of [['decay', -0.1], ['decay', 10.1], ['sustain', -0.1], ['sustain', 1.1]] as const) {
      const previous = synth.parameters[id].value; synth.parameters[id].value = value;
      await expect(renderProjectToWav({ project, destination })).rejects.toThrow(`parameter ${id}=${value}`);
      expect(await readFile(destination, 'utf8')).toBe('preserved'); synth.parameters[id].value = previous;
    }
  });
  it('renders EQ with unity defaults, measured mid-band gain and exact range preroll', async () => {
    const { project } = await wavFixture(48000, 1000); const plain = await render(project);
    const device = addDevice(project, 'eq'); expect((await render(project)).pcm.data).toEqual(plain.pcm.data);
    device.parameters.midGain = { id: 'midGain', name: 'Mid', value: -12, defaultValue: 0, min: -18, max: 18, automatable: true };
    const filtered = await render(project); expect(20 * Math.log10(rms(filtered.pcm.data[0].subarray(24000)) / rms(plain.pcm.data[0].subarray(24000)))).toBeCloseTo(-12, 3);
    expect((await render(project, { startTick: 960 })).pcm.data[0]).toEqual(filtered.pcm.data[0].subarray(24000));
    device.bypassed = true; expect((await render(project)).pcm.data).toEqual(plain.pcm.data);
    device.bypassed = false; device.parameters.midGain.value = 19;
    const destination = join(root, 'invalid-eq.wav');
    await expect(renderProjectToWav({ project, destination })).rejects.toThrow(/parameter midGain=19/); await expect(access(destination)).rejects.toThrow();
  });
  it('renders gate thresholds with exact range history, bypass and valid output preservation', async () => {
    const { project } = await wavFixture(48000, 523); const plain = await render(project);
    const device = addDevice(project, 'gate', { threshold: 0, release: 0.1 });
    expect((await render(project)).pcm.data.every(channel => channel.every(value => value === 0))).toBe(true);
    device.parameters.threshold.value = -20; const opened = await render(project);
    expect(rms(opened.pcm.data[0].subarray(24000)) / rms(plain.pcm.data[0].subarray(24000))).toBeCloseTo(1, 6);
    const cropped = await render(project, { startTick: 960 });
    expect(cropped.pcm.data[0].every((value, i) => value === opened.pcm.data[0][i + 24000])).toBe(true);
    device.bypassed = true; const bypass = await render(project);
    expect(bypass.pcm.data.every((channel, c) => channel.every((value, i) => value === plain.pcm.data[c][i]))).toBe(true);
    device.bypassed = false; const destination = join(root, 'invalid-gate.wav'); await writeFile(destination, 'preserved');
    for (const [id, value] of [['threshold', -81], ['threshold', 1], ['release', 0], ['release', 2.1]] as const) {
      const previous = device.parameters[id].value; device.parameters[id].value = value;
      await expect(renderProjectToWav({ project, destination })).rejects.toThrow(`parameter ${id}=${value}`);
      expect(await readFile(destination, 'utf8')).toBe('preserved'); device.parameters[id].value = previous;
    }
  });
  it('preserves delay headroom through shared rendering and unnormalized stems', async () => {
    const { project } = await wavFixture(48000, 1000); const track = project.tracks[project.trackOrder[0]];
    addDevice(project, 'utility', { gain: 24 }); const plain = await render(project);
    const device = addDevice(project, 'delay', { time: 0.01, feedback: 0, mix: 1 });
    const delayed = await render(project, { stem: true, trackIds: [track.id] });
    expect(delayed.pcm.data[0].subarray(480).every((value, i) => value === plain.pcm.data[0][i])).toBe(true);
    expect(Math.max(...delayed.pcm.data[0])).toBeGreaterThan(6);
    device.parameters.feedback.value = 0.5; const feedback = await render(project);
    const partial = await render(project, { startTick: 960 });
    expect(partial.pcm.data[0].every((value, i) => value === feedback.pcm.data[0][i + 24000])).toBe(true);
    device.parameters.feedback.value = 1; const destination = join(root, 'invalid-delay.wav'); await writeFile(destination, 'preserved');
    await expect(renderProjectToWav({ project, destination })).rejects.toThrow('parameter feedback=1');
    expect(await readFile(destination, 'utf8')).toBe('preserved');
  });
  it('rejects feedback overflow without replacing an existing destination', async () => {
    const { project, clip, path } = await wavFixture(48000, 1000);
    const bytes = encodeFloat32Wav([new Float32Array(48000).fill(2 ** 127)], 48000, false);
    await writeFile(path, bytes); const asset = project.assets[clip.assetId];
    asset.byteLength = bytes.length; asset.sha256 = createHash('sha256').update(bytes).digest('hex');
    addDevice(project, 'delay', { time: 0.001, feedback: 0.98, mix: 1 });
    const destination = join(root, 'overflow.wav'); await writeFile(destination, 'preserved');
    await expect(renderProjectToWav({ project, destination })).rejects.toThrow('non-finite samples');
    expect(await readFile(destination, 'utf8')).toBe('preserved');
  });
  it('renders chorus with deterministic range preroll, tails and exact dry/bypass behavior', async () => {
    const { project } = await wavFixture(48000, 523); const plain = await render(project, { endTick: 3840 });
    const device = addDevice(project, 'chorus', { rate: 0.8, depth: 0.35, mix: 0.3 });
    const result = await render(project, { endTick: 3840 });
    expect(result.pcm.data[0].some((value, i) => value !== plain.pcm.data[0][i])).toBe(true);
    expect(result.pcm.data[0].some((value, i) => value !== result.pcm.data[1][i])).toBe(true);
    const cropped = await render(project, { startTick: 960, endTick: 3840 });
    expect(cropped.pcm.data[0].every((value, i) => value === result.pcm.data[0][i + 24000])).toBe(true);
    expect(rms(result.pcm.data[0].subarray(48000, 48400))).toBeGreaterThan(0.001);
    expect(result.pcm.data.every(channel => channel.subarray(48961).every(value => value === 0))).toBe(true);
    device.parameters.mix.value = 0; const dry = await render(project, { endTick: 3840 });
    expect(dry.pcm.data.every((channel, c) => channel.every((value, i) => value === plain.pcm.data[c][i]))).toBe(true);
    device.parameters.mix.value = 0.3; device.bypassed = true; const bypass = await render(project, { endTick: 3840 });
    expect(bypass.pcm.data.every((channel, c) => channel.every((value, i) => value === plain.pcm.data[c][i]))).toBe(true);
    device.bypassed = false; const destination = join(root, 'invalid-chorus.wav'); await writeFile(destination, 'preserved');
    for (const [id, value] of [['rate', 0], ['rate', 11], ['depth', -0.1], ['depth', 1.1], ['mix', -0.1], ['mix', 1.1]] as const) {
      const previous = device.parameters[id].value; device.parameters[id].value = value;
      await expect(renderProjectToWav({ project, destination })).rejects.toThrow(`parameter ${id}=${value}`);
      expect(await readFile(destination, 'utf8')).toBe('preserved'); device.parameters[id].value = previous;
    }
  });
  it('renders reverb tails within the requested range and preserves preroll and bypass', async () => {
    const { project } = fixture(); const plain = await render(project, { endTick: 7680 });
    const device = addDevice(project, 'reverb', { size: 0.55, decay: 2, mix: 0.3 });
    const rendered = await render(project, { endTick: 7680 });
    expect(rms(rendered.pcm.data[0].subarray(48000, 96000))).toBeGreaterThan(1e-5);
    const partial = await render(project, { startTick: 1920, endTick: 7680 });
    expect(partial.pcm.data[0].every((value, i) => value === rendered.pcm.data[0][i + 48000])).toBe(true);
    device.bypassed = true; expect((await render(project, { endTick: 7680 })).pcm.data[0].every((value, i) => value === plain.pcm.data[0][i])).toBe(true);
    device.bypassed = false; device.parameters.decay.value = 21;
    const destination = join(root, 'invalid-reverb.wav'); await expect(renderProjectToWav({ project, destination })).rejects.toThrow(/parameter decay=21/); await expect(access(destination)).rejects.toThrow();
  });
  it('renders limiter ceilings in insert order with exact range preroll and explicit later-fader gain', async () => {
    const { project } = await wavFixture(48000, 440); addDevice(project, 'utility', { gain: 24 });
    const raw = await render(project); const device = addDevice(project, 'limiter', { ceiling: -6, release: 0.08 });
    const limited = await render(project); const cap = Math.fround(10 ** (-6 / 20));
    expect(limited.pcm.data.every(channel => channel.every(value => Math.abs(value) <= cap))).toBe(true);
    expect(Math.max(...raw.pcm.data[0])).toBeGreaterThan(6); expect(Math.max(...limited.pcm.data[0])).toBeCloseTo(cap, 7);
    const cropped = await render(project, { startTick: 960 });
    expect(cropped.pcm.data[0].every((value, i) => value === limited.pcm.data[0][i + 24000])).toBe(true);
    device.bypassed = true; expect((await render(project)).pcm.data[0].every((value, i) => value === raw.pcm.data[0][i])).toBe(true);
    device.bypassed = false;
    const track = project.tracks[project.trackOrder[0]]; track.deviceIds.reverse();
    expect(Math.max(...(await render(project)).pcm.data[0])).toBeGreaterThan(6);
    track.deviceIds.reverse(); track.gainDb = 6;
    const stem = await render(project, { trackIds: [track.id], stem: true }); expect(Math.max(...stem.pcm.data[0])).toBeCloseTo(1, 6);
    device.parameters.release.value = 0; const destination = join(root, 'invalid-limiter.wav'); await writeFile(destination, 'preserved');
    await expect(renderProjectToWav({ project, destination })).rejects.toThrow(/parameter release=0/); expect(await readFile(destination, 'utf8')).toBe('preserved');
  });
  it('renders Saturator drive/mix with exact range history, bypass and parameter admission', async () => {
    const { project } = await wavFixture(48000, 1000); const dry = await render(project);
    const device = addDevice(project, 'saturator', { drive: 12, mix: 1 }); const wet = await render(project);
    expect(rms(wet.pcm.data[0])).toBeGreaterThan(rms(dry.pcm.data[0]) * 2);
    expect(wet.pcm.data[0].every(value => Math.abs(value) <= 1)).toBe(true);
    const partial = await render(project, { startTick: 960 }); expect(partial.pcm.data[0]).toEqual(wet.pcm.data[0].subarray(24000));
    device.parameters.mix.value = 0; expect((await render(project)).pcm.data).toEqual(dry.pcm.data);
    device.parameters.mix.value = 1; device.bypassed = true; expect((await render(project)).pcm.data).toEqual(dry.pcm.data); device.bypassed = false;
    const destination = join(root, 'bad-saturator.wav'); await writeFile(destination, 'preserved');
    for (const [id, value] of [['drive', -1], ['drive', 37], ['mix', -0.1], ['mix', 1.1]] as const) {
      const old = device.parameters[id].value; device.parameters[id].value = value;
      await expect(renderProjectToWav({ project, destination })).rejects.toThrow(`parameter ${id}=${value}`);
      expect(await readFile(destination, 'utf8')).toBe('preserved'); device.parameters[id].value = old;
    }
  });
  it.each(['sampler', 'drum-rack'] as const)('fails explicitly for unconfigured or unavailable %s processing and writes no success WAV', async (kind) => {
    const { project } = fixture(); addDevice(project, kind); const destination = join(root, 'unsupported.wav');
    await expect(renderProjectToWav({ project, destination })).rejects.toThrow(kind === 'sampler' ? /choose an imported WAV/ : /assign at least one imported WAV pad/); await expect(access(destination)).rejects.toThrow();
  });
  it('follows bus/master gain and mute while raw stems tap before downstream buses', async () => {
    const { project } = fixture(); const track = project.tracks[project.trackOrder[0]]; const master = project.tracks[project.trackOrder[1]]; const baseline = await render(project);
    const bus = createTrack('aux', 'Bus', '#fff'); bus.gainDb = -6; project.tracks[bus.id] = bus; project.trackOrder.splice(1, 0, bus.id); track.routing.outputTrackId = bus.id;
    master.gainDb = -12; const routed = await render(project); expect(rms(routed.pcm.data[0]) / rms(baseline.pcm.data[0])).toBeCloseTo(10 ** (-18 / 20), 5);
    const stem = await render(project, { trackIds: [track.id], stem: true }); expect(stem.pcm.data).toEqual(baseline.pcm.data);
    const busStem = await render(project, { trackIds: [bus.id], stem: true }); expect(rms(busStem.pcm.data[0]) / rms(baseline.pcm.data[0])).toBeCloseTo(10 ** (-6 / 20), 5);
    bus.mute = true; expect(rms((await render(project)).pcm.data[0])).toBe(0); bus.mute = false; track.solo = true;
    expect(rms((await render(project)).pcm.data[0])).toBeGreaterThan(0); master.mute = true; expect(rms((await render(project)).pcm.data[0])).toBe(0);
  });
  it('renders CC7 silence, pitch bend, loop repetition and clip fades', async () => {
    const { project, clip } = fixture(); const original = await render(project);
    const cc = { ...entityBase('cc'), tick: 0, controller: 7, value: 0, channel: 0 }; clip.controls[cc.id] = cc; clip.controlOrder.push(cc.id);
    expect(rms((await render(project)).pcm.data[0])).toBe(0); clip.controls = {}; clip.controlOrder = [];
    const bend = { ...entityBase('bend'), tick: 0, value: 1, channel: 0 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id);
    expect(crossings((await render(project)).pcm.data[0])).toBeGreaterThan(crossings(original.pcm.data[0]) * 1.1);
    clip.pitchBends = {}; clip.pitchBendOrder = []; clip.loopEnabled = true; clip.loopLengthTicks = 960;
    expect(rms((await render(project)).pcm.data[0].slice(24000))).toBeGreaterThan(0.02);
    clip.fadeIn = { durationTicks: 1920, curve: 'linear' };
    expect(rms((await render(project)).pcm.data[0].slice(0, 4800))).toBeLessThan(rms(original.pcm.data[0].slice(0, 4800)) * 0.2);
  });
  it('places MIDI note boundaries and cropped PCM on a linear tempo ramp', async () => {
    const { project, clip } = fixture();
    project.tempoEvents[project.tempoOrder[0]].curve = 'linear';
    const end = { ...entityBase('tempo'), tick: 1920, bpm: 240, curve: 'step' as const };
    project.tempoEvents[end.id] = end; project.tempoOrder.push(end.id);
    const note = clip.notes[clip.noteOrder[0]]; note.startTick = 960; note.durationTicks = 480;
    const full = await render(project);
    // Integral for 120 -> 240 BPM over two quarter notes is ln(1 + tick / 1920).
    const startFrame = Math.round(Math.log(1.5) * project.settings.sampleRate);
    const endFrame = Math.round(Math.log(1.75) * project.settings.sampleRate);
    expect(full.pcm.frames).toBe(Math.round(Math.log(2) * project.settings.sampleRate));
    expect(rms(full.pcm.data[0].slice(0, startFrame))).toBe(0);
    expect(rms(full.pcm.data[0].slice(startFrame + 1, endFrame))).toBeGreaterThan(0.02);
    expect(rms(full.pcm.data[0].slice(endFrame))).toBe(0);
    const cropped = await render(project, { startTick: 960 });
    expect(cropped.pcm.data[0]).toEqual(full.pcm.data[0].slice(startFrame));
  });

  it('resamples 48 kHz into 44.1 kHz with duration/pitch preserved and attenuates above-Nyquist energy', async () => {
    const { project } = await wavFixture(48000, 1000); project.settings.sampleRate = 44100;
    const converted = await render(project); expect(converted.durationSamples).toBe(44100); expect(converted.warnings.join(' ')).toContain('48000 Hz to 44100 Hz');
    expect(rms(converted.pcm.data[0])).toBeCloseTo(0.4 / Math.sqrt(2), 2); expect(crossings(converted.pcm.data[0])).toBeGreaterThanOrEqual(999); expect(crossings(converted.pcm.data[0])).toBeLessThanOrEqual(1001);
    const high = await wavFixture(96000, 30000); high.project.settings.sampleRate = 44100;
    const filtered = await render(high.project); expect(rms(filtered.pcm.data[0].slice(100, -100))).toBeLessThan(0.002);
  });
  it('accepts legacy unmodified stretch-tagged imports but rejects requested stretching', async () => {
    const { project, clip } = await wavFixture(48000, 440); clip.stretchMode = 'stretch'; project.settings.sampleRate = 44100;
    expect(rms((await render(project)).pcm.data[0])).toBeGreaterThan(0.1); clip.durationTicks *= 2;
    await expect(render(project)).rejects.toThrow('time stretching');
  });
  it('clips audio to the timeline, repeats/reverses source and applies fades', async () => {
    const { project, clip } = await wavFixture(48000, 1000); clip.durationTicks = 960;
    const cropped = await render(project); expect(rms(cropped.pcm.data[0].slice(24000))).toBe(0);
    clip.durationTicks = 1920; clip.sourceDurationSamples = 24000; clip.loopEnabled = true; clip.loopLengthTicks = 960;
    const looped = await render(project); expect(looped.pcm.data[0].slice(0, 24000)).toEqual(looped.pcm.data[0].slice(24000));
    clip.reverse = true; const reversed = await render(project); expect(reversed.pcm.data[0][0]).toBeCloseTo(looped.pcm.data[0][23999], 6);
    clip.fadeOut = { durationTicks: 960, curve: 'equal-power' }; const faded = await render(project); expect(faded.pcm.data[0].at(-1)).toBe(0);
  });
  it('renders all authored fade curves and multiplicative overlap within clip bounds', async () => {
    const { project, clip } = await wavFixture(48000, 440);
    const baseline = (await render(project)).pcm.data[0];
    const curves = { linear: (x: number) => x, 'equal-power': (x: number) => Math.sin(x * Math.PI / 2), 's-curve': (x: number) => 3 * x * x - 2 * x * x * x };
    const probes = [12, 6001, 12001, 24001, 36001, 47987, 47999];
    for (const curve of ['linear', 'equal-power', 's-curve'] as const) {
      clip.fadeIn = { durationTicks: 1920, curve }; clip.fadeOut = { durationTicks: 1920, curve };
      const actual = (await render(project)).pcm.data[0];
      for (const frame of probes) {
        const expected = baseline[frame] * curves[curve](frame / 48000) * curves[curve]((47999 - frame) / 48000);
        expect(Math.abs(actual[frame] - expected)).toBeLessThan(1e-7);
      }
      expect(actual[0]).toBe(0); expect(actual.at(-1)).toBe(0);
    }
    clip.fadeIn = { durationTicks: 3840, curve: 'linear' }; clip.fadeOut = { durationTicks: 3840, curve: 'linear' };
    const extended = (await render(project)).pcm.data[0];
    for (const frame of probes) expect(Math.abs(extended[frame] - baseline[frame] * (frame / 96000) * ((47999 - frame) / 48000))).toBeLessThan(1e-7);
  });
  it('rejects a truncated WAV even when its selected region fits and preserves the destination', async () => {
    const { project, clip, path } = await wavFixture(48000, 440);
    const bytes = (await readFile(path)).subarray(0, -1); await writeFile(path, bytes);
    // This case isolates structural rejection of bytes with a matching recorded identity.
    Object.assign(project.assets[clip.assetId], { sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length });
    clip.sourceDurationSamples = 24000;
    const destination = join(root, 'existing.wav'); await writeFile(destination, 'existing destination');
    await expect(renderProjectToWav({ project, destination, endTick: 1920 })).rejects.toThrow(/Truncated WAV/);
    expect(await readFile(destination, 'utf8')).toBe('existing destination');
  });
  it('fails on missing, malformed and out-of-range sources, but accepts intentional silence', async () => {
    const { project, clip, path } = await wavFixture(48000, 440); clip.sourceDurationSamples++;
    await expect(render(project)).rejects.toThrow('source range'); clip.sourceDurationSamples--;
    const setSource = async (bytes: Buffer) => {
      await writeFile(path, bytes);
      Object.assign(project.assets[clip.assetId], { sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length });
    };
    await setSource(Buffer.from('invalid')); await expect(render(project)).rejects.toThrow('RIFF');
    await rm(path); await expect(render(project)).rejects.toThrow('ENOENT');
    await setSource(encodeFloat32Wav([new Float32Array(48000)], 48000)); expect(rms((await render(project)).pcm.data[0])).toBe(0);
  });
  it.each(['same-length payload', 'extra bytes', 'recorded length'] as const)('rejects changed WAV identity (%s) without replacing an export or changing the project', async change => {
    const { project, clip, path } = await wavFixture(48000, 440); const bytes = await readFile(path);
    if (change === 'same-length payload') { bytes.writeFloatLE(0.125, bytes.length - 4); await writeFile(path, bytes); }
    if (change === 'extra bytes') await writeFile(path, Buffer.concat([bytes, Buffer.from('trailing bytes')]));
    if (change === 'recorded length') project.assets[clip.assetId].byteLength++;
    const before = structuredClone(project); const destination = join(root, 'keep-existing.wav');
    await writeFile(destination, 'existing export');
    for (const analysisOnly of [false, true]) {
      await expect(renderProjectToWav({ project, destination, endTick: 1920, analysisOnly })).rejects.toThrow(/Source\.wav:.*recorded asset identity.*Reimport/);
      expect(await readFile(destination, 'utf8')).toBe('existing export'); expect(project).toEqual(before);
    }
  });
  it.each(['linked', 'embedded', 'unsaved embedded'] as const)('verifies %s WAV sources with case-insensitive hashes and checks again on a new render', async storage => {
    const { project, clip, path } = await wavFixture(48000, 440); const asset = project.assets[clip.assetId];
    asset.sha256 = asset.sha256.toUpperCase();
    if (storage !== 'linked') asset.storage = 'embedded';
    if (storage === 'embedded') { project.projectPath = root; asset.relativePath = '48000-440.wav'; delete asset.externalPath; }
    const before = structuredClone(project);
    expect(rms((await render(project)).pcm.data[0])).toBeGreaterThan(0.1); expect(project).toEqual(before);
    const bytes = await readFile(path); bytes.writeFloatLE(0.125, bytes.length - 4); await writeFile(path, bytes);
    await expect(render(project)).rejects.toThrow(/recorded asset identity.*Reimport/); expect(project).toEqual(before);
  });
  it('keeps range renders identical to full-render slices including delay state', async () => {
    const { project } = fixture(); addDevice(project, 'delay', { time: 0.2, feedback: 0.6 });
    const full = await render(project); const range = await render(project, { startTick: 960 });
    expect(range.pcm.data[0]).toEqual(full.pcm.data[0].slice(24000));
  });
});
