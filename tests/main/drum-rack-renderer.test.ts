import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createProject, createTrack, entityBase, ticksToSamples, type Device, type MediaAsset, type MidiClip } from '@aimuse/core';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { renderProjectToWav } from '../../src/main/project-renderer';
import { loadDrumRack } from '../../src/main/drum-rack-renderer';
import { packProjectFolder, readProjectFolder, saveProjectFolder, unpackProjectPack } from '../../src/main/persistence';
import { dawProjectXml } from '../../src/main/dawproject-xml';

const rms = (data: Float32Array) => Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length);
function frequency(data: Float32Array, rate: number, start: number, end: number) {
  const crossings: number[] = [];
  for (let i = Math.ceil(start * rate); i < end * rate; i++) if (data[i - 1] <= 0 && data[i] > 0) crossings.push(i - 1 - data[i - 1] / (data[i] - data[i - 1]));
  return (crossings.length - 1) * rate / (crossings.at(-1)! - crossings[0]);
}
describe('one-shot Drum Rack renderer', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-drum-rack-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function fixture() {
    const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
    const sources = [];
    for (const [sampleRate, hz] of [[44100, 400], [96000, 800]]) {
      const pcm = Float32Array.from({ length: sampleRate / 5 }, (_, i) => 0.5 * Math.sin(2 * Math.PI * hz * i / sampleRate));
      const bytes = encodeFloat32Wav([pcm, pcm.map(value => -value / 2)], sampleRate); const path = join(root, `${hz}.wav`); await writeFile(path, bytes);
      const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: `${hz}Hz.wav`, mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked', externalPath: path, sampleRate, channels: 2, durationSamples: pcm.length };
      project.assets[asset.id] = asset; sources.push({ asset, path, bytes });
    }
    const notes = [36, 38].map((pitch, index) => ({ ...entityBase('note'), pitch, startTick: index * 960, durationTicks: 1, channel: 0, velocity: 1, releaseVelocity: 0.5, probability: 1 }));
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Drum notes', trackId: track.id, startTick: 0, durationTicks: 3840, color: track.color, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: Object.fromEntries(notes.map(note => [note.id, note])), noteOrder: notes.map(note => note.id), controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    const device: Device = { ...entityBase('device'), name: 'Drum Rack', trackId: track.id, format: 'builtin', builtinKind: 'drum-rack', bypassed: false, degraded: false, latencySamples: 0, parameters: {}, drumRack: { pads: sources.map(({ asset }, index) => ({ note: index ? 38 : 36, assetId: asset.id, gainDb: index ? -6 : 0 })) } };
    project.devices[device.id] = device; track.deviceIds.push(device.id); project.clips[clip.id] = clip; track.clipIds.push(clip.id);
    const render = async (startTick = 0) => { const destination = join(root, `${sequence++}.wav`); const result = await renderProjectToWav({ project, destination, startTick, endTick: 3840 }); return { pcm: decodeWav(await readFile(destination)), result }; };
    return { project, device, clip, notes, sources, render };
  }
  async function stereoConstants(sources: Awaited<ReturnType<typeof fixture>>['sources']) {
    for (const [index, source] of sources.entries()) {
      const tone = new Float32Array(24000).fill(index ? 0.2 : 0.4); const zero = new Float32Array(tone.length); const bytes = encodeFloat32Wav(index ? [zero, tone] : [tone, zero], 48000); await writeFile(source.path, bytes);
      Object.assign(source.asset, { byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), sampleRate: 48000, durationSamples: tone.length }); source.bytes = bytes;
    }
  }
  it('maps notes to original-pitch mixed-rate stereo one-shots with pad gain, independent of note length', async () => {
    const { render } = await fixture(); const { pcm } = await render();
    expect(frequency(pcm.data[0], 48000, 0.03, 0.17)).toBeCloseTo(400, 1); expect(frequency(pcm.data[0], 48000, 0.53, 0.67)).toBeCloseTo(800, 1);
    expect(rms(pcm.data[0].subarray(2400, 7200))).toBeCloseTo(0.5 / Math.sqrt(2), 4);
    expect(rms(pcm.data[0].subarray(26400, 31200))).toBeCloseTo(0.5 / Math.sqrt(2) * 10 ** (-6 / 20), 4);
    expect(pcm.data[0].subarray(9600, 24000).every(value => value === 0)).toBe(true); expect(pcm.data[0].subarray(33600).every(value => value === 0)).toBe(true);
    expect(pcm.data[1].every((value, i) => value === -pcm.data[0][i] / 2)).toBe(true);
  });
  it('sums overlapping hits, shares decoded assets and scales velocity/CC7/CC11', async () => {
    const { project, device, clip, notes, sources, render } = await fixture(); notes[1].startTick = 0; device.drumRack!.pads[1].assetId = sources[0].asset.id;
    const bank = await loadDrumRack(project, device); expect(bank.sources.size).toBe(1);
    const base = await render(); expect(rms(base.pcm.data[0].subarray(2400, 7200))).toBeCloseTo(0.5 / Math.sqrt(2) * (1 + 10 ** (-6 / 20)), 4);
    notes.forEach(note => { note.velocity = 0.5; });
    for (const controller of [7, 11]) { const event = { ...entityBase('cc'), tick: 0, channel: 0, controller, value: 0.5 }; clip.controls[event.id] = event; clip.controlOrder.push(event.id); }
    const quiet = await render(); expect(rms(quiet.pcm.data[0].subarray(2400, 7200)) / rms(base.pcm.data[0].subarray(2400, 7200))).toBeCloseTo(0.125, 6);
  });
  it('restarts one-shots on clip loops and retains pitch-bend/range history', async () => {
    const { clip, notes, render } = await fixture(); delete clip.notes[notes[1].id]; clip.noteOrder = [notes[0].id]; clip.loopEnabled = true; clip.loopLengthTicks = 960;
    const bend = { ...entityBase('bend'), tick: 0, value: 1, channel: 0 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id);
    const full = await render(); const partial = await render(960);
    expect(frequency(full.pcm.data[0], 48000, 0.03, 0.14)).toBeCloseTo(400 * 2 ** (2 / 12), 1);
    expect(full.pcm.data[0].subarray(0, 24000).every((value, i) => value === full.pcm.data[0][i + 24000])).toBe(true);
    expect(partial.pcm.data.every((channel, c) => channel.every((value, i) => value === full.pcm.data[c][i + 24000]))).toBe(true);
  });
  it('reports unmapped notes as silent instead of substituting a pitched instrument', async () => {
    const { notes, render } = await fixture(); notes.forEach(note => { note.pitch = 99; });
    const { pcm, result } = await render(); expect(result.warnings).toEqual(['Drum notes: unmapped Drum Rack note 99 is silent.']); expect(pcm.data.every(channel => channel.every(value => value === 0))).toBe(true);
  });
  it('embeds/repacks samples and retains pad settings, PCM and DAWproject omission guidance', async () => {
    const { project, device, sources, render } = await fixture(); const expected = await render(); sources.forEach(({ asset }) => { asset.storage = 'managed-cache'; });
    const saved = await saveProjectFolder(project, join(root, 'Drums.aimuse'), { appVersion: 'test', resolveAssetSource: async asset => sources.find(source => source.asset.id === asset.id)!.path });
    const pack = await packProjectFolder(saved.projectPath, join(root, 'Drums.aimusepack')); const unpacked = await unpackProjectPack(pack, join(root, 'Unpacked.aimuse')); await Promise.all(sources.map(({ path }) => rm(path)));
    const loaded = await readProjectFolder(unpacked); expect(loaded.project.devices[device.id].drumRack).toEqual(device.drumRack);
    const destination = join(root, 'unpacked.wav'); await renderProjectToWav({ project: loaded.project, destination, endTick: 3840 }); const actual = decodeWav(await readFile(destination));
    expect(actual.data.every((channel, c) => channel.every((value, i) => value === expected.pcm.data[c][i]))).toBe(true);
    expect(dawProjectXml(loaded.project).omissions.find(entry => entry.kind === 'drum-rack-instrument')).toMatchObject({ sourceId: device.id, data: { drumRack: device.drumRack } });
  });
  it('rejects changed source bytes, aggregate source excess and unsupported choke/CC before replacing outputs', async () => {
    const { project, device, sources, clip } = await fixture(); const destination = join(root, 'preserved.wav'); await writeFile(destination, 'preserved');
    const changed = Buffer.from(sources[0].bytes); changed[changed.length - 1] ^= 1; await writeFile(sources[0].path, changed);
    await expect(renderProjectToWav({ project, destination })).rejects.toThrow(/recorded asset identity/); await writeFile(sources[0].path, sources[0].bytes);
    const oldLength = sources[0].asset.byteLength; sources[0].asset.byteLength = 256 * 1024 * 1024;
    await expect(renderProjectToWav({ project, destination })).rejects.toThrow('combined 256 MiB'); sources[0].asset.byteLength = oldLength;
    device.parameters.choke = { id: 'choke', name: 'Legacy choke', value: 1, defaultValue: 0, min: 0, max: 1, automatable: false };
    await expect(renderProjectToWav({ project, destination })).rejects.toThrow('parameter choke=1'); device.parameters.choke.value = 0;
    const cc = { ...entityBase('cc'), channel: 0, controller: 64, tick: 0, value: 1 }; clip.controls[cc.id] = cc; clip.controlOrder.push(cc.id);
    await expect(renderProjectToWav({ project, destination })).rejects.toThrow('controller 64'); expect(await readFile(destination, 'utf8')).toBe('preserved');
  });
  it.each([-12, 0.25, 12])('repitches one pad by %s semitones without moving its trigger note or changing the other pad', async tuneSemitones => {
    const { device, clip, sources, render } = await fixture(); const before = structuredClone(clip); const originalBytes = sources.map(source => Buffer.from(source.bytes)); const baseline = await render();
    device.drumRack!.pads[0].tuneSemitones = tuneSemitones; const tuned = await render();
    expect(frequency(tuned.pcm.data[0], 48000, 0.02, 0.08)).toBeCloseTo(400 * 2 ** (tuneSemitones / 12), 1);
    const end = Math.ceil(9600 / 2 ** (tuneSemitones / 12)); expect(tuned.pcm.data[0].subarray(end, 24000).every(value => value === 0)).toBe(true);
    expect(tuned.pcm.data[0].subarray(24000)).toEqual(baseline.pcm.data[0].subarray(24000)); expect(tuned.pcm.data[1].every((value, frame) => value === -tuned.pcm.data[0][frame] / 2)).toBe(true);
    expect(clip).toEqual(before); for (const [index, source] of sources.entries()) expect(await readFile(source.path)).toEqual(originalBytes[index]);
  });
  it.each([-12, 12])('matches independently rate-tagged sample playback with channel bend and clip/crop history (tuning %i)', async tuneSemitones => {
    const { device, clip, notes, sources, render } = await fixture(); device.drumRack!.pads[0].tuneSemitones = tuneSemitones;
    delete clip.notes[notes[1].id]; clip.noteOrder = [notes[0].id]; clip.loopEnabled = true; clip.loopLengthTicks = 960;
    const bend = { ...entityBase('bend'), tick: 120, value: 0.75, channel: 0 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id);
    const expression = { ...entityBase('cc'), tick: 60, controller: 11, value: 0.7, channel: 0 }; clip.controls[expression.id] = expression; clip.controlOrder.push(expression.id);
    const tuned = await render(); const crop = await render(240); const decoded = decodeWav(sources[0].bytes); const prepared = encodeFloat32Wav(decoded.data, decoded.sampleRate * 2 ** (tuneSemitones / 12));
    await writeFile(sources[0].path, prepared); sources[0].asset.byteLength = prepared.length; sources[0].asset.sha256 = createHash('sha256').update(prepared).digest('hex'); sources[0].asset.sampleRate = decoded.sampleRate * 2 ** (tuneSemitones / 12); delete device.drumRack!.pads[0].tuneSemitones;
    const reference = await render(); expect(tuned.pcm.data.every((channel, c) => channel.every((value, frame) => Math.abs(value - reference.pcm.data[c][frame]) < 2e-7))).toBe(true);
    expect(crop.pcm.data.every((channel, c) => channel.every((value, frame) => value === tuned.pcm.data[c][frame + 6000]))).toBe(true);
  });
  it('retains exact zero/omitted tuning and independent shared-source voices at both tuning limits', async () => {
    const { project, device, notes, sources, render } = await fixture(); const baseline = await render(); device.drumRack!.pads.forEach(pad => { pad.tuneSemitones = 0; }); expect((await render()).pcm.data).toEqual(baseline.pcm.data);
    notes[0].pitch = 0; notes[1].pitch = 127; notes[1].startTick = 0; device.drumRack!.pads = [{ note: 0, assetId: sources[0].asset.id, tuneSemitones: -48 }, { note: 127, assetId: sources[0].asset.id, tuneSemitones: 48, gainDb: -6 }];
    expect((await loadDrumRack(project, device)).sources.size).toBe(1); const together = await render(); const pads = device.drumRack!.pads;
    device.drumRack!.pads = [pads[0]]; const low = await render(); device.drumRack!.pads = [pads[1]]; const high = await render();
    expect(together.pcm.data.every((channel, c) => channel.every((value, frame) => Math.abs(value - (low.pcm.data[c][frame] + high.pcm.data[c][frame])) < 1e-7))).toBe(true);
    expect(together.result.warnings).toEqual([]); expect(high.pcm.data[0].subarray(600).every(value => value === 0)).toBe(true); expect(rms(low.pcm.data[0].subarray(48000, 72000))).toBeGreaterThan(0.1);
  });
  it('round-trips fractional tuning and identical PCM through Save/Pack/Unpack while preserving omission descriptors', async () => {
    const { project, device, sources, render } = await fixture(); device.drumRack!.pads[0].tuneSemitones = 0.25; device.drumRack!.pads[1].tuneSemitones = -12; const expected = await render(); sources.forEach(source => { source.asset.storage = 'managed-cache'; });
    const saved = await saveProjectFolder(project, join(root, 'Tuned-drums.aimuse'), { appVersion: 'test', resolveAssetSource: async asset => sources.find(source => source.asset.id === asset.id)!.path }); expect(saved.warnings).toEqual([]);
    const pack = await packProjectFolder(saved.projectPath, join(root, 'Tuned-drums.aimusepack')); const unpacked = await unpackProjectPack(pack, join(root, 'Tuned-drums-unpacked.aimuse')); await Promise.all(sources.map(source => rm(source.path)));
    const loaded = await readProjectFolder(unpacked); expect(loaded.warnings).toEqual([]); expect(loaded.project.devices[device.id].drumRack).toEqual(device.drumRack);
    const destination = join(root, 'tuned-unpacked.wav'); await renderProjectToWav({ project: loaded.project, destination, endTick: 3840 }); expect(decodeWav(await readFile(destination)).data).toEqual(expected.pcm.data);
    expect(dawProjectXml(loaded.project).omissions.find(value => value.kind === 'drum-rack-instrument')).toMatchObject({ sourceId: device.id, data: { drumRack: device.drumRack } });
  });
  it.each([-49, Infinity])('refuses invalid tuning %s before replacing a destination', async tuneSemitones => {
    const { project, device } = await fixture(); device.drumRack!.pads[0].tuneSemitones = tuneSemitones; const destination = join(root, 'invalid-tuning.wav'); await writeFile(destination, 'preserved');
    await expect(renderProjectToWav({ project, destination })).rejects.toThrow(/invalid Drum Rack settings/); expect(await readFile(destination, 'utf8')).toBe('preserved');
  });

  it('cuts an earlier grouped pad exclusively at a hit in another clip and channel while retaining origin crop agreement', async () => {
    const { project, device, clip, notes, sources, render } = await fixture();
    for (const [index, source] of sources.entries()) {
      const tone = new Float32Array(24000).fill(index ? 0.2 : 0.4); const zero = new Float32Array(tone.length); const bytes = encodeFloat32Wav(index ? [zero, tone] : [tone, zero], 48000); await writeFile(source.path, bytes);
      Object.assign(source.asset, { byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), sampleRate: 48000, durationSamples: tone.length }); source.bytes = bytes;
    }
    device.drumRack!.pads.forEach(pad => { pad.gainDb = 0; }); delete clip.notes[notes[1].id]; clip.noteOrder = [notes[0].id];
    const hit = { ...notes[1], ...entityBase('note'), startTick: 0, channel: 9 }; const second: MidiClip = { ...structuredClone(clip), ...entityBase('clip'), name: 'Later grouped hit', startTick: 96, durationTicks: 960, notes: { [hit.id]: hit }, noteOrder: [hit.id] };
    project.clips[second.id] = second; project.tracks[clip.trackId].clipIds.push(second.id); const before = structuredClone(project); const natural = await render();
    device.drumRack!.pads.forEach(pad => { pad.chokeGroup = 1; }); const grouped = await render(); const crop = await render(48);
    expect(natural.pcm.data[0].subarray(2400, 24000).every(value => value > 0.39)).toBe(true);
    expect(grouped.pcm.data[0].subarray(1, 2400).every(value => value > 0.39)).toBe(true); expect(grouped.pcm.data[0].subarray(2400).every(value => value === 0)).toBe(true);
    expect(grouped.pcm.data[1][2400]).toBe(0); expect(grouped.pcm.data[1].subarray(2401, 26400).every(value => value > 0.19)).toBe(true); expect(grouped.pcm.data[1].subarray(26400).every(value => value === 0)).toBe(true);
    expect(crop.pcm.data.every((channel, c) => channel.every((value, frame) => value === grouped.pcm.data[c][frame + 1200]))).toBe(true); expect(project.clips).toEqual(before.clips); expect(project.assets).toEqual(before.assets);
    for (const source of sources) expect(await readFile(source.path)).toEqual(source.bytes);
  });

  it('preserves exact zero/omitted and separate-group PCM while excluding zero-velocity, zero-probability, unmapped, muted and out-of-cycle triggers', async () => {
    const { project, device, clip, notes, sources, render } = await fixture(); await stereoConstants(sources); device.drumRack!.pads.forEach(pad => { pad.gainDb = 0; }); notes[1].startTick = 96;
    const independent = await render(); device.drumRack!.pads.forEach(pad => { pad.chokeGroup = 0; }); expect((await render()).pcm.data).toEqual(independent.pcm.data);
    device.drumRack!.pads[0].chokeGroup = 1; device.drumRack!.pads[1].chokeGroup = 2; expect((await render()).pcm.data).toEqual(independent.pcm.data);
    delete clip.notes[notes[1].id]; clip.noteOrder = [notes[0].id]; device.drumRack!.pads[1].chokeGroup = 1; const solitary = await render();
    const hit = { ...notes[1], ...entityBase('note'), startTick: 0 }; const later: MidiClip = { ...structuredClone(clip), ...entityBase('clip'), name: 'Ineligible hit', startTick: 96, durationTicks: 960, notes: { [hit.id]: hit }, noteOrder: [hit.id] };
    project.clips[later.id] = later; project.tracks[clip.trackId].clipIds.push(later.id);
    for (const variant of ['zero velocity', 'zero probability', 'unmapped', 'muted', 'clip end', 'loop end'] as const) {
      Object.assign(hit, { pitch: 38, velocity: 1, probability: 1, startTick: 0 }); later.muted = false; later.loopEnabled = false; delete later.loopLengthTicks;
      if (variant === 'zero velocity') hit.velocity = 0; if (variant === 'zero probability') hit.probability = 0; if (variant === 'unmapped') hit.pitch = 99; if (variant === 'muted') later.muted = true;
      if (variant === 'clip end') hit.startTick = later.durationTicks; if (variant === 'loop end') { later.loopEnabled = true; later.loopLengthTicks = 96; hit.startTick = 96; }
      expect((await render()).pcm.data, variant).toEqual(solitary.pcm.data);
    }
  });

  it('uses saved note and clip order for simultaneous pad winners instead of source-table or pad iteration order', async () => {
    const { project, device, clip, notes, sources, render } = await fixture(); await stereoConstants(sources); device.drumRack!.pads.forEach(pad => { pad.gainDb = 0; pad.chokeGroup = 1; }); notes[1].startTick = 0;
    const right = await render(); expect(right.pcm.data[0].every(value => value === 0)).toBe(true); expect(right.pcm.data[1].subarray(1, 24000).every(value => value > 0.19)).toBe(true);
    clip.noteOrder.reverse(); const left = await render(); expect(left.pcm.data[1].every(value => value === 0)).toBe(true); expect(left.pcm.data[0].subarray(1, 24000).every(value => value > 0.39)).toBe(true);
    clip.notes = { [notes[0].id]: notes[0] }; clip.noteOrder = [notes[0].id];
    const later: MidiClip = { ...structuredClone(clip), ...entityBase('clip'), notes: { [notes[1].id]: notes[1] }, noteOrder: [notes[1].id] }; project.clips[later.id] = later; project.tracks[clip.trackId].clipIds.push(later.id);
    expect((await render()).pcm.data).toEqual(right.pcm.data); project.tracks[clip.trackId].clipIds.reverse(); expect((await render()).pcm.data).toEqual(left.pcm.data);
  });

  it('cuts same-pad retrigger tails while retaining the exact later one-shot and its one-frame onset', async () => {
    const { device, notes, render } = await fixture(); notes[1].pitch = 36; notes[1].startTick = 96; const overlapping = await render();
    notes[0].velocity = 0; const laterOnly = await render(); notes[0].velocity = 1; device.drumRack!.pads[0].chokeGroup = 16; const grouped = await render();
    for (const [channel, data] of grouped.pcm.data.entries()) { expect(data.subarray(0, 2400)).toEqual(overlapping.pcm.data[channel].subarray(0, 2400)); expect(data.subarray(2400)).toEqual(laterOnly.pcm.data[channel].subarray(2400)); }
    expect(grouped.pcm.data[0][2400]).toBe(0); expect(rms(overlapping.pcm.data[0].subarray(2401, 7200))).toBeGreaterThan(rms(grouped.pcm.data[0].subarray(2401, 7200)));
  });

  it('keeps choke groups local to each track and still treats a CC-attenuated note as a MIDI trigger', async () => {
    const { project, device, clip, notes, sources, render } = await fixture(); await stereoConstants(sources); device.drumRack!.pads.forEach(pad => { pad.gainDb = 0; pad.chokeGroup = 1; }); delete clip.notes[notes[1].id]; clip.noteOrder = [notes[0].id];
    const track = createTrack('instrument', 'Other rack', '#abcdef'); const other: Device = { ...structuredClone(device), ...entityBase('device'), trackId: track.id }; track.deviceIds = [other.id]; project.devices[other.id] = other; project.tracks[track.id] = track; project.trackOrder.push(track.id);
    const hit = { ...notes[1], ...entityBase('note'), startTick: 0, channel: 9 }; const later: MidiClip = { ...structuredClone(clip), ...entityBase('clip'), trackId: track.id, startTick: 96, durationTicks: 960, notes: { [hit.id]: hit }, noteOrder: [hit.id] }; project.clips[later.id] = later; track.clipIds = [later.id];
    const isolated = await render(); expect(isolated.pcm.data[0].subarray(1, 24000).every(value => value > 0.39)).toBe(true); expect(isolated.pcm.data[1].subarray(2401, 26400).every(value => value > 0.19)).toBe(true);
    track.mute = true; const mutedTrack = await render(); expect(mutedTrack.pcm.data[0]).toEqual(isolated.pcm.data[0]); expect(mutedTrack.pcm.data[1].every(value => value === 0)).toBe(true);
    track.clipIds = []; later.trackId = clip.trackId; project.tracks[clip.trackId].clipIds.push(later.id); const control = { ...entityBase('cc'), tick: 0, channel: 9, controller: 11, value: 0 }; later.controls = { [control.id]: control }; later.controlOrder = [control.id];
    const quietTrigger = await render(); expect(quietTrigger.pcm.data[0].subarray(1, 2400).every(value => value > 0.39)).toBe(true); expect(quietTrigger.pcm.data.every(channel => channel.subarray(2400).every(value => value === 0))).toBe(true);
  });

  it('cuts tuned repeated stereo voices at tempo-mapped hit frames and preserves full-origin crop agreement', async () => {
    const { project, device, clip, notes, sources, render } = await fixture(); await stereoConstants(sources); notes[1].startTick = 96; notes[1].channel = 9; clip.loopEnabled = true; clip.loopLengthTicks = 480;
    Object.assign(device.drumRack!.pads[0], { tuneSemitones: 0.25, gainDb: -3 }); Object.assign(device.drumRack!.pads[1], { tuneSemitones: -12, gainDb: -6 });
    project.tempoEvents[project.tempoOrder[0]].curve = 'linear'; const tempo = { ...entityBase('tempo'), tick: 1920, bpm: 60, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    const before = structuredClone(project); const natural = await render(); const reference = natural.pcm.data.map(channel => channel.slice());
    for (let base = 0; base < 3840; base += 480) reference[0].fill(0, ticksToSamples(project, base + 96), ticksToSamples(project, base + 480));
    device.drumRack!.pads.forEach(pad => { pad.chokeGroup = 1; }); const grouped = await render(); expect(grouped.pcm.data).toEqual(reference);
    const crop = await render(550); const offset = ticksToSamples(project, 550); expect(crop.pcm.data).toEqual(grouped.pcm.data.map(channel => channel.subarray(offset))); expect(project.clips).toEqual(before.clips); expect(project.assets).toEqual(before.assets); for (const source of sources) expect(await readFile(source.path)).toEqual(source.bytes);
  });

  it('round-trips choke groups, tuning, gain and identical cut PCM through Save/Pack/Unpack and the DAWproject descriptor', async () => {
    const { project, device, notes, sources, render } = await fixture(); notes[1].startTick = 96; Object.assign(device.drumRack!.pads[0], { tuneSemitones: 0.25, chokeGroup: 16 }); Object.assign(device.drumRack!.pads[1], { tuneSemitones: -12, chokeGroup: 16 }); const expected = await render(); sources.forEach(source => { source.asset.storage = 'managed-cache'; });
    const saved = await saveProjectFolder(project, join(root, 'Grouped-drums.aimuse'), { appVersion: 'test', resolveAssetSource: async asset => sources.find(source => source.asset.id === asset.id)!.path }); expect(saved.warnings).toEqual([]);
    const pack = await packProjectFolder(saved.projectPath, join(root, 'Grouped-drums.aimusepack')); const unpacked = await unpackProjectPack(pack, join(root, 'Grouped-drums-unpacked.aimuse')); await Promise.all(sources.map(source => rm(source.path)));
    const loaded = await readProjectFolder(unpacked); expect(loaded.warnings).toEqual([]); expect(loaded.project.devices[device.id].drumRack).toEqual(device.drumRack); const destination = join(root, 'grouped-unpacked.wav'); await renderProjectToWav({ project: loaded.project, destination, endTick: 3840 }); expect(decodeWav(await readFile(destination)).data).toEqual(expected.pcm.data);
    expect(dawProjectXml(loaded.project).omissions.find(value => value.kind === 'drum-rack-instrument')).toMatchObject({ sourceId: device.id, data: { drumRack: device.drumRack } });
  });

  it.each([0.5, 17, Infinity])('refuses invalid choke group %s before replacing a destination', async chokeGroup => {
    const { project, device } = await fixture(); device.drumRack!.pads[0].chokeGroup = chokeGroup; const destination = join(root, 'invalid-group.wav'); await writeFile(destination, 'preserved'); await expect(renderProjectToWav({ project, destination })).rejects.toThrow(/invalid Drum Rack settings/); expect(await readFile(destination, 'utf8')).toBe('preserved');
  });

  it('retains fractional probability refusal without rendering a partial choke result over a destination', async () => {
    const { project, device, notes } = await fixture(); device.drumRack!.pads.forEach(pad => { pad.chokeGroup = 1; }); notes[1].probability = 0.5; const destination = join(root, 'fractional-group.wav'); await writeFile(destination, 'preserved'); await expect(renderProjectToWav({ project, destination })).rejects.toThrow('fractional note probability'); expect(await readFile(destination, 'utf8')).toBe('preserved');
  });

});
