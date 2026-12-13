import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createId, entityBase, HUMAN_ACTOR, nowIso, type MediaAsset, type ProjectOperation } from '@aimuse/core';
import type { AudioTrimRequest } from '../../src/common/audio-source-trim';
import { findQuietEdges, parseAudioTrimRequest } from '../../src/main/audio-source-trim';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { RecoveryJournal } from '../../src/main/journal';
import { MediaManager } from '../../src/main/media-manager';
import { ProjectService } from '../../src/main/project-service';
import * as Reads from '../../src/main/read-wav-bytes';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';

const selection: AudioTrimRequest = { projectId: 'project', assetId: 'asset', expectedAssetRevision: 0, expectedAssetSha256: 'b'.repeat(64), sourceStartFrame: 100, sourceEndFrame: 1900, thresholdDb: -60, preRollMilliseconds: 2.5, postRollMilliseconds: 1.5 };
describe('sample-accurate quiet-edge proposals', () => {
  it.each([44100, 48000, 96000])('preserves opposite-polarity activity and exact padded exclusive frame bounds at %i Hz', sampleRate => {
    const a = new Float32Array(2000).fill(0.0005); const b = new Float32Array(2000).fill(-0.0005); a.fill(0.25, 500, 1000); b.fill(-0.25, 500, 1000); a[0] = 1; b[1999] = -1;
    const decoded = decodeWav(encodeFloat32Wav([a, b], sampleRate, false)); const before = decoded.data.map(channel => Float32Array.from(channel));
    expect(findQuietEdges(decoded, selection)).toEqual({ activity: { startFrame: 500, endFrame: 1000 }, trim: { startFrame: 500 - Math.round(sampleRate * 0.0025), endFrame: 1000 + Math.round(sampleRate * 0.0015) } }); expect(decoded.data).toEqual(before);
  });
  it('leaves silence and below-threshold audio without a proposal, includes threshold equality and clamps padding to the selected range', () => {
    for (const value of [0, 0.0005]) expect(findQuietEdges(decodeWav(encodeFloat32Wav([new Float32Array(2000).fill(value)], 48000)), selection)).toEqual({});
    const data = new Float32Array(2000); data[700] = -1; const decoded = decodeWav(encodeFloat32Wav([data], 48000, false));
    expect(findQuietEdges(decoded, { ...selection, thresholdDb: 0, preRollMilliseconds: 0, postRollMilliseconds: 0 })).toEqual({ activity: { startFrame: 700, endFrame: 701 }, trim: { startFrame: 700, endFrame: 701 } });
    expect(findQuietEdges(decoded, { ...selection, preRollMilliseconds: Number.MAX_VALUE, postRollMilliseconds: Number.MAX_VALUE }).trim).toEqual({ startFrame: 100, endFrame: 1900 });
  });
  it('rejects nonfinite audio even outside the selection and selections beyond verified frames', () => {
    const data = new Float32Array(2000); data[0] = Number.NaN; expect(() => findQuietEdges(decodeWav(encodeFloat32Wav([data], 48000, false)), selection)).toThrow(/non-finite/);
    expect(() => findQuietEdges(decodeWav(encodeFloat32Wav([new Float32Array(1000)], 48000)), selection)).toThrow(/exceeds/);
  });
  it('validates strict safe ranges, identity, threshold and finite nonnegative padding before source reads', () => {
    for (const change of [{ extra: true }, { sourceStartFrame: 0.5 }, { sourceEndFrame: 100 }, { sourceEndFrame: Number.MAX_SAFE_INTEGER + 1 }, { expectedAssetRevision: -1 }, { expectedAssetSha256: 'bad' }, { thresholdDb: -121 }, { thresholdDb: 1 }, { thresholdDb: Infinity }, { preRollMilliseconds: -1 }, { postRollMilliseconds: Infinity }]) expect(() => parseAudioTrimRequest({ ...selection, ...change })).toThrow();
    const input = { ...selection }; const copy = parseAudioTrimRequest(input); input.thresholdDb = -20; expect(copy.thresholdDb).toBe(-60);
  });
});

describe('verified read-only source trimming', () => {
  let root: string; let path: string; let bytes: Buffer; let audio: AudioEngineController; let projects: ProjectService; let media: MediaManager; let asset: MediaAsset; let projectId: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'aimuse-source-trim-')); path = join(root, 'source.wav'); audio = new AudioEngineController();
    projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio }); await projects.initialize(); projectId = projects.getActiveProjectId()!;
    media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager()); const data = new Float32Array(2000); data.fill(0.25, 500, 1000); bytes = encodeFloat32Wav([data, Float32Array.from(data, value => -value)], 48000, false); await writeFile(path, bytes);
    asset = { ...entityBase('asset'), kind: 'audio', name: 'Source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked', externalPath: path, sampleRate: 48000, channels: 2, durationSamples: 2000 }; await edit([{ kind: 'asset.add', asset }]);
  });
  afterEach(async () => { vi.restoreAllMocks(); await audio.stop(); await rm(root, { recursive: true, force: true }); });
  async function edit(operations: ProjectOperation[]) { expect((await projects.apply({ id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Source trim fixture', createdAt: nowIso(), operations, checkpointPolicy: 'none' }, HUMAN_ACTOR)).status).toBe('committed'); }
  const request = (thresholdDb = -60): AudioTrimRequest => ({ ...selection, projectId, assetId: asset.id, expectedAssetRevision: projects.getProject(projectId)!.assets[asset.id].revision, expectedAssetSha256: asset.sha256, thresholdDb });
  it('deduplicates the same request and returns a verified proposal without project/file/render effects', async () => {
    const before = projects.getProject(projectId); const render = vi.spyOn(audio, 'render'); const reads = vi.spyOn(Reads, 'readBoundedWavBytes'); const input = request(); const a = media.findSourceTrim(input); const b = media.findSourceTrim({ ...input }); expect(a).toBe(b); input.thresholdDb = -20;
    expect(await a).toMatchObject({ request: { thresholdDb: -60 }, sourceSha256: asset.sha256, frames: 2000, sampleRate: 48000, channels: 2, activity: { startFrame: 500, endFrame: 1000 }, trim: { startFrame: 380, endFrame: 1072 } }); expect(reads).toHaveBeenCalledTimes(1); expect(render).not.toHaveBeenCalled(); expect(projects.getProject(projectId)).toEqual(before); expect(await readFile(path)).toEqual(bytes);
  });
  it('refuses stale descriptors and mismatched bytes, then recovers for an explicit new attempt', async () => {
    const reads = vi.spyOn(Reads, 'readBoundedWavBytes'); await expect(media.findSourceTrim({ ...request(), expectedAssetRevision: 1 })).rejects.toThrow(/changed/); await expect(media.findSourceTrim({ ...request(), expectedAssetSha256: 'c'.repeat(64) })).rejects.toThrow(/changed/); expect(reads).not.toHaveBeenCalled();
    const changed = Buffer.from(bytes); changed.writeFloatLE(0.5, 58); await writeFile(path, changed); await expect(media.findSourceTrim(request())).rejects.toThrow(/identity/); await writeFile(path, bytes); expect((await media.findSourceTrim(request())).trim).toEqual({ startFrame: 380, endFrame: 1072 });
  });
  it.each(['descriptor', 'source route'] as const)('rejects a changed %s after an in-flight verified read without canonical effects', async change => {
    const original = Reads.readBoundedWavBytes; let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); let entered!: () => void; const started = new Promise<void>(resolve => { entered = resolve; });
    vi.spyOn(Reads, 'readBoundedWavBytes').mockImplementationOnce(async (...args) => { entered(); await gate; return original(...args); });
    const pending = media.findSourceTrim(request()); const outcome = pending.catch(error => error); await started;
    if (change === 'descriptor') await edit([{ kind: 'asset.delete', assetId: asset.id }, { kind: 'asset.add', asset: { ...asset, name: 'Replacement.wav' } }]);
    else { const redirected = join(root, 'redirected.wav'); await writeFile(redirected, bytes); projects.registerAssetSource(asset.id, redirected); }
    const afterPeer = projects.getProject(projectId); release(); expect(String(await outcome)).toContain('changed while'); expect(projects.getProject(projectId)).toEqual(afterPeer); expect(await readFile(path)).toEqual(bytes);
  });
  it('allows unrelated project edits while retaining the original source and independently bounds waveform/trim reads together', async () => {
    const original = Reads.readBoundedWavBytes; let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); let entered!: () => void; const started = new Promise<void>(resolve => { entered = resolve; });
    vi.spyOn(Reads, 'readBoundedWavBytes').mockImplementationOnce(async (...args) => { entered(); await gate; return original(...args); });
    const first = media.findSourceTrim(request()); await started; const queued: Promise<unknown>[] = [first]; for (let i = 1; i < 31; i++) queued.push(media.findSourceTrim(request(-i))); queued.push(media.waveform(projectId, asset.id)); const all = Promise.allSettled(queued);
    await expect(media.findSourceTrim(request(-100))).rejects.toThrow(/queue is full/); expect(media.findSourceTrim(request())).toBe(first); await expect(media.waveform(projectId, 'overflow')).rejects.toThrow(/queue is full/);
    const track = projects.getProject(projectId)!.tracks[projects.getProject(projectId)!.trackOrder[0]]; await edit([{ kind: 'track.update', trackId: track.id, changes: { pan: 0.5 }, expectedRevision: track.revision }]); release(); expect((await all).every(result => result.status === 'fulfilled')).toBe(true); expect(projects.getProject(projectId)!.tracks[track.id].pan).toBe(0.5);
  });
});
