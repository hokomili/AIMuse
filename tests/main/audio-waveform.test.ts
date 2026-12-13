import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createId, entityBase, HUMAN_ACTOR, nowIso, type MediaAsset } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { RecoveryJournal } from '../../src/main/journal';
import { MediaManager } from '../../src/main/media-manager';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { encodeFloat32Wav } from '../../src/main/wav';

describe('read-only source waveforms', () => {
  let root: string; let audio: AudioEngineController; let projects: ProjectService; let media: MediaManager; let projectId: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'aimuse-waveform-')); audio = new AudioEngineController();
    projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!;
    media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager());
  });
  afterEach(async () => { await audio.stop(); await rm(root, { recursive: true, force: true }); });
  async function source(channels: Float32Array[]) {
    const path = join(root, 'source.wav'); const bytes = encodeFloat32Wav(channels, 48000, false); await writeFile(path, bytes);
    const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked', externalPath: path };
    expect((await projects.apply({ id: createId('tx'), clientOperationId: createId('waveform-source'), projectId, actor: HUMAN_ACTOR, label: 'Waveform source', createdAt: nowIso(), operations: [{ kind: 'asset.add', asset }], checkpointPolicy: 'none' })).status).toBe('committed');
    return { asset, path, bytes };
  }
  it('retains opposite-polarity stereo peaks, bounds the response and leaves project/files unchanged', async () => {
    const { asset, path, bytes } = await source([new Float32Array(48000).fill(0.5), new Float32Array(48000).fill(-0.5)]);
    const before = projects.getProject(projectId); const files = await readdir(root);
    const a = media.waveform(projectId, asset.id); const b = media.waveform(projectId, asset.id); expect(a).toBe(b);
    const wave = await a;
    expect(wave).toMatchObject({ projectId, assetId: asset.id, sourceSha256: asset.sha256, sampleRate: 48000, frames: 48000, channels: 2 });
    expect(wave.peaks.length).toBeLessThanOrEqual(1024); expect(wave.peaks.every(peak => peak === 0.5)).toBe(true);
    expect(projects.getProject(projectId)).toEqual(before); expect(await readdir(root)).toEqual(files); expect(await readFile(path)).toEqual(bytes);
  });
  it('refreshes changed linked bytes and represents silence without an invented envelope', async () => {
    const { asset, path } = await source([new Float32Array(4800).fill(0.25)]);
    const first = await media.waveform(projectId, asset.id);
    await writeFile(path, encodeFloat32Wav([new Float32Array(4800)], 48000));
    const second = await media.waveform(projectId, asset.id);
    expect(first.peaks[0]).toBe(0.25); expect(second.peaks.every(peak => peak === 0)).toBe(true);
    expect(second.sourceSha256).not.toBe(first.sourceSha256); expect(projects.getProject(projectId)!.assets[asset.id].sha256).toBe(asset.sha256);
  });
  it('reports missing, malformed, nonfinite and oversized sources and recovers for the next request', async () => {
    const { asset, path, bytes } = await source([new Float32Array(480)]);
    await expect(media.waveform('missing-project', asset.id)).rejects.toThrow('does not exist');
    await writeFile(path, 'invalid'); await expect(media.waveform(projectId, asset.id)).rejects.toThrow('RIFF');
    await writeFile(path, encodeFloat32Wav([Float32Array.of(Number.NaN)], 48000, false)); await expect(media.waveform(projectId, asset.id)).rejects.toThrow('non-finite');
    await truncate(path, 256 * 1024 * 1024 + 1); await expect(media.waveform(projectId, asset.id)).rejects.toThrow('256 MiB');
    await writeFile(path, bytes); expect((await media.waveform(projectId, asset.id)).frames).toBe(480);
    await rm(path); await expect(media.waveform(projectId, asset.id)).rejects.toThrow('ENOENT');
  });
  it('bounds queued distinct reads while deduplicating the same asset', async () => {
    const { asset } = await source([new Float32Array(48)]);
    const requests = [media.waveform(projectId, asset.id)];
    for (let i = 1; i < 32; i++) requests.push(media.waveform(projectId, `missing-${i}`));
    const settled = Promise.allSettled(requests);
    expect(media.waveform(projectId, asset.id)).toBe(requests[0]);
    await expect(media.waveform(projectId, 'overflow')).rejects.toThrow('queue is full');
    expect((await settled).filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect((await media.waveform(projectId, asset.id)).frames).toBe(48);
  });
});
