import { beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createProject, entityBase, type AIMuseProject, type Device, type MediaAsset, type MidiClip } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { renderProjectToWav } from '../../src/main/project-renderer';
import { encodeFloat32Wav } from '../../src/main/wav';
import { packProjectFolder, readProjectFolder, saveProjectFolder, unpackProjectPack } from '../../src/main/persistence';
import { dawProjectXml } from '../../src/main/dawproject-xml';

describe('Drum Rack layer names preserve PCM and source lifecycle', () => {
  let root: string, sequence = 0, outputSequence = 0;
  beforeAll(async () => { const owner = process.env.AIMUSE_DRUM_LAYER_NAMES_EVIDENCE_DIR; if (!owner) throw new Error('Declare the owned Drum Rack layer-name fixture directory.'); root = owner; await mkdir(root, { recursive: true }); });
  async function fixture() {
    const directory = join(root, 'fixture-' + sequence++); await mkdir(directory); const project = createProject('song'), track = project.tracks[project.trackOrder[0]], sources = [];
    for (const name of ['base', 'layer']) {
      const bytes = encodeFloat32Wav([Float32Array.from({ length: 1024 }, (_, i) => (i % 127) / 512), Float32Array.from({ length: 1024 }, (_, i) => -(i % 71) / 512)], 48000), path = join(directory, name + '.wav'); await writeFile(path, bytes, { flag: 'wx' }); const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name, mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'managed-cache', externalPath: path, sampleRate: 48000, channels: 2, durationSamples: 1024 }; project.assets[asset.id] = asset; sources.push({ asset, path, bytes });
    }
    const device = makeBuiltinDevice(track.id, 'drum-rack'); device.drumRack = { pads: [{ note: 36, assetId: sources[0].asset.id, gainDb: -3, tuneSemitones: 0.25, chokeGroup: 2, velocityLayers: [{ assetId: sources[1].asset.id, lower: 0, upper: 0.5 }, { assetId: sources[1].asset.id, lower: 0.5, upper: 1, gainDb: -6, tuneSemitones: 1.25 }] }, { note: 37, assetId: sources[0].asset.id }] }; project.devices[device.id] = device; track.deviceIds.push(device.id);
    const notes = [0.25, 0.75].map((velocity, index) => ({ ...entityBase('note'), pitch: 36, startTick: index * 240, durationTicks: 960, channel: 0, velocity, releaseVelocity: 0.5, probability: 1 })); const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Layer names', trackId: track.id, startTick: 0, durationTicks: 1920, color: track.color, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: Object.fromEntries(notes.map(note => [note.id, note])), noteOrder: notes.map(note => note.id), controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] }; project.clips[clip.id] = clip; track.clipIds.push(clip.id); return { project, device, sources };
  }
  async function render(project: AIMuseProject) { const destination = join(root, 'output-' + outputSequence++ + '.wav'); await renderProjectToWav({ project, destination, endTick: 1920 }); return readFile(destination); }
  it('keeps names and clear omission bit-identical to unnamed PCM while retaining source bytes and settings', async () => {
    const h = await fixture(), original = await render(h.project); h.device.drumRack!.pads[0].velocityLayers![0].name = '  柔音 <script> & brush  '; h.device.drumRack!.pads[0].velocityLayers![1].name = '  柔音 <script> & brush  '; const before = structuredClone(h.project); expect(await render(h.project)).toEqual(original); expect(h.project).toEqual(before); for (const layer of h.device.drumRack!.pads[0].velocityLayers!) delete layer.name; expect(await render(h.project)).toEqual(original); for (const source of h.sources) expect(await readFile(source.path)).toEqual(source.bytes);
  });
  it('round-trips exact names and omitted siblings through Save/Pack and complete cloned interchange omissions', async () => {
    const h = await fixture(); h.device.drumRack!.pads[0].velocityLayers![1].name = '  明亮 sticks & brush  '; const before = structuredClone(h.project), original = await render(h.project), saved = await saveProjectFolder(h.project, join(root, 'saved'), { appVersion: 'fixture', resolveAssetSource: async asset => asset.externalPath }), loaded = await readProjectFolder(saved.projectPath); expect(loaded.project.devices[h.device.id].drumRack).toEqual(h.device.drumRack); expect(Object.hasOwn(loaded.project.devices[h.device.id].drumRack!.pads[0].velocityLayers![0], 'name')).toBe(false); expect(await render(loaded.project)).toEqual(original);
    const packed = await packProjectFolder(saved.projectPath, join(root, 'layer-names.aimusepack')), unpacked = await unpackProjectPack(packed, join(root, 'unpacked')), restored = await readProjectFolder(unpacked); expect(restored.project.devices[h.device.id].drumRack).toEqual(h.device.drumRack); expect(await render(restored.project)).toEqual(original); for (const source of h.sources) expect(await readFile(join(unpacked, restored.project.assets[source.asset.id].relativePath!))).toEqual(source.bytes);
    const omission = dawProjectXml(h.project).omissions.find(item => item.kind === 'device' && item.sourceId === h.device.id)!; expect(omission.data).toEqual(h.device); (omission.data as Device).drumRack!.pads[0].velocityLayers![1].name = 'Changed clone'; expect(h.project).toEqual(before);
  });
});
