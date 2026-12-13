import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HUMAN_ACTOR, applyHistoryPatches, applyProjectTransaction, createId, createProject, entityBase, nowIso, validateProject, validateProjectIntegrity, validateTransaction, type MediaAsset } from '@aimuse/core';
import { inspectVerifiedWavStream, inspectWav } from '../../src/main/wav-inspection';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { MediaManager } from '../../src/main/media-manager';
import { ProjectService } from '../../src/main/project-service';
import { RecoveryJournal } from '../../src/main/journal';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { packProjectFolder, readProjectFolder, saveProjectFolder, unpackProjectPack } from '../../src/main/persistence';

const data = [Float32Array.of(0, 0.1, -0.2, 0.3, -0.4, 0.5, -0.6, 0.7), Float32Array.of(0.7, -0.6, 0.5, -0.4, 0.3, -0.2, 0.1, 0)];
function sampleChunk(changes: { count?: number; type?: number; start?: number; end?: number; fraction?: number; playCount?: number; bytes?: number } = {}) {
  // Independent smpl fixture: nine header DWORDs, then six loop DWORDs.
  const payload = Buffer.alloc(60); payload.writeUInt32LE(changes.count ?? 1, 28); payload.writeUInt32LE(1, 36);
  payload.writeUInt32LE(changes.type ?? 0, 40); payload.writeUInt32LE(changes.start ?? 2, 44); payload.writeUInt32LE(changes.end ?? 5, 48); payload.writeUInt32LE(changes.fraction ?? 0, 52); payload.writeUInt32LE(changes.playCount ?? 0, 56);
  const size = changes.bytes ?? payload.length; const chunk = Buffer.alloc(8 + size + size % 2); chunk.write('smpl'); chunk.writeUInt32LE(size, 4); payload.copy(chunk, 8, 0, size); return chunk;
}
function fixture(chunk = sampleChunk(), beforeFormat = false) {
  const original = encodeFloat32Wav(data, 48000, false); const at = beforeFormat ? 12 : original.length;
  const bytes = Buffer.concat([original.subarray(0, at), chunk, original.subarray(at)]); bytes.writeUInt32LE(bytes.length - 8, 4); return bytes;
}
function identity(bytes: Buffer) { return { byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }; }
async function* pieces(bytes: Buffer, size: number) { for (let offset = 0; offset < bytes.length; offset += size) yield bytes.subarray(offset, offset + size); }

let root: string | undefined; let audio: AudioEngineController | undefined;
afterEach(async () => { await audio?.stop(); if (root) await rm(root, { recursive: true, force: true }); root = undefined; audio = undefined; });
async function manager() {
  root = await mkdtemp(join(tmpdir(), 'aimuse-wav-loop-import-')); audio = new AudioEngineController(); await audio.start();
  const projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio }); await projects.initialize();
  return { projects, media: new MediaManager(join(root, 'managed'), projects, new AuthorityManager()) };
}

describe('verified WAV sample loop import', () => {
  it.each([1, 7, 64])('retains exact stereo frame bounds with an exclusive end through %i-byte streamed headers', async size => {
    const bytes = fixture(); const before = Buffer.from(bytes); const result = await inspectVerifiedWavStream(pieces(bytes, size), identity(bytes));
    expect(result).toMatchObject({ frames: 8, channels: 2, sampleLoop: { startFrame: 2, endFrame: 6 } }); expect(result).not.toHaveProperty('warnings'); expect(inspectWav(bytes)).toEqual(result); expect(decodeWav(bytes).data).toEqual(data); expect(bytes).toEqual(before);
  });

  it('handles metadata before format/data and one-frame inclusive wire endpoints', async () => {
    const bytes = fixture(sampleChunk({ start: 3, end: 3 }), true);
    expect(await inspectVerifiedWavStream(pieces(bytes, 2), identity(bytes))).toMatchObject({ sampleLoop: { startFrame: 3, endFrame: 4 } });
  });

  it.each([
    ['alternating', { type: 1 }], ['finite', { playCount: 2 }], ['fractional', { fraction: 0x80000000 }],
    ['multiple', { count: 2, bytes: 84 }], ['short header', { bytes: 16 }], ['short record', { bytes: 52 }],
    ['outside data', { end: 8 }], ['reversed', { start: 6, end: 5 }],
  ] as const)('warns on %s loops while preserving admitted audio and full source bytes', async (_name, changes) => {
    const bytes = fixture(sampleChunk(changes)); const before = Buffer.from(bytes); const result = await inspectVerifiedWavStream(pieces(bytes, 7), identity(bytes));
    expect(result).not.toHaveProperty('sampleLoop'); expect(result.warnings).toHaveLength(1); expect(result.warnings![0]).toMatch(/embedded WAV loop/i); expect(decodeWav(bytes).data).toEqual(data); expect(bytes).toEqual(before);
  });

  it('does not choose a loop from duplicate chunks and treats zero-loop headers as absent', () => {
    const duplicate = fixture(Buffer.concat([sampleChunk(), sampleChunk()])); expect(inspectWav(duplicate)).not.toHaveProperty('sampleLoop'); expect(inspectWav(duplicate).warnings![0]).toMatch(/multiple smpl/i);
    const empty = fixture(sampleChunk({ count: 0, bytes: 36 })); expect(inspectWav(empty)).not.toHaveProperty('sampleLoop'); expect(inspectWav(empty)).not.toHaveProperty('warnings');
  });

  it('rejects changed metadata under the previous hash even when audio samples stay identical', async () => {
    const original = fixture(); const changed = Buffer.from(original); changed.writeUInt32LE(1, changed.length - 16); expect(changed).not.toEqual(original);
    await expect(inspectVerifiedWavStream(pieces(changed, 7), identity(original))).rejects.toThrow('expected cache identity'); expect(decodeWav(changed).data).toEqual(data);
  });

  it('imports verified metadata without placing/looping audio and preserves it through Save/Pack and undo', async () => {
    const { projects, media } = await manager(); const bytes = fixture(); const source = join(root!, 'loop.wav'); await writeFile(source, bytes);
    const imported = await media.importPaths(projects.getActiveProjectId()!, [source]); expect(imported.warnings).toEqual([]); const asset = imported.imported[0].asset;
    expect(asset).toMatchObject({ sampleLoop: { startFrame: 2, endFrame: 6 }, durationSamples: 8, channels: 2 }); expect(await readFile(imported.imported[0].managedPath)).toEqual(bytes); expect(Object.keys(projects.getActiveProject()!.clips)).toEqual([]);
    const folder = join(root!, 'saved.aimuse'); await saveProjectFolder(projects.getActiveProject()!, folder, { appVersion: 'test', resolveAssetSource: async value => projects.getAssetSource(projects.getActiveProjectId()!, value.id) });
    expect((await readProjectFolder(folder)).project.assets[asset.id].sampleLoop).toEqual({ startFrame: 2, endFrame: 6 });
    const packed = await packProjectFolder(folder, join(root!, 'loop.aimusepack')); const unpacked = await unpackProjectPack(packed, join(root!, 'unpacked.aimuse')); const loaded = (await readProjectFolder(unpacked)).project; expect(loaded.assets[asset.id].sampleLoop).toEqual(asset.sampleLoop); expect(await readFile(join(unpacked, loaded.assets[asset.id].relativePath!))).toEqual(bytes);
    const project = createProject('sfx'); const edit = validateTransaction({ id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Import loop metadata', createdAt: nowIso(), operations: [{ kind: 'asset.add', asset }] }); const result = applyProjectTransaction(project, edit, { authenticatedActor: HUMAN_ACTOR });
    expect(result.project.assets[asset.id].sampleLoop).toEqual(asset.sampleLoop); expect(applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo loop import', 'undo').assets).toEqual({});
  });

  it('reports unsupported loop metadata as an import warning while retaining the source and registered audio', async () => {
    const { projects, media } = await manager(); const bytes = fixture(sampleChunk({ playCount: 2 })); const source = join(root!, 'finite-loop.wav'); await writeFile(source, bytes);
    const result = await media.importPaths(projects.getActiveProjectId()!, [source]); expect(result.imported).toHaveLength(1); expect(result.warnings).toHaveLength(1); expect(result.imported[0].warnings).toEqual(result.warnings);
    expect(result.warnings[0]).toMatch(/finite-loop\.wav:.*embedded WAV loop/i); expect(result.imported[0].asset.sampleLoop).toBeUndefined(); expect(await readFile(result.imported[0].managedPath)).toEqual(bytes); expect(projects.getActiveProject()!.assets[result.imported[0].asset.id]).toBeDefined();
  });

  it('validates the new optional record in strict schemas and canonical asset lifecycles without changing old assets', () => {
    const project = createProject('sfx'); const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Loop', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', sampleRate: 48000, channels: 2, durationSamples: 8, sampleLoop: { startFrame: 2, endFrame: 6 } };
    for (const mutate of [
      (value: MediaAsset) => { value.sampleLoop!.startFrame = -1; }, (value: MediaAsset) => { value.sampleLoop!.endFrame = 2; },
      (value: MediaAsset) => { value.sampleLoop!.endFrame = 9; }, (value: MediaAsset) => { value.sampleLoop!.startFrame = 2.5; },
      (value: MediaAsset) => { value.kind = 'midi'; }, (value: MediaAsset) => { value.mimeType = 'audio/flac'; },
      (value: MediaAsset) => { delete value.durationSamples; }, (value: MediaAsset) => { (value.sampleLoop as unknown as Record<string, unknown>).extra = true; },
    ]) {
      const malformed = structuredClone(asset); mutate(malformed); const stored = structuredClone(project); stored.assets[asset.id] = malformed;
      expect(() => validateProject(stored)).toThrow(); expect(() => validateProjectIntegrity(stored)).toThrow(/sample loop/i);
      const tx = { id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Malformed loop metadata', createdAt: nowIso(), operations: [{ kind: 'asset.add' as const, asset: malformed }] };
      expect(() => applyProjectTransaction(project, tx, { authenticatedActor: HUMAN_ACTOR })).toThrow(/sample loop/i); expect(project.assets).toEqual({});
    }
    const legacy = structuredClone(asset); delete legacy.sampleLoop; project.assets[legacy.id] = legacy; expect(validateProject(project).assets[legacy.id].sampleLoop).toBeUndefined();
  });
});
