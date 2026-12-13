import { beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createProject, entityBase, ticksToSamples, type AutomationLane, type Device, type MediaAsset, type MidiClip } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { loadDrumRack } from '../../src/main/drum-rack-renderer';
import { renderProjectToWav } from '../../src/main/project-renderer';
import { packProjectFolder, readProjectFolder, saveProjectFolder, unpackProjectPack } from '../../src/main/persistence';
import { dawProjectXml } from '../../src/main/dawproject-xml';

function close(actual: Float32Array[], expected: Float32Array[]) { expect(actual).toHaveLength(expected.length); for (let c = 0; c < actual.length; c++) { expect(actual[c].length).toBe(expected[c].length); let error = 0; for (let i = 0; i < actual[c].length; i++) error = Math.max(error, Math.abs(actual[c][i] - expected[c][i])); expect(error).toBeLessThan(3e-7); } }

describe('Drum Rack velocity layer shared WAV rendering', () => {
  let root: string, fixtureNumber = 0, outputNumber = 0;
  beforeAll(async () => { root = process.env.AIMUSE_VELOCITY_LAYER_EVIDENCE_DIR ?? await mkdtemp(join(tmpdir(), 'aimuse-drum-layers-')); await mkdir(root, { recursive: true }); });
  async function fixture() {
    const project = createProject('song'), track = project.tracks[project.trackOrder[0]], directory = join(root, 'fixture-' + fixtureNumber++); await mkdir(directory);
    const sources = [];
    for (const [name, left, right] of [['base', 0.4, 0], ['soft', 0, 0.2], ['hard', 0.3, -0.3]] as const) {
      const pcm = [new Float32Array(24000).fill(left), new Float32Array(24000).fill(right)]; const bytes = encodeFloat32Wav(pcm, 48000), path = join(directory, name + '.wav'); await writeFile(path, bytes);
      const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: name + '.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked', externalPath: path, sampleRate: 48000, channels: 2, durationSamples: 24000 }; project.assets[asset.id] = asset; sources.push({ asset, path, bytes, pcm });
    }
    const device = makeBuiltinDevice(track.id, 'drum-rack'); device.drumRack = { pads: [{ note: 36, assetId: sources[0].asset.id, velocityLayers: [{ assetId: sources[2].asset.id, lower: 0.5, upper: 0.8 }, { assetId: sources[1].asset.id, lower: 0, upper: 0.5 }] }] }; project.devices[device.id] = device; track.deviceIds.push(device.id);
    const note = { ...entityBase('note'), pitch: 36, startTick: 0, durationTicks: 1, channel: 0, velocity: 0.25, releaseVelocity: 0.5, probability: 1 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Velocity layer phrase', trackId: track.id, startTick: 0, durationTicks: 2400, color: track.color, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] }; project.clips[clip.id] = clip; track.clipIds.push(clip.id);
    return { project, track, device, pad: device.drumRack.pads[0], clip, note, sources };
  }
  async function render(project: ReturnType<typeof createProject>, startTick = 0) { const destination = join(root, 'voice-' + outputNumber++ + '.wav'); await renderProjectToWav({ project, destination, startTick, endTick: 2400 }); return decodeWav(await readFile(destination)).data; }
  it('selects touching velocity bands and gaps against independent stereo source/amplitude signatures', async () => {
    const { project, pad, note, sources } = await fixture(); const before = structuredClone(project);
    for (const [velocity, source] of [[0.25, 1], [0.5 - 1e-12, 1], [0.5, 2], [0.8 - 1e-12, 2], [0.8, 0], [0.85, 0], [1, 0]] as const) { note.velocity = velocity; const audio = await render(project); for (let c = 0; c < 2; c++) expect(audio[c][100]).toBe(Math.fround(sources[source].pcm[c][100] * velocity)); }
    pad.velocityLayers!.push({ assetId: sources[2].asset.id, lower: 0.9, upper: 1 }); note.velocity = 1; const final = await render(project); expect(final[0][100]).toBe(sources[2].pcm[0][100]); expect(final[1][100]).toBe(sources[2].pcm[1][100]); expect(project.assets).toEqual(before.assets);
    note.velocity = 0; expect((await render(project)).every(channel => channel.every(value => value === 0))).toBe(true);
  });
  it('uses authored velocity before rack/pad/controller attenuation and never reselects the voice after later controls', async () => {
    const { project, device, pad, clip, note, sources } = await fixture(); note.velocity = 0.75; pad.gainDb = -3;
    const volume = { ...entityBase('cc'), tick: 0, controller: 7, value: 0.1, channel: 0 }, expression = { ...entityBase('cc'), tick: 240, controller: 11, value: 0.2, channel: 0 }; clip.controls = { [volume.id]: volume, [expression.id]: expression }; clip.controlOrder = [volume.id, expression.id];
    const descriptor = device.parameters.gain, points = [[0, 0], [480, -6]].map(([tick, gain]) => ({ ...entityBase('point'), tick, value: (gain - descriptor.min) / (descriptor.max - descriptor.min), curve: 'hold' as const }));
    const lane: AutomationLane = { ...entityBase('lane'), trackId: device.trackId, target: { kind: 'device', deviceId: device.id, parameterId: 'gain' }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false }; project.automationLanes[lane.id] = lane; project.tracks[device.trackId].automationLaneIds.push(lane.id);
    const audio = await render(project); for (const [frame, rackGain, expressionValue] of [[100, 0, 1], [7000, 0, 0.2], [13000, -6, 0.2]] as const) for (let c = 0; c < 2; c++) expect(audio[c][frame]).toBeCloseTo(Math.fround(sources[2].pcm[c][frame] * 0.75 * 0.1 * expressionValue * 10 ** ((rackGain - 3) / 20)), 7);
    expect(audio[0][13000]).toBeGreaterThan(0); expect(audio[1][13000]).toBeLessThan(0);
  });
  it('preserves exact legacy/empty/shared-source PCM and decodes repeated layer/base assets only once', async () => {
    const { project, device, pad, note, sources } = await fixture(); delete pad.velocityLayers; const before = structuredClone(project), legacy = await render(project); expect(project).toEqual(before);
    pad.velocityLayers = []; expect(await render(project)).toEqual(legacy); pad.velocityLayers = [{ assetId: sources[0].asset.id, lower: 0, upper: 0.5 }, { assetId: sources[0].asset.id, lower: 0.5, upper: 1 }]; expect((await loadDrumRack(project, device)).sources.size).toBe(1); expect(await render(project)).toEqual(legacy); note.velocity = 1; const layered = await render(project); delete pad.velocityLayers; expect(await render(project)).toEqual(layered);
  });
  it('keeps source selection and PCM independent of layer array order through simultaneous sources', async () => {
    const { project, pad, clip, note } = await fixture(); const other = { ...note, ...entityBase('note'), velocity: 0.75 }, base = { ...note, ...entityBase('note'), velocity: 0.85 }; clip.notes[other.id] = other; clip.notes[base.id] = base; clip.noteOrder.push(other.id, base.id); const audio = await render(project); pad.velocityLayers!.reverse(); expect(await render(project)).toEqual(audio);
  });
  it('retains gain/tuning, tempo/cycle/bend/overlap timing and crop preroll against separately assigned one-voice sources', async () => {
    const { project, device, pad, clip, note, sources } = await fixture(); pad.gainDb = -6; pad.tuneSemitones = 0.125; clip.startTick = 120; clip.durationTicks = 2160; clip.loopEnabled = true; clip.loopLengthTicks = 720;
    const other = { ...note, ...entityBase('note'), startTick: 143, velocity: 0.75, channel: 1 }, base = { ...note, ...entityBase('note'), startTick: 240, velocity: 0.85 }; clip.notes[other.id] = other; clip.notes[base.id] = base; clip.noteOrder.push(other.id, base.id); const bend = { ...entityBase('bend'), tick: 240, value: 0.5, channel: 1 }; clip.pitchBends[bend.id] = bend; clip.pitchBendOrder.push(bend.id);
    project.tempoEvents[project.tempoOrder[0]].curve = 'linear'; const tempo = { ...entityBase('tempo'), tick: 1200, bpm: 90, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    const expected = [new Float32Array(ticksToSamples(project, 2400)), new Float32Array(ticksToSamples(project, 2400))];
    for (const [hit, source] of [[note, 1], [other, 2], [base, 0]] as const) { const independent = structuredClone(project), mapped = independent.clips[clip.id] as MidiClip; mapped.notes = { [hit.id]: structuredClone(hit) }; mapped.noteOrder = [hit.id]; independent.devices[device.id].drumRack!.pads[0] = { ...pad, assetId: sources[source].asset.id }; delete independent.devices[device.id].drumRack!.pads[0].velocityLayers; const voice = await render(independent); for (let c = 0; c < 2; c++) for (let i = 0; i < expected[c].length; i++) expected[c][i] += voice[c][i]; }
    const actual = await render(project); close(actual, expected); expect(await render(project, 719)).toEqual(actual.map(channel => channel.slice(ticksToSamples(project, 719))));
  });
  it('preserves choke timing across layer hits and does not choke or sound a zero-velocity hit', async () => {
    const { project, pad, clip, note, sources } = await fixture(); pad.chokeGroup = 2; const hard = { ...note, ...entityBase('note'), startTick: 240, velocity: 0.75 }, zero = { ...note, ...entityBase('note'), startTick: 480, velocity: 0 }; clip.notes[hard.id] = hard; clip.notes[zero.id] = zero; clip.noteOrder.push(hard.id, zero.id);
    const audio = await render(project), cut = ticksToSamples(project, 240); expect(audio[0][cut - 1]).toBe(0); expect(audio[1][cut - 1]).toBe(Math.fround(sources[1].pcm[1][0] * 0.25)); expect(audio[0][cut + 2]).toBe(Math.fround(sources[2].pcm[0][0] * 0.75)); expect(audio[1][13000]).toBe(Math.fround(sources[2].pcm[1][0] * 0.75)); expect(audio[0].subarray(cut + 24000).every(value => value === 0)).toBe(true);
  });
  it('validates every configured unused layer and base without falling back or replacing output', async () => {
    const { project, device, pad, note, sources } = await fixture(); note.velocity = 0.85; const destination = join(root, 'unused-source-retained.wav'); await writeFile(destination, 'retained'); const original = sources[1].asset.sha256; sources[1].asset.sha256 = 'b'.repeat(64);
    await expect(renderProjectToWav({ project, destination, endTick: 2400 })).rejects.toThrow(/soft\.wav/); expect(await readFile(destination, 'utf8')).toBe('retained'); sources[1].asset.sha256 = original;
    pad.velocityLayers = [{ assetId: sources[1].asset.id, lower: 0, upper: 1 }]; const baseHash = sources[0].asset.sha256; sources[0].asset.sha256 = 'b'.repeat(64); await expect(loadDrumRack(project, device)).rejects.toThrow(/base\.wav/); sources[0].asset.sha256 = baseHash;
    pad.velocityLayers = [{ assetId: sources[1].asset.id, lower: 0, upper: 0.5 }, { assetId: 'missing', lower: 0.5, upper: 0.7 }]; await expect(renderProjectToWav({ project, destination, endTick: 2400 })).rejects.toThrow('invalid audio media'); expect(await readFile(destination, 'utf8')).toBe('retained');
  });
  it('applies the combined distinct WAV-byte cap to unused layers while counting shared assets once', async () => {
    const { project, device, sources } = await fixture(); sources[1].asset.byteLength = 256 * 1024 * 1024; await expect(loadDrumRack(project, device)).rejects.toThrow('combined 256 MiB'); sources[1].asset.byteLength = sources[1].bytes.length; expect((await loadDrumRack(project, device)).sources.size).toBe(3);
  });
  it.each(['overlap', 'empty-band', 'too-many', 'non-audio'] as const)('rejects %s layer configuration without partial output', async variant => {
    const { project, pad, sources } = await fixture(); const destination = join(root, 'invalid-' + variant + '.wav'); await writeFile(destination, 'retained');
    if (variant === 'overlap') pad.velocityLayers!.push({ assetId: sources[0].asset.id, lower: 0.2, upper: 0.6 }); if (variant === 'empty-band') pad.velocityLayers![0].upper = 0.5; if (variant === 'too-many') pad.velocityLayers = Array.from({ length: 9 }, (_, i) => ({ assetId: sources[0].asset.id, lower: i / 9, upper: (i + 1) / 9 })); if (variant === 'non-audio') sources[1].asset.kind = 'midi'; const before = structuredClone(project);
    await expect(renderProjectToWav({ project, destination, endTick: 2400 })).rejects.toThrow(); expect(await readFile(destination, 'utf8')).toBe('retained'); expect(project).toEqual(before);
  });
  it('retains configured untriggered source bytes/settings through Save/Pack/Unpack and complete interchange omission', async () => {
    const { project, device, note } = await fixture(); note.velocity = 0.85; const before = structuredClone(project), audio = await render(project); const saved = await saveProjectFolder(project, join(root, 'Saved velocity rack'), { appVersion: 'test' }); const loaded = await readProjectFolder(saved.projectPath); expect(loaded.project.devices[device.id].drumRack).toEqual(device.drumRack); expect(await render(loaded.project)).toEqual(audio); expect((await loadDrumRack(loaded.project, loaded.project.devices[device.id])).sources.size).toBe(3);
    const pack = await packProjectFolder(saved.projectPath, join(root, 'velocity-rack.aimusepack')), unpacked = await unpackProjectPack(pack, join(root, 'unpacked')); const restored = await readProjectFolder(unpacked); expect(restored.project.devices[device.id].drumRack).toEqual(device.drumRack); expect(await render(restored.project)).toEqual(audio); expect((await loadDrumRack(restored.project, restored.project.devices[device.id])).sources.size).toBe(3);
    const report = dawProjectXml(project), omission = report.omissions.find(item => item.kind === 'device' && item.sourceId === device.id)!; expect(omission.data).toEqual(device); (omission.data as Device).drumRack!.pads[0].velocityLayers![0].upper = 0.7; expect(project).toEqual(before);
  });
});
