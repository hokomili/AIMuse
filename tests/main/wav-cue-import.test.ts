import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
interface Cue { id: number; frame: number; position?: number; chunkId?: string; chunkStart?: number; blockStart?: number }
function chunk(id: string, payload: Buffer) { const result = Buffer.alloc(8 + payload.length + payload.length % 2); result.write(id); result.writeUInt32LE(payload.length, 4); payload.copy(result, 8); return result; }
function cues(records: Cue[]) {
  const payload = Buffer.alloc(4 + records.length * 24); payload.writeUInt32LE(records.length);
  records.forEach((record, i) => { const offset = 4 + i * 24; payload.writeUInt32LE(record.id, offset); payload.writeUInt32LE(record.position ?? record.frame, offset + 4); payload.write(record.chunkId ?? 'data', offset + 8); payload.writeUInt32LE(record.chunkStart ?? 0, offset + 12); payload.writeUInt32LE(record.blockStart ?? 0, offset + 16); payload.writeUInt32LE(record.frame, offset + 20); });
  return chunk('cue ', payload);
}
function label(id: number, value: string | Buffer, terminated = true) { const name = Buffer.alloc(4); name.writeUInt32LE(id); return chunk('labl', Buffer.concat([name, typeof value === 'string' ? Buffer.from(value, 'latin1') : value, ...(terminated ? [Buffer.of(0)] : [])])); }
function adtl(...records: Buffer[]) { return chunk('LIST', Buffer.concat([Buffer.from('adtl'), ...records])); }
function cset(page = 0) { const payload = Buffer.alloc(8); payload.writeUInt16LE(page); return chunk('CSET', payload); }
function fixture(additions: Buffer[], beforeFormat = false, original = encodeFloat32Wav(data, 48000, false)) { const offset = beforeFormat ? 12 : original.length; const bytes = Buffer.concat([original.subarray(0, offset), ...additions, original.subarray(offset)]); bytes.writeUInt32LE(bytes.length - 8, 4); return bytes; }
function identity(bytes: Buffer) { return { byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }; }
async function* pieces(bytes: Buffer, size: number) { for (let offset = 0; offset < bytes.length; offset += size) yield bytes.subarray(offset, offset + size); }

let root: string | undefined; let audio: AudioEngineController | undefined;
afterEach(async () => { vi.restoreAllMocks(); await audio?.stop(); if (root) await rm(root, { recursive: true, force: true }); root = undefined; audio = undefined; });
async function manager() {
  root = await mkdtemp(join(tmpdir(), 'aimuse-wav-cue-import-')); audio = new AudioEngineController();
  const projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio }); await projects.initialize();
  return { projects, media: new MediaManager(join(root, 'managed'), projects, new AuthorityManager()) };
}

describe('verified WAV source cue import', () => {
  it.each([1, 7, 64])('retains source-frame IDs/order/Latin1 labels through %i-byte split reads without changing PCM or bytes', async size => {
    const points = [{ id: 7, frame: 5 }, { id: 2, frame: 0 }, { id: 1, frame: 7 }]; const bytes = fixture([cues(points), adtl(label(2, 'Départ'), label(7, 'Tail'))]); const before = Buffer.from(bytes);
    const result = await inspectVerifiedWavStream(pieces(bytes, size), identity(bytes));
    expect(result).toMatchObject({ channels: 2, frames: 8, sampleCues: [{ id: 7, frame: 5, label: 'Tail' }, { id: 2, frame: 0, label: 'Départ' }, { id: 1, frame: 7 }] }); expect(result).not.toHaveProperty('warnings'); expect(result).not.toHaveProperty('data'); expect(inspectWav(bytes)).toEqual(result); expect(decodeWav(bytes).data).toEqual(data); expect(bytes).toEqual(before);
  });
  it('accepts labels before cues/format/data, empty tables, default CSET and source cue ID 1 alongside a loop', async () => {
    const bytes = fixture([adtl(label(1, 'Loop cue')), cset(), cues([{ id: 1, frame: 2 }])], true, encodeFloat32Wav(data, 48000, false, { startFrame: 2, endFrame: 6 }));
    expect(await inspectVerifiedWavStream(pieces(bytes, 2), identity(bytes))).toMatchObject({ sampleLoop: { startFrame: 2, endFrame: 6 }, sampleCues: [{ id: 1, frame: 2, label: 'Loop cue' }] }); expect(inspectWav(bytes)).not.toHaveProperty('warnings');
    const empty = fixture([cues([])]); expect(inspectWav(empty)).not.toHaveProperty('sampleCues'); expect(inspectWav(empty)).not.toHaveProperty('warnings');
  });
  it('round-trips existing SFX cue writer metadata without changing its decoded samples', () => {
    const points = [{ id: 2, frame: 0, label: 'Hit' }, { id: 3, frame: 7, label: 'Fin é' }]; const bytes = encodeFloat32Wav(data, 48000, false, { startFrame: 1, endFrame: 8 }, points);
    expect(inspectWav(bytes).sampleCues).toEqual(points); expect(inspectWav(bytes).sampleLoop).toEqual({ startFrame: 1, endFrame: 8 }); expect(decodeWav(bytes).data).toEqual(data);
  });
  it.each([
    ['short header', [chunk('cue ', Buffer.of(1, 0))]],
    ['short record', [chunk('cue ', Buffer.concat([Buffer.of(1, 0, 0, 0), Buffer.alloc(7)]))]],
    ['extended table', [chunk('cue ', Buffer.concat([cues([{ id: 2, frame: 2 }]).subarray(8), Buffer.of(0)]))]],
    ['multiple tables', [cues([{ id: 2, frame: 2 }]), cues([{ id: 3, frame: 3 }])]],
    ['duplicate IDs', [cues([{ id: 2, frame: 2 }, { id: 2, frame: 3 }])]],
    ['outside frames', [cues([{ id: 2, frame: 8 }])]],
    ['non-data record', [cues([{ id: 2, frame: 2, chunkId: 'slnt' }])]],
    ['chunk offset', [cues([{ id: 2, frame: 2, chunkStart: 4 }])]],
    ['block offset', [cues([{ id: 2, frame: 2, blockStart: 4 }])]],
    ['cue count limit', [cues(Array.from({ length: 1001 }, (_, id) => ({ id, frame: id % 8 })))]]
  ] as const)('omits %s cue metadata with warnings while preserving valid audio and source bytes', async (_name, additions) => {
    const bytes = fixture([...additions]); const before = Buffer.from(bytes); const result = await inspectVerifiedWavStream(pieces(bytes, 7), identity(bytes));
    expect(result).not.toHaveProperty('sampleCues'); expect(result.warnings).toContainEqual(expect.stringMatching(/embedded WAV cue/i)); expect(decodeWav(bytes).data).toEqual(data); expect(bytes).toEqual(before);
  });
  it.each([
    ['missing terminator', label(2, 'Title', false)], ['empty', label(2, '')], ['control', label(2, Buffer.of(0x01))],
    ['undefined default code point', label(2, Buffer.of(0x80))], ['oversized', label(2, 'L'.repeat(501))],
    ['trailing nonzero bytes', label(2, Buffer.from('Title\0extra'))], ['incomplete ID', chunk('labl', Buffer.of(1, 2, 3))]
  ] as const)('omits a %s label while retaining numeric source cues', async (_name, record) => {
    const bytes = fixture([cues([{ id: 2, frame: 2 }]), adtl(record)]); const result = await inspectVerifiedWavStream(pieces(bytes, 3), identity(bytes));
    expect(result.sampleCues).toEqual([{ id: 2, frame: 2 }]); expect(result.warnings).toContainEqual(expect.stringMatching(/labels omitted|labels? .*omitted/i)); expect(decodeWav(bytes).data).toEqual(data);
  });
  it('does not choose duplicate labels across lists, preserves other labels and warns on orphan/unsupported annotations', () => {
    const bytes = fixture([adtl(label(2, 'First')), cues([{ id: 2, frame: 2 }, { id: 3, frame: 3 }]), adtl(label(2, 'Second'), label(3, 'Tail'), label(99, 'Orphan'), chunk('note', Buffer.alloc(4)))]);
    const result = inspectWav(bytes); expect(result.sampleCues).toEqual([{ id: 2, frame: 2 }, { id: 3, frame: 3, label: 'Tail' }]); expect(result.warnings).toContainEqual(expect.stringContaining('duplicate label IDs')); expect(result.warnings).toContainEqual(expect.stringContaining('matching cue ID')); expect(result.warnings).toContainEqual(expect.stringContaining('beyond labl'));
  });
  it.each([
    ['incomplete header', chunk('LIST', Buffer.concat([Buffer.from('adtl'), Buffer.of(0)]))],
    ['incomplete payload', (() => { const head = Buffer.alloc(8); head.write('labl'); head.writeUInt32LE(100, 4); return chunk('LIST', Buffer.concat([Buffer.from('adtl'), head, Buffer.alloc(4)])); })()],
    ['missing nested padding', (() => { const head = Buffer.alloc(8); head.write('labl'); head.writeUInt32LE(5, 4); const value = Buffer.alloc(5); value.writeUInt32LE(2); return chunk('LIST', Buffer.concat([Buffer.from('adtl'), head, value])); })()]
  ] as const)('treats %s associated data as optional metadata failure instead of discarding the audio', (_name, malformed) => {
    const bytes = fixture([cues([{ id: 2, frame: 2 }]), adtl(label(2, 'Before')), malformed]); const result = inspectWav(bytes); expect(result.sampleCues).toEqual([{ id: 2, frame: 2 }]); expect(result.warnings).toContainEqual(expect.stringContaining('associated-data')); expect(decodeWav(bytes).data).toEqual(data);
  });
  it.each([['nondefault', [cset(1252)]], ['malformed', [chunk('CSET', Buffer.alloc(7))]], ['ambiguous', [cset(), cset()]]] as const)('retains numeric cues and omits labels under %s CSET without guessing an encoding', (_name, charset) => {
    const bytes = fixture([cues([{ id: 2, frame: 2 }]), adtl(label(2, 'Départ')), ...charset]); const result = inspectWav(bytes); expect(result.sampleCues).toEqual([{ id: 2, frame: 2 }]); expect(result.warnings).toContainEqual(expect.stringContaining('CSET')); expect(decodeWav(bytes).data).toEqual(data);
  });
  it('uses physical data offsets without mapping playlist order, and bounds label/point retention', () => {
    const playlist = Buffer.alloc(16); playlist.writeUInt32LE(1); const bytes = fixture([cues([{ id: 2, frame: 2, position: 99 }]), chunk('plst', playlist)]); const result = inspectWav(bytes);
    expect(result.sampleCues).toEqual([{ id: 2, frame: 2 }]); expect(result.warnings).toContainEqual(expect.stringContaining('play-order')); expect(result.warnings).toContainEqual(expect.stringContaining('playlist'));
    const maximum = fixture([cues(Array.from({ length: 1000 }, (_, id) => ({ id, frame: id % 8 })))]); expect(inspectWav(maximum).sampleCues).toHaveLength(1000);
    const labels = fixture([cues([{ id: 2, frame: 2 }]), adtl(...Array.from({ length: 1001 }, (_, id) => label(id, 'L')))]); expect(inspectWav(labels).sampleCues).toEqual([{ id: 2, frame: 2 }]); expect(inspectWav(labels).warnings).toContainEqual(expect.stringContaining('1000 label'));
  });
  it('retains only bounded prefixes while hashing a much larger PCM payload and accepts a 500-byte label', async () => {
    const bytes = fixture([cues([{ id: 2, frame: 2 }]), adtl(label(2, 'L'.repeat(500)))], false, encodeFloat32Wav([new Float32Array(65536), new Float32Array(65536)], 48000, false)); const expected = identity(bytes); const allocate = vi.spyOn(Buffer, 'alloc');
    const result = await inspectVerifiedWavStream(pieces(bytes, 65536), expected); const allocations = allocate.mock.calls.map(args => args[0]); allocate.mockRestore();
    expect(result.sampleCues).toEqual([{ id: 2, frame: 2, label: 'L'.repeat(500) }]); expect(result.frames).toBe(65536); expect(allocations).toContain(505); expect(Math.max(...allocations)).toBeLessThanOrEqual(505); expect(result).not.toHaveProperty('data');
  });
  it('rejects changed cue/label bytes under the original hash even with unchanged audio samples', async () => {
    const original = fixture([cues([{ id: 2, frame: 2 }]), adtl(label(2, 'Hit'))]); const changed = Buffer.from(original); changed[changed.length - 3] ^= 1;
    await expect(inspectVerifiedWavStream(pieces(changed, 7), identity(original))).rejects.toThrow('expected cache identity'); expect(decodeWav(changed).data).toEqual(data);
  });
  it('persists imported metadata and original bytes through Save/Pack/Unpack and reversible canonical history without placement', async () => {
    const { projects, media } = await manager(); const points = [{ id: 2, frame: 2, label: 'Hit' }, { id: 3, frame: 7 }]; const bytes = fixture([cues(points), adtl(label(2, 'Hit'))]); const source = join(root!, 'cues.wav'); await writeFile(source, bytes);
    const imported = await media.importPaths(projects.getActiveProjectId()!, [source]); expect(imported.warnings).toEqual([]); const asset = imported.imported[0].asset; expect(asset.sampleCues).toEqual(points); expect(await readFile(imported.imported[0].managedPath)).toEqual(bytes); expect(projects.getActiveProject()!.clips).toEqual({}); expect(projects.listJobs()).toEqual([]);
    const folder = join(root!, 'saved.aimuse'); await saveProjectFolder(projects.getActiveProject()!, folder, { appVersion: 'test', resolveAssetSource: async value => projects.getAssetSource(projects.getActiveProjectId()!, value.id) }); const saved = (await readProjectFolder(folder)).project; expect(saved.assets[asset.id].sampleCues).toEqual(points);
    const archive = await packProjectFolder(folder, join(root!, 'cues.aimusepack')); const unpacked = await unpackProjectPack(archive, join(root!, 'unpacked.aimuse')); const loaded = (await readProjectFolder(unpacked)).project; expect(loaded.assets[asset.id].sampleCues).toEqual(points); expect(await readFile(join(unpacked, loaded.assets[asset.id].relativePath!))).toEqual(bytes);
    const project = createProject('sfx'); const tx = validateTransaction({ id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Cue import', createdAt: nowIso(), operations: [{ kind: 'asset.add', asset }] }); const changed = applyProjectTransaction(project, tx, { authenticatedActor: HUMAN_ACTOR }); expect(changed.project.assets[asset.id].sampleCues).toEqual(points); const undone = applyHistoryPatches(changed.project, changed.inversePatches, HUMAN_ACTOR, 'Undo cue import', 'undo'); expect(undone.assets).toEqual({}); expect(applyHistoryPatches(undone, changed.patches, HUMAN_ACTOR, 'Redo cue import', 'redo').assets[asset.id].sampleCues).toEqual(points);
  });
  it('surfaces incomplete metadata as a per-file warning while registering valid audio and retaining exact source/cache bytes', async () => {
    const { projects, media } = await manager(); const bytes = fixture([cues([{ id: 2, frame: 2 }]), adtl(label(2, 'L'.repeat(501)))]); const source = join(root!, 'cue-label-warning.wav'); await writeFile(source, bytes);
    const result = await media.importPaths(projects.getActiveProjectId()!, [source]); expect(result.imported).toHaveLength(1); expect(result.warnings).toHaveLength(1); expect(result.imported[0].warnings).toEqual(result.warnings); expect(result.warnings[0]).toMatch(/cue-label-warning.wav:.*Embedded WAV cue/); expect(result.imported[0].asset.sampleCues).toEqual([{ id: 2, frame: 2 }]); expect(await readFile(result.imported[0].managedPath)).toEqual(bytes); expect(await readFile(source)).toEqual(bytes);
  });
  it('enforces strict optional source cue metadata, bounded unique IDs/labels and duration in schemas/atomic history while retaining legacy assets', () => {
    const project = createProject('sfx'); const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Source cues', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', durationSamples: 8, sampleCues: [{ id: 2, frame: 2, label: 'Hit' }] };
    const mutations: Array<(value: MediaAsset) => void> = [value => { value.sampleCues![0].id = -1; }, value => { value.sampleCues![0].id = 0x1_0000_0000; }, value => { value.sampleCues![0].frame = 2.5; }, value => { value.sampleCues![0].frame = 8; }, value => { value.sampleCues![0].label = '🔔'; }, value => { value.sampleCues![0].label = ''; }, value => { value.sampleCues![0].label = 'L'.repeat(501); }, value => { value.sampleCues!.push({ id: 2, frame: 3 }); }, value => { value.sampleCues = []; }, value => { value.sampleCues = Array.from({ length: 1001 }, (_, id) => ({ id, frame: 0 })); }, value => { value.kind = 'midi'; }, value => { value.mimeType = 'audio/flac'; }, value => { delete value.durationSamples; }, value => { (value.sampleCues![0] as unknown as Record<string, unknown>).extra = true; }];
    for (const mutate of mutations) {
      const malformed = structuredClone(asset); mutate(malformed); const stored = structuredClone(project); stored.assets[asset.id] = malformed; expect(() => validateProject(stored)).toThrow(); expect(() => validateProjectIntegrity(stored)).toThrow(/source cue/i);
      expect(() => applyProjectTransaction(project, { id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Malformed cues', createdAt: nowIso(), operations: [{ kind: 'asset.add', asset: malformed }] }, { authenticatedActor: HUMAN_ACTOR })).toThrow(/source cue/i); expect(project.assets).toEqual({});
    }
    const legacy = structuredClone(asset); delete legacy.sampleCues; project.assets[asset.id] = legacy; expect(validateProject(project).assets[asset.id].sampleCues).toBeUndefined();
  });
});
