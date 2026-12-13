import { beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createProject, entityBase, type AIMuseProject, type Device, type MediaAsset, type MidiClip } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { renderProjectToWav } from '../../src/main/project-renderer';
import { encodeFloat32Wav } from '../../src/main/wav';
import { packProjectFolder, readProjectFolder, saveProjectFolder, unpackProjectPack } from '../../src/main/persistence';
import { dawProjectXml } from '../../src/main/dawproject-xml';

describe('Sampler zone names preserve PCM and media lifecycle', () => {
  let root: string, sequence = 0, outputSequence = 0;
  beforeAll(async () => { root = process.env.AIMUSE_SAMPLER_ZONE_NAMES_EVIDENCE_DIR ?? await mkdtemp(join(tmpdir(), 'aimuse-zone-names-')); await mkdir(root, { recursive: true }); });
  async function fixture() {
    const directory = join(root, 'fixture-' + sequence++); await mkdir(directory); const project = createProject('song'), track = project.tracks[project.trackOrder[0]], sources = [];
    for (const name of ['base', 'zone']) {
      const bytes = encodeFloat32Wav([Float32Array.from({ length: 1024 }, (_, i) => (i % 127) / 512), Float32Array.from({ length: 1024 }, (_, i) => -(i % 71) / 512)], 48000), path = join(directory, name + '.wav'); await writeFile(path, bytes, { flag: 'wx' }); const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name, mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'managed-cache', externalPath: path, sampleRate: 48000, channels: 2, durationSamples: 1024 }; project.assets[asset.id] = asset; sources.push({ asset, path, bytes });
    }
    const device = makeBuiltinDevice(track.id, 'sampler'); device.parameters.attack.value = 0; device.sampler = { assetId: sources[0].asset.id, rootNote: 60, keyZones: [{ assetId: sources[1].asset.id, rootNote: 60, lowerKey: 60, upperKey: 60, upperVelocity: 0.5 }, { assetId: sources[1].asset.id, rootNote: 60, lowerKey: 60, upperKey: 60, lowerVelocity: 0.5, sourceStartSample: 128, sourceDurationSamples: 256, reverse: true, loopEnabled: true, loopCrossfadeSamples: 64, gainDb: -3, tuneSemitones: 0.25 }] }; project.devices[device.id] = device; track.deviceIds.push(device.id);
    const note = { ...entityBase('note'), pitch: 60, startTick: 0, durationTicks: 960, channel: 0, velocity: 0.75, releaseVelocity: 0.5, probability: 1 }; const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Zone names', trackId: track.id, startTick: 0, durationTicks: 1920, color: track.color, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] }; project.clips[clip.id] = clip; track.clipIds.push(clip.id); return { project, device, sources };
  }
  async function render(project: AIMuseProject) { const destination = join(root, 'output-' + outputSequence++ + '.wav'); await renderProjectToWav({ project, destination, endTick: 1920 }); return readFile(destination); }
  it('keeps named and cleared zones bit-identical to unnamed PCM and preserves original source bytes/state', async () => {
    const h = await fixture(), original = await render(h.project); h.device.sampler!.keyZones![0].name = '  柔音 <script> & low  '; h.device.sampler!.keyZones![1].name = '  柔音 <script> & low  '; const before = structuredClone(h.project); expect(await render(h.project)).toEqual(original); expect(h.project).toEqual(before);
    for (const zone of h.device.sampler!.keyZones!) delete zone.name; expect(await render(h.project)).toEqual(original); for (const source of h.sources) expect(await readFile(source.path)).toEqual(source.bytes);
  });
  it('round-trips exact names and omitted siblings through Save/Pack and complete cloned interchange omissions', async () => {
    const h = await fixture(); h.device.sampler!.keyZones![1].name = '  明亮 strings & brass  '; const before = structuredClone(h.project), original = await render(h.project), saved = await saveProjectFolder(h.project, join(root, 'saved'), { appVersion: 'fixture', resolveAssetSource: async asset => asset.externalPath }), loaded = await readProjectFolder(saved.projectPath); expect(loaded.project.devices[h.device.id].sampler).toEqual(h.device.sampler); expect(Object.hasOwn(loaded.project.devices[h.device.id].sampler!.keyZones![0], 'name')).toBe(false); expect(await render(loaded.project)).toEqual(original);
    const packed = await packProjectFolder(saved.projectPath, join(root, 'zone-names.aimusepack')), unpacked = await unpackProjectPack(packed, join(root, 'unpacked')), restored = await readProjectFolder(unpacked); expect(restored.project.devices[h.device.id].sampler).toEqual(h.device.sampler); expect(await render(restored.project)).toEqual(original); for (const source of h.sources) expect(await readFile(join(unpacked, restored.project.assets[source.asset.id].relativePath!))).toEqual(source.bytes);
    const omission = dawProjectXml(h.project).omissions.find(item => item.kind === 'device' && item.sourceId === h.device.id)!; expect(omission.data).toEqual(h.device); (omission.data as Device).sampler!.keyZones![1].name = 'Changed clone'; expect(h.project).toEqual(before);
  });
});
