import { expectSameBytes } from '../fixtures/exact-audio';
import { beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyProjectTransaction, createProject, entityBase, type AutomationLane, type DrumRackVelocityLayer, type MediaAsset, type MidiClip } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
import { loadDrumRack, renderDrumRackClip } from '../../src/main/drum-rack-renderer';
import { renderProjectToWav, RENDER_CACHE_VERSION } from '../../src/main/project-renderer';
import { playbackCacheKey } from '../../src/main/playback-cache-key';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { packProjectFolder, readProjectFolder, saveProjectFolder, unpackProjectPack } from '../../src/main/persistence';

describe('Drum Rack static layer Level/Tune PCM and persistence', () => {
  let root: string, serial = 0, output = 0;
  beforeAll(async () => { root = process.env.AIMUSE_DRUM_LAYER_LEVEL_EVIDENCE_DIR ?? await mkdtemp(join(tmpdir(), 'aimuse-drum-layer-level-')); await mkdir(root, { recursive: true }); });
  async function fixture() {
    const directory = join(root, 'fixture-' + serial++); await mkdir(directory);
    const project = createProject('song'), track = project.tracks[project.trackOrder[0]];
    const sources = [];
    for (const [name, rate] of [['constant', 48000], ['shaped', 44100]] as const) {
      const pcm = Array.from({ length: 2 }, (_, channel) => Float32Array.from({ length: 8192 }, (_, frame) => name === 'constant' ? channel ? -0.1 : 0.2 : channel ? Math.sin(frame * 0.027) * 0.125 : 0.05 + frame / 8192 * 0.2));
      const bytes = encodeFloat32Wav(pcm, rate), path = join(directory, name + '.wav'); await writeFile(path, bytes);
      const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: name + '.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked', externalPath: path, sampleRate: rate, channels: 2, durationSamples: 8192 };
      project.assets[asset.id] = asset; sources.push({ asset, bytes, path, pcm });
    }
    const device = makeBuiltinDevice(track.id, 'drum-rack'); device.drumRack = { pads: [{ note: 36, assetId: sources[0].asset.id, gainDb: -3, tuneSemitones: 0, velocityLayers: [{ assetId: sources[1].asset.id, lower: 0, upper: 0.5 }, { assetId: sources[1].asset.id, lower: 0.5, upper: 0.8 }] }] };
    project.devices[device.id] = device; track.deviceIds.push(device.id);
    const note = { ...entityBase('note'), pitch: 36, startTick: 0, durationTicks: 1, channel: 0, velocity: 0.25, releaseVelocity: 0.5, probability: 1 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Layer adjustment fixture', trackId: track.id, startTick: 0, durationTicks: 2400, color: track.color, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    project.clips[clip.id] = clip; track.clipIds.push(clip.id);
    return { project, track, device, pad: device.drumRack.pads[0], layer: device.drumRack.pads[0].velocityLayers![0], clip, note, sources, directory };
  }
  async function render(project: ReturnType<typeof createProject>, startTick = 0) {
    const destination = join(root, 'output-' + output++ + '.wav'); await renderProjectToWav({ project, destination, startTick, endTick: 2400 });
    const bytes = await readFile(destination); return { bytes, data: decodeWav(bytes).data };
  }
  function flat(project: ReturnType<typeof createProject>, deviceId: string, layer: DrumRackVelocityLayer) {
    const expected = structuredClone(project), pad = expected.devices[deviceId].drumRack!.pads[0];
    pad.assetId = layer.assetId; pad.gainDb = (pad.gainDb ?? 0) + (layer.gainDb ?? 0); pad.tuneSemitones = (pad.tuneSemitones ?? 0) + (layer.tuneSemitones ?? 0); delete pad.velocityLayers;
    return expected;
  }
  it('preserves exact omitted/explicit-zero/reset PCM and leaves uncovered base voices unchanged', async () => {
    const h = await fixture(), old = await render(h.project); Object.assign(h.layer, { gainDb: 0, tuneSemitones: 0 }); expectSameBytes((await render(h.project)).bytes, old.bytes);
    Object.assign(h.layer, { gainDb: -6, tuneSemitones: 2.25 }); expect((await render(h.project)).bytes).not.toEqual(old.bytes);
    delete h.layer.gainDb; delete h.layer.tuneSemitones; expectSameBytes((await render(h.project)).bytes, old.bytes);
    h.note.velocity = 0.9; const base = await render(h.project); Object.assign(h.layer, { gainDb: 12, tuneSemitones: 48 }); expectSameBytes((await render(h.project)).bytes, base.bytes);
  });
  it('combines fractional layer adjustments with pad settings through the unchanged base voice path at a mixed rate', async () => {
    const h = await fixture(); h.pad.tuneSemitones = -0.5; Object.assign(h.layer, { gainDb: -5.125, tuneSemitones: 2.375 });
    const before = structuredClone(h.project); expectSameBytes((await render(h.project)).bytes, (await render(flat(h.project, h.device.id, h.layer))).bytes); expect(h.project).toEqual(before);
    expectSameBytes((await readFile(h.sources[1].path)), h.sources[1].bytes);
  });
  it('keeps separate adjustments when touching bands share a WAV ID', async () => {
    const h = await fixture(); h.layer.assetId = h.sources[0].asset.id; h.pad.velocityLayers![1].assetId = h.sources[0].asset.id; h.pad.gainDb = 0;
    Object.assign(h.layer, { gainDb: 0, tuneSemitones: 0 }); Object.assign(h.pad.velocityLayers![1], { gainDb: -6, tuneSemitones: 12 });
    const second = { ...h.note, ...entityBase('note'), startTick: 480, velocity: 0.5 }; h.clip.notes[second.id] = second; h.clip.noteOrder.push(second.id);
    const actual = await render(h.project); expect(actual.data[0][100]).toBe(Math.fround(0.2 * 0.25)); expect(actual.data[0][12100]).toBeCloseTo(Math.fround(0.2 * 0.5 * 10 ** (-6 / 20)), 7);
    expect(actual.data[0][16400]).toBe(0); expect(actual.data[0][7000]).toBeGreaterThan(0);
  });
  it('adds layer/pad gain to rack automation and retains pre-controller source selection', async () => {
    const h = await fixture(); h.layer.assetId = h.sources[0].asset.id; Object.assign(h.layer, { gainDb: -6 }); h.device.parameters.gain.value = -2;
    const controls = [[0, 7, 0.4], [240, 11, 0.2]].map(([tick, controller, value]) => ({ ...entityBase('cc'), tick, controller, value, channel: 0 })); h.clip.controls = Object.fromEntries(controls.map(c => [c.id, c])); h.clip.controlOrder = controls.map(c => c.id);
    const descriptor = h.device.parameters.gain, points = [[0, -3], [240, -9]].map(([tick, gain]) => ({ ...entityBase('point'), tick, value: (gain - descriptor.min) / (descriptor.max - descriptor.min), curve: 'hold' as const }));
    const lane: AutomationLane = { ...entityBase('lane'), trackId: h.track.id, target: { kind: 'device', deviceId: h.device.id, parameterId: 'gain' }, points: Object.fromEntries(points.map(p => [p.id, p])), pointOrder: points.map(p => p.id), armed: false, visible: false }; h.project.automationLanes[lane.id] = lane; h.track.automationLaneIds.push(lane.id);
    const actual = await render(h.project); for (const [frame, rack, expression] of [[100, -3, 1], [7000, -9, 0.2]]) expect(actual.data[0][frame]).toBeCloseTo(Math.fround(0.2 * 0.25 * 0.4 * expression * 10 ** ((rack - 3 - 6) / 20)), 7);
    expectSameBytes(actual.bytes, (await render(flat(h.project, h.device.id, h.layer))).bytes);
    lane.points[points[0].id].tick = 120; delete lane.points[points[1].id]; lane.pointOrder = [points[0].id];
    expectSameBytes((await render(h.project)).bytes, (await render(flat(h.project, h.device.id, h.layer))).bytes);
  });
  it.each([-48, 48, 0.125])('keeps inclusive/fractional layer tuning %s finite and identical to the existing tuned base path', async tuneSemitones => {
    const h = await fixture(); h.pad.gainDb = 0; Object.assign(h.layer, { tuneSemitones, gainDb: tuneSemitones < 0 ? -48 : 12 }); const actual = await render(h.project);
    expect(actual.data.every(channel => channel.every(Number.isFinite))).toBe(true); expectSameBytes(actual.bytes, (await render(flat(h.project, h.device.id, h.layer))).bytes);
  });
  it('keeps note-off independent, tuning EOF, bend, clip loops and cropped source position on the existing voice path', async () => {
    const h = await fixture(); Object.assign(h.layer, { tuneSemitones: 12, gainDb: -3 }); h.clip.loopEnabled = true; h.clip.loopLengthTicks = 480;
    const bend = { ...entityBase('bend'), tick: 120, channel: 0, value: 0.5 }; h.clip.pitchBends[bend.id] = bend; h.clip.pitchBendOrder.push(bend.id);
    expectSameBytes((await render(h.project)).bytes, (await render(flat(h.project, h.device.id, h.layer))).bytes);
    expectSameBytes((await render(h.project, 120)).bytes, (await render(flat(h.project, h.device.id, h.layer), 120)).bytes);
    const actual = await render(h.project); expect(actual.data[0][1000]).not.toBe(0); expect(actual.data[0][9000]).toBe(0); expect(actual.data[0][12100]).not.toBe(0);
  });
  it('retains track-local cross-clip choke cuts with different layer adjustments', async () => {
    const h = await fixture(); h.pad.chokeGroup = 2; Object.assign(h.layer, { gainDb: -6, tuneSemitones: -12 });
    const later = structuredClone(h.clip); later.id = entityBase('clip').id; later.startTick = 240; later.notes = { [h.note.id]: { ...h.note, velocity: 0.75 } }; h.project.clips[later.id] = later; h.track.clipIds.push(later.id);
    Object.assign(h.pad.velocityLayers![1], { gainDb: -3, tuneSemitones: 12 });
    const both = await render(h.project), first = structuredClone(h.project), second = structuredClone(h.project); first.clips[later.id].muted = true; second.clips[h.clip.id].muted = true;
    const a = await render(first), b = await render(second); for (let channel = 0; channel < 2; channel++) { expectSameBytes(both.data[channel].slice(0, 6000), a.data[channel].slice(0, 6000)); expectSameBytes(both.data[channel].slice(6000), b.data[channel].slice(6000)); }
  });
  it('rejects an unused invalid layer/sum before WAV reads rather than falling back', async () => {
    const h = await fixture(); h.project.assets[h.sources[0].asset.id].externalPath = join(h.directory, 'does-not-exist.wav');
    h.pad.tuneSemitones = 1; h.pad.velocityLayers![1].tuneSemitones = 48; await expect(loadDrumRack(h.project, h.device)).rejects.toThrow(/invalid Drum Rack settings/);
    h.pad.tuneSemitones = 0; h.pad.velocityLayers![1].tuneSemitones = 0; h.pad.velocityLayers![1].gainDb = Infinity; await expect(loadDrumRack(h.project, h.device)).rejects.toThrow(/invalid Drum Rack settings/);
  });
  it('validates every manually supplied bank pad/layer before modifying PCM', async () => {
    const h = await fixture(), data: [Float32Array, Float32Array] = [new Float32Array(100).fill(0.125), new Float32Array(100).fill(-0.25)], before = data.map(c => new Float32Array(c));
    h.pad.velocityLayers![1].gainDb = NaN;
    expect(() => renderDrumRackClip(h.project, h.clip, data, h.device, { pads: h.device.drumRack!.pads, sources: new Map() }, () => 1, new Set())).toThrow(/invalid Drum Rack settings/); expect(data).toEqual(before);
  });
  it('persists and packs adjustments while keeping omitted siblings and original media bytes', async () => {
    const h = await fixture(); Object.assign(h.layer, { gainDb: -4.25, tuneSemitones: 1.875 }); const saved = join(h.directory, 'saved.aimuse'), packed = join(h.directory, 'saved.aimusepack'), unpacked = join(h.directory, 'unpacked.aimuse');
    const save = await saveProjectFolder(h.project, saved, { appVersion: 'test' }); const project = (await readProjectFolder(save.projectPath)).project; expect(project.devices[h.device.id].drumRack).toEqual(h.device.drumRack);
    const pack = await packProjectFolder(save.projectPath, packed), folder = await unpackProjectPack(pack, unpacked); const restored = (await readProjectFolder(folder)).project; expect(restored.devices[h.device.id].drumRack).toEqual(h.device.drumRack);
    expect(restored.devices[h.device.id].drumRack!.pads[0].velocityLayers![1].gainDb).toBeUndefined(); expectSameBytes((await render(restored)).bytes, (await render(h.project)).bytes);
    for (const source of h.sources) expectSameBytes(await readFile(source.path), source.bytes);
  });
  it('invalidates the real canonical cache subject for authored adjustments and reset', async () => {
    const h = await fixture(), old = playbackCacheKey(h.project, RENDER_CACHE_VERSION); expect(RENDER_CACHE_VERSION).toBe('audio-contract-v56-sampler-zone-gain');
    const rack = { pads: [{ ...h.pad, velocityLayers: [{ ...h.layer, gainDb: -3.25, tuneSemitones: 0.375 }, h.pad.velocityLayers![1]] }] };
    const updated = applyProjectTransaction(h.project, transaction(h.project, 'Layer level/tune', [{ kind: 'device.update', deviceId: h.device.id, expectedRevision: h.device.revision, changes: { drumRack: rack } }])).project;
    const changed = playbackCacheKey(updated, RENDER_CACHE_VERSION); expect(changed).not.toBe(old);
    const reset = applyProjectTransaction(updated, transaction(updated, 'Layer reset', [{ kind: 'device.update', deviceId: h.device.id, expectedRevision: 1, changes: { drumRack: h.device.drumRack } }])).project;
    expect(playbackCacheKey(reset, RENDER_CACHE_VERSION)).not.toBe(changed); expectSameBytes((await render(reset)).bytes, (await render(h.project)).bytes);
  });
});
