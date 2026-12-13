import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, entityBase, type AIMuseProject, type Device, type MediaAsset, type MidiClip } from '@aimuse/core';
import { renderProjectToWav } from '../../src/main/project-renderer';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { packProjectFolder, readProjectFolder, saveProjectFolder, unpackProjectPack } from '../../src/main/persistence';
import { dawProjectXml } from '../../src/main/dawproject-xml';

const rms = (data: Float32Array) => Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length);
function frequency(data: Float32Array, rate: number, start: number, end: number): number {
  const crossings: number[] = [];
  for (let i = Math.ceil(start * rate); i < end * rate; i++) if (data[i - 1] <= 0 && data[i] > 0) crossings.push(i - 1 - data[i - 1] / (data[i] - data[i - 1]));
  return (crossings.length - 1) * rate / (crossings.at(-1)! - crossings[0]);
}

describe('WAV Sampler shared renderer', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-sampler-render-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function fixture(sourceRate = 48000, projectRate = 48000) {
    const project = createProject('song'); project.settings.sampleRate = projectRate as AIMuseProject['settings']['sampleRate'];
    const track = project.tracks[project.trackOrder[0]];
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 1920, pitch: 60, velocity: 1, releaseVelocity: 0.5, channel: 0, probability: 1 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Sample notes', trackId: track.id, startTick: 0, durationTicks: 3840, color: track.color, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    const device: Device = { ...entityBase('device'), name: 'Sampler', trackId: track.id, format: 'builtin', builtinKind: 'sampler', bypassed: false, degraded: false, latencySamples: 0, parameters: Object.fromEntries(Object.entries({ gain: 0, attack: 0, release: 0.2 }).map(([id, value]) => [id, { id, name: id, value, defaultValue: value, min: -48, max: 12, automatable: false }])) };
    const tone = Float32Array.from({ length: sourceRate }, (_, i) => 0.5 * Math.sin(2 * Math.PI * 400 * i / sourceRate));
    const bytes = encodeFloat32Wav([tone, tone.map(value => -value / 2)], sourceRate); const path = join(root, 'sample.wav'); await writeFile(path, bytes);
    const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Sample.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked', externalPath: path, sampleRate: sourceRate, channels: 2, durationSamples: tone.length };
    device.sampler = { assetId: asset.id, rootNote: 60 };
    project.devices[device.id] = device; track.deviceIds.push(device.id); project.assets[asset.id] = asset; project.clips[clip.id] = clip; track.clipIds.push(clip.id);
    const render = async (startTick = 0) => { const destination = join(root, `${sequence++}.wav`); await renderProjectToWav({ project, destination, startTick, endTick: 3840 }); return decodeWav(await readFile(destination)); };
    return { project, device, clip, asset, path, bytes, note, render };
  }
  it.each([[8000, 48000], [44100, 48000], [48000, 44100], [96000, 48000], [192000, 96000]])('keeps root pitch and source duration from %i to %i Hz', async (sourceRate, rate) => {
    const { render } = await fixture(sourceRate, rate); const pcm = await render();
    expect(frequency(pcm.data[0], rate, 0.1, 0.4)).toBeCloseTo(400, 1);
    expect(rms(pcm.data[0].subarray(rate / 10, rate / 2))).toBeGreaterThan(0.3);
    expect(pcm.data[0].subarray(rate).every(value => value === 0)).toBe(true);
    expect(pcm.data[1].every((value, i) => value === -pcm.data[0][i] / 2)).toBe(true);
  });
  it('repitches octaves, ends at source exhaustion and honours root selection', async () => {
    const { device, note, render } = await fixture(); note.pitch = 72;
    const up = await render(); expect(frequency(up.data[0], 48000, 0.1, 0.3)).toBeCloseTo(800, 1); expect(up.data[0].subarray(24000).every(value => value === 0)).toBe(true);
    device.sampler!.rootNote = 72; const root = await render(); expect(frequency(root.data[0], 48000, 0.1, 0.3)).toBeCloseTo(400, 1);
    note.pitch = 60; note.durationTicks = 3840; const down = await render(); expect(frequency(down.data[0], 48000, 0.1, 0.3)).toBeCloseTo(200, 1); expect(rms(down.data[0].subarray(72000))).toBeGreaterThan(0.3);
  });
  it('applies envelope, gain, velocity and held channel controls before notes', async () => {
    const { device, clip, note, render } = await fixture(); note.startTick = 192; note.durationTicks = 192;
    device.parameters.release.value = 0.2; const baseline = await render();
    const c7 = { ...entityBase('cc'), tick: 0, controller: 7, value: 0.5, channel: 0 }; const c11 = { ...entityBase('cc'), tick: 100, controller: 11, value: 0.25, channel: 0 };
    clip.controls = { [c7.id]: c7, [c11.id]: c11 }; clip.controlOrder = [c7.id, c11.id]; note.velocity = 0.5; device.parameters.gain.value = -6;
    const quiet = await render(); const region = (data: Float32Array) => data.subarray(6000, 7000);
    expect(rms(region(quiet.data[0])) / rms(region(baseline.data[0]))).toBeCloseTo(0.5 * 0.25 * 0.5 * 10 ** (-6 / 20), 6);
    expect(quiet.data[0].subarray(0, 4800).every(value => value === 0)).toBe(true);
    expect(quiet.data[0].subarray(19200).every(value => value === 0)).toBe(true);
    expect(rms(quiet.data[0].subarray(14500, 16000))).toBeGreaterThan(0);
  });
  it('keeps pitch bend continuous through sample position and restarts clip loops deterministically', async () => {
    const { device, clip, note, render } = await fixture(); clip.loopEnabled = true; clip.loopLengthTicks = 960; note.durationTicks = 960;
    Object.assign(device.sampler!, { sourceDurationSamples: 6000, loopEnabled: true });
    const bend = { ...entityBase('bend'), tick: 240, value: 1, channel: 0 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id);
    const full = await render(); const partial = await render(960);
    expect(frequency(full.data[0], 48000, 0.2, 0.4)).toBeCloseTo(400 * 2 ** (2 / 12), 1);
    expect(full.data[0].subarray(0, 24000).every((value, i) => value === full.data[0][i + 24000])).toBe(true);
    expect(partial.data[0].every((value, i) => value === full.data[0][i + 24000])).toBe(true);
  });
  it('binds bytes to asset identity and preserves the destination on source changes', async () => {
    const { project, path, bytes } = await fixture(); const destination = join(root, 'preserved.wav'); await writeFile(destination, 'preserved');
    const changed = Buffer.from(bytes); changed[bytes.length - 1] ^= 1; await writeFile(path, changed);
    await expect(renderProjectToWav({ project, destination })).rejects.toThrow(/Sample.wav: WAV source no longer matches/);
    expect(await readFile(destination, 'utf8')).toBe('preserved');
  });
  it.each(['managed-cache', 'embedded'] as const)('renders unsaved %s sources with case-insensitive recorded hashes', async storage => {
    const { asset, render } = await fixture(); asset.storage = storage; asset.sha256 = asset.sha256.toUpperCase();
    expect(rms((await render()).data[0].subarray(4800, 24000))).toBeGreaterThan(0.3);
  });
  it('retains sample settings and bytes through Save/Pack/Unpack and discloses DAWproject loss', async () => {
    const { project, asset, device, path, render } = await fixture(); Object.assign(device.sampler!, { sourceStartSample: 1000, sourceDurationSamples: 12000, reverse: true, loopEnabled: true }); const expected = await render(); asset.storage = 'managed-cache';
    const saved = await saveProjectFolder(project, join(root, 'Sampler.aimuse'), { appVersion: 'test', resolveAssetSource: async () => path });
    expect(saved.warnings).toEqual([]); const pack = await packProjectFolder(saved.projectPath, join(root, 'Sampler.aimusepack'));
    const unpacked = await unpackProjectPack(pack, join(root, 'Unpacked.aimuse')); await rm(path);
    const loaded = await readProjectFolder(unpacked); expect(loaded.warnings).toEqual([]);
    expect(loaded.project.devices[device.id].sampler).toEqual(device.sampler);
    expect(loaded.project.assets[asset.id].storage).toBe('embedded');
    const destination = join(root, 'unpacked.wav'); await renderProjectToWav({ project: loaded.project, destination, endTick: 3840 });
    const actual = decodeWav(await readFile(destination)); expect(actual.data.every((channel, c) => channel.every((value, i) => value === expected.data[c][i]))).toBe(true);
    const exchange = dawProjectXml(loaded.project); const omission = exchange.omissions.find(value => value.kind === 'sampler-instrument');
    expect(omission).toMatchObject({ sourceId: device.id, data: { sampler: device.sampler } });
    expect(omission?.description).toContain('sample bytes are omitted unless used by an audio clip');
  });
  it.each(['empty', 'nonfinite', 'three-channel'] as const)('rejects admitted %s WAV before writing a destination', async kind => {
    const { project, path, asset } = await fixture();
    const channels = kind === 'empty' ? [new Float32Array(0)] : kind === 'nonfinite' ? [new Float32Array([0, NaN, 0])] : Array.from({ length: 3 }, () => new Float32Array(100));
    const bytes = encodeFloat32Wav(channels, 48000, false); await writeFile(path, bytes); asset.sha256 = createHash('sha256').update(bytes).digest('hex'); asset.byteLength = bytes.length;
    const destination = join(root, 'invalid-source.wav'); await writeFile(destination, 'preserved');
    await expect(renderProjectToWav({ project, destination })).rejects.toThrow(kind === 'three-channel' ? /mono\/stereo/ : /nonempty finite/);
    expect(await readFile(destination, 'utf8')).toBe('preserved');
  });
  it('rejects oversized actual files before allocation and invalid parameters before replacing outputs', async () => {
    const { project, device, asset, path } = await fixture(); const destination = join(root, 'preserved-invalid.wav'); await writeFile(destination, 'preserved');
    for (const [id, value] of [['gain', 13], ['attack', -0.1], ['release', 11]] as const) {
      const previous = device.parameters[id].value; device.parameters[id].value = value;
      await expect(renderProjectToWav({ project, destination })).rejects.toThrow(`parameter ${id}=${value}`); device.parameters[id].value = previous;
      expect(await readFile(destination, 'utf8')).toBe('preserved');
    }
    const file = await open(path, 'r+'); try { await file.truncate(256 * 1024 * 1024 + 1); } finally { await file.close(); }
    asset.byteLength = 256 * 1024 * 1024 + 1;
    await expect(renderProjectToWav({ project, destination })).rejects.toThrow('256 MiB'); expect(await readFile(destination, 'utf8')).toBe('preserved');
  });
  it('rejects missing samples, extreme transposition, unsupported controllers and excessive source admission', async () => {
    const { device, clip, note, asset, render } = await fixture();
    delete device.sampler; await expect(render()).rejects.toThrow('choose an imported WAV'); device.sampler = { assetId: asset.id, rootNote: 60 };
    note.pitch = 109; await expect(render()).rejects.toThrow('within 48 semitones'); note.pitch = 60;
    const control = { ...entityBase('cc'), tick: 0, controller: 1, value: 1, channel: 0 }; clip.controls[control.id] = control; clip.controlOrder.push(control.id);
    await expect(render()).rejects.toThrow('controller 1'); delete clip.controls[control.id]; clip.controlOrder = [];
    asset.byteLength = 256 * 1024 * 1024 + 1; await expect(render()).rejects.toThrow('256 MiB');
  });
  it.each([false, true])('plays only selected source frames in exact order (reverse %s)', async reverse => {
    const { device, bytes, render } = await fixture();
    Object.assign(device.sampler!, { sourceStartSample: 137, sourceDurationSamples: 5000, reverse });
    const source = decodeWav(bytes); const pcm = await render();
    for (let channel = 0; channel < 2; channel++) {
      for (let i = 1; i < 5000; i++) expect(pcm.data[channel][i]).toBe(source.data[channel][reverse ? 5136 - i : 137 + i]);
      expect(pcm.data[channel].subarray(5000).every(value => value === 0)).toBe(true);
    }
  });
  it.each([[44100, 48000, false], [48000, 44100, true], [96000, 48000, true]] as const)('matches a separately cropped/reversed WAV at %i to %i Hz (reverse %s)', async (sourceRate, projectRate, reverse) => {
    const { project, device, note, asset, path, bytes, render } = await fixture(sourceRate, projectRate);
    const first = 197; const length = Math.round(sourceRate * 0.6) + 11;
    Object.assign(device.sampler!, { sourceStartSample: first, sourceDurationSamples: length, reverse }); note.pitch = 65;
    const region = await render(); const partial = await render(240);
    const channels = decodeWav(bytes).data.map(channel => { const chosen = channel.slice(first, first + length); return reverse ? chosen.reverse() : chosen; });
    const cropped = encodeFloat32Wav(channels, sourceRate); await writeFile(path, cropped);
    asset.byteLength = cropped.length; asset.sha256 = createHash('sha256').update(cropped).digest('hex'); asset.durationSamples = length;
    device.sampler = { assetId: asset.id, rootNote: 60 };
    const standalone = await render();
    expect(region.data.every((channel, c) => channel.every((value, i) => Math.abs(value - standalone.data[c][i]) < 1e-7))).toBe(true);
    const offset = Math.round(projectRate * 0.125);
    expect(partial.data.every((channel, c) => channel.every((value, i) => value === region.data[c][i + offset]))).toBe(true);
    expect(project.devices[device.id].sampler).toEqual(device.sampler);
  });
  it('defaults an omitted duration to the remaining source and ignores stale frame metadata for bounds', async () => {
    const { device, asset, render } = await fixture(); device.sampler!.sourceStartSample = 36000; asset.durationSamples = 100;
    const pcm = await render(); expect(rms(pcm.data[0].subarray(10, 10000))).toBeGreaterThan(0.3);
    expect(pcm.data[0].subarray(12000).every(value => value === 0)).toBe(true);
  });
  it('rejects source ranges against decoded frames without modifying an existing destination', async () => {
    const { project, device, asset } = await fixture(); asset.durationSamples = 1_000_000;
    const destination = join(root, 'bad-region.wav'); await writeFile(destination, 'preserved');
    for (const settings of [{ sourceStartSample: 48000 }, { sourceStartSample: 100, sourceDurationSamples: 48000 }, { sourceStartSample: -1 }, { sourceDurationSamples: 0 }, { reverse: 'yes' }]) {
      Object.assign(device, { sampler: { assetId: asset.id, rootNote: 60, ...settings } });
      await expect(renderProjectToWav({ project, destination })).rejects.toThrow(/Sampler source/);
      expect(await readFile(destination, 'utf8')).toBe('preserved');
    }
  });
  it.each([false, true])('loops selected frames in exact order until note-off release ends (reverse %s)', async reverse => {
    const { device, note, bytes, render } = await fixture(); note.durationTicks = 240;
    Object.assign(device.sampler!, { sourceStartSample: 197, sourceDurationSamples: 137, reverse, loopEnabled: true });
    const source = decodeWav(bytes); const pcm = await render();
    for (let channel = 0; channel < 2; channel++) {
      for (let i = 1; i < 6000; i++) expect(pcm.data[channel][i]).toBe(source.data[channel][reverse ? 333 - i % 137 : 197 + i % 137]);
      expect(rms(pcm.data[channel].subarray(10000, 11000))).toBeGreaterThan(0.01);
      expect(pcm.data[channel].subarray(15600).every(value => value === 0)).toBe(true);
    }
    const slice = await render(240); expect(slice.data.every((channel, c) => channel.every((value, i) => value === pcm.data[c][i + 6000]))).toBe(true);
  });
  it.each([[44100, 48000, 67, false], [48000, 44100, 72, true], [96000, 48000, 48, true]] as const)('matches a periodically tiled source at %i to %i Hz, note %i, reverse %s', async (sourceRate, projectRate, pitch, reverse) => {
    const { device, clip, note, asset, path, bytes, render } = await fixture(sourceRate, projectRate); note.pitch = pitch;
    const first = 137; const length = 239;
    Object.assign(device.sampler!, { sourceStartSample: first, sourceDurationSamples: length, reverse, loopEnabled: true });
    const bend = { ...entityBase('bend'), tick: 480, value: 0.7, channel: 0 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id);
    const looped = await render();
    const channels = decodeWav(bytes).data.map(channel => Float32Array.from({ length: sourceRate * 4 }, (_, i) => channel[reverse ? first + length - 1 - i % length : first + i % length]));
    const tiled = encodeFloat32Wav(channels, sourceRate); await writeFile(path, tiled);
    asset.byteLength = tiled.length; asset.sha256 = createHash('sha256').update(tiled).digest('hex'); asset.durationSamples = channels[0].length;
    device.sampler = { assetId: asset.id, rootNote: 60 }; const standalone = await render();
    // The looping source has periodic prehistory; the standalone WAV starts at
    // silence. Ignore only that initial sinc support, then compare every frame.
    for (let channel = 0; channel < 2; channel++) expect(looped.data[channel].subarray(2048).every((value, i) => Math.abs(value - standalone.data[channel][i + 2048]) < 1e-6)).toBe(true);
  });
  it('wraps interpolation taps for a one-frame loop without reading neighbouring samples', async () => {
    const { device, note, bytes, render } = await fixture(); note.pitch = 65;
    Object.assign(device.sampler!, { sourceStartSample: 10, sourceDurationSamples: 1, loopEnabled: true });
    const pcm = await render(); const expected = decodeWav(bytes).data[0][10];
    expect(pcm.data[0].subarray(1, 48000).every(value => Math.abs(value - expected) < 1e-7)).toBe(true);
  });
  it.each([false, true])('sustains through pedal-up with exact held-note audio, source bounds and range history (sample loop %s)', async loop => {
    const { device, note, clip, render } = await fixture(); note.durationTicks = 240;
    device.sampler!.loopEnabled = loop;
    const down = { ...entityBase('cc'), tick: 0, controller: 64, value: 1, channel: 0 };
    const up = { ...entityBase('cc'), tick: 2400, controller: 64, value: 0, channel: 0 };
    clip.controls = { [up.id]: up, [down.id]: down }; clip.controlOrder = [down.id, up.id];
    const sustained = await render(); const cropped = await render(960);
    expect(cropped.data.every((channel, c) => channel.every((value, i) => value === sustained.data[c][i + 24000]))).toBe(true);
    clip.controls = {}; clip.controlOrder = []; note.durationTicks = 2400;
    const held = await render(); expect(sustained.data.every((channel, c) => channel.every((value, i) => value === held.data[c][i]))).toBe(true);
    expect(frequency(sustained.data[0], 48000, 0.2, 0.4)).toBeCloseTo(400, 1);
    expect(sustained.data[0].subarray(loop ? 69600 : 48000).every(value => value === 0)).toBe(true);
    if (loop) expect(rms(sustained.data[0].subarray(62000, 64000))).toBeGreaterThan(0.1);
  });
  it('cuts an unreleased pedal at clip cycles and resets the next cycle before its down event', async () => {
    const { device, note, clip, render } = await fixture(); device.sampler!.loopEnabled = true;
    clip.loopEnabled = true; clip.loopLengthTicks = 960; clip.durationTicks = 2500; note.durationTicks = 120;
    const late = { ...note, ...entityBase('note'), startTick: 600 }; clip.notes[late.id] = late; clip.noteOrder.push(late.id);
    const down = { ...entityBase('cc'), tick: 500, controller: 64, value: 1, channel: 0 }; clip.controls[down.id] = down; clip.controlOrder.push(down.id);
    const pcm = await render();
    expect(pcm.data[0].subarray(0, 24000).every((value, i) => value === pcm.data[0][i + 24000])).toBe(true);
    expect(pcm.data[0].subarray(12600, 15000).every(value => value === 0)).toBe(true);
    expect(rms(pcm.data[0].subarray(22000, 24000))).toBeGreaterThan(0.3);
    expect(pcm.data[0].subarray(62500).every(value => value === 0)).toBe(true);
  });
  it.each([[44100, 48000, 67, false], [48000, 44100, 72, true], [96000, 48000, 48, true]] as const)('matches a separately overlapped WAV at %i to %i Hz, note %i, reverse %s', async (sourceRate, projectRate, pitch, reverse) => {
    const { device, clip, note, asset, path, bytes, render } = await fixture(sourceRate, projectRate); note.pitch = pitch;
    const first = 137; const length = 239; const overlap = 63;
    Object.assign(device.sampler!, { sourceStartSample: first, sourceDurationSamples: length, reverse, loopEnabled: true, loopCrossfadeSamples: overlap });
    const bend = { ...entityBase('bend'), tick: 480, value: 0.7, channel: 0 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id);
    const expression = { ...entityBase('cc'), tick: 240, controller: 11, value: 0.7, channel: 0 }; clip.controls[expression.id] = expression; clip.controlOrder.push(expression.id);
    if (sourceRate === 48000) { clip.loopEnabled = true; clip.loopLengthTicks = 960; clip.durationTicks = 2500; note.durationTicks = 900; }
    const looped = await render(); const cropped = await render(240);
    // Materialize overlap-add chunks as a separate, finite WAV. The production
    // reader instead maps arbitrary integer taps without allocating this stream.
    const channels = decodeWav(bytes).data.map(channel => {
      const selected = channel.slice(first, first + length); if (reverse) selected.reverse();
      const seam = Array.from({ length: overlap }, (_, i) => selected[length - overlap + i] * (overlap - i - 1) / overlap + selected[i] * (i + 1) / overlap);
      const output = [...selected.slice(0, length - overlap), ...seam]; const cycle = [...selected.slice(overlap, length - overlap), ...seam];
      while (output.length < sourceRate * 4) output.push(...cycle);
      return Float32Array.from(output);
    });
    const overlapped = encodeFloat32Wav(channels, sourceRate); await writeFile(path, overlapped);
    asset.byteLength = overlapped.length; asset.sha256 = createHash('sha256').update(overlapped).digest('hex'); asset.durationSamples = channels[0].length;
    device.sampler = { assetId: asset.id, rootNote: 60 }; const standalone = await render();
    expect(looped.data.every((channel, c) => channel.every((value, i) => Math.abs(value - standalone.data[c][i]) < 2e-7))).toBe(true);
    const offset = Math.round(projectRate * 0.125); expect(cropped.data.every((channel, c) => channel.every((value, i) => value === looped.data[c][i + offset]))).toBe(true);
  });
  it.each([false, true])('crossfades a discontinuous stereo loop at the half-region limit without reading outside it (reverse %s)', async reverse => {
    const { device, asset, path, render } = await fixture();
    const left = Float32Array.from([99, -99, 1, 0.8, 0.6, 0.4, -0.4, -0.6, -0.8, -1, 99]);
    const bytes = encodeFloat32Wav([left, left.map(value => -value / 2)], 48000); await writeFile(path, bytes); asset.byteLength = bytes.length; asset.sha256 = createHash('sha256').update(bytes).digest('hex'); asset.durationSamples = left.length;
    Object.assign(device.sampler!, { sourceStartSample: 2, sourceDurationSamples: 8, reverse, loopEnabled: true }); const hard = await render();
    device.sampler!.loopCrossfadeSamples = 4; const soft = await render();
    const expected = [1, 0.8, 0.6, 0.4, -0.05, 0.1, 0.25, 0.4];
    for (let frame = 1; frame < 200; frame++) {
      const value = expected[frame < 8 ? frame : 4 + (frame - 8) % 4] * (reverse ? -1 : 1);
      expect(soft.data[0][frame]).toBeCloseTo(value, 6); expect(soft.data[1][frame]).toBeCloseTo(-value / 2, 6);
    }
    expect(Math.abs(soft.data[0][8] - soft.data[0][7])).toBeLessThan(Math.abs(hard.data[0][8] - hard.data[0][7]));
  });
  it('resamples a mono two-frame overlapped loop across many repeats per sinc window at the highest supported note offset', async () => {
    const { device, note, asset, path, render } = await fixture(); note.pitch = 108; note.durationTicks = 24; device.parameters.release.value = 0;
    const source = new Float32Array(96).fill(99); source[37] = 0.5; source[38] = -0.4;
    const bytes = encodeFloat32Wav([source], 48000); await writeFile(path, bytes); asset.byteLength = bytes.length; asset.sha256 = createHash('sha256').update(bytes).digest('hex'); asset.durationSamples = source.length; asset.channels = 1;
    Object.assign(device.sampler!, { sourceStartSample: 37, sourceDurationSamples: 2, loopEnabled: true, loopCrossfadeSamples: 1 });
    const looped = await render();
    // The one-frame overlap has full head weight. Every virtual frame is 0.5;
    // use an independently prepared, longer mono WAV as the resampling oracle.
    const prepared = encodeFloat32Wav([new Float32Array(48000).fill(0.5)], 48000); await writeFile(path, prepared); asset.byteLength = prepared.length; asset.sha256 = createHash('sha256').update(prepared).digest('hex'); asset.durationSamples = 48000;
    device.sampler = { assetId: asset.id, rootNote: 60 }; const standalone = await render();
    expect(looped.data[0]).toEqual(looped.data[1]); expect(looped.data.every((channel, c) => channel.every((value, i) => Math.abs(value - standalone.data[c][i]) < 1e-7))).toBe(true);
  });
  it('retains exact legacy output for zero overlap and ignores a retained overlap in one-shot mode', async () => {
    const { device, render } = await fixture(); Object.assign(device.sampler!, { sourceStartSample: 137, sourceDurationSamples: 239, loopEnabled: true });
    const legacy = await render(); device.sampler!.loopCrossfadeSamples = 0; const zero = await render(); expect(zero.data).toEqual(legacy.data);
    device.sampler!.loopEnabled = false; delete device.sampler!.loopCrossfadeSamples; const oneShot = await render(); device.sampler!.loopCrossfadeSamples = 63; const retained = await render(); expect(retained.data).toEqual(oneShot.data);
  });
  it.each([1, 24000, 24001])('validates implicit-region overlap %i against decoded frames despite stale metadata and preserves rejected outputs', async loopCrossfadeSamples => {
    const { project, device, asset, render } = await fixture(); asset.durationSamples = 1_000_000; Object.assign(device.sampler!, { loopEnabled: true, loopCrossfadeSamples });
    if (loopCrossfadeSamples <= 24000) { expect(rms((await render()).data[0].subarray(4800, 24000))).toBeGreaterThan(0.1); return; }
    const destination = join(root, 'bad-crossfade.wav'); await writeFile(destination, 'preserved');
    await expect(renderProjectToWav({ project, destination })).rejects.toThrow(/Sampler loop crossfade/); expect(await readFile(destination, 'utf8')).toBe('preserved');
  });
  it('retains crossfaded PCM, source bytes and the exact omission descriptor through Save/Pack/Unpack', async () => {
    const { project, asset, device, path, bytes, render } = await fixture(); Object.assign(device.sampler!, { sourceStartSample: 137, sourceDurationSamples: 239, reverse: true, loopEnabled: true, loopCrossfadeSamples: 63 }); const expected = await render(); asset.storage = 'managed-cache';
    const saved = await saveProjectFolder(project, join(root, 'Crossfade.aimuse'), { appVersion: 'test', resolveAssetSource: async () => path }); expect(saved.warnings).toEqual([]);
    const pack = await packProjectFolder(saved.projectPath, join(root, 'Crossfade.aimusepack')); const unpacked = await unpackProjectPack(pack, join(root, 'Crossfade-unpacked.aimuse')); await rm(path);
    const loaded = await readProjectFolder(unpacked); expect(loaded.warnings).toEqual([]); expect(loaded.project.devices[device.id].sampler).toEqual(device.sampler);
    const embedded = loaded.project.assets[asset.id]; expect(createHash('sha256').update(bytes).digest('hex')).toBe(embedded.sha256);
    const destination = join(root, 'crossfade-unpacked.wav'); await renderProjectToWav({ project: loaded.project, destination, endTick: 3840 });
    const actual = decodeWav(await readFile(destination)); expect(actual.data).toEqual(expected.data);
    expect(dawProjectXml(loaded.project).omissions.find(value => value.kind === 'sampler-instrument')).toMatchObject({ sourceId: device.id, data: { sampler: device.sampler } });
  });

});
