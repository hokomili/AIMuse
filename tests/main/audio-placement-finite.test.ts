import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, createTrack, HUMAN_ACTOR, nowIso } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { RecoveryJournal } from '../../src/main/journal';
import { MediaManager } from '../../src/main/media-manager';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';

describe('finite WAV placement input', () => {
  let root: string; let audio: AudioEngineController; let projects: ProjectService; let media: MediaManager; let projectId: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'aimuse-placement-finite-'));
    audio = new AudioEngineController();
    projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!;
    media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager());
  });
  afterEach(async () => { vi.restoreAllMocks(); await audio.stop(); await rm(root, { recursive: true, force: true }); });

  async function source(channels: Float32Array[]) {
    const bytes = encodeFloat32Wav(channels, 48000, false); const path = join(root, 'source.wav'); await writeFile(path, bytes);
    const result = await media.importPaths(projectId, [path]); expect(result.warnings).toEqual([]); expect(result.imported).toHaveLength(1);
    return { ...result.imported[0], bytes };
  }

  for (const destination of ['new track', 'selected track'] as const) {
    it.each([
      ['NaN at the first sample', Number.NaN, 0],
      ['positive infinity in the second channel', Number.POSITIVE_INFINITY, 64],
      ['negative infinity at the final sample', Number.NEGATIVE_INFINITY, 127],
    ] as const)('rejects %s before entering the mutation queue for a ' + destination, async (_label, invalid, frame) => {
      const left = new Float32Array(128).fill(0.25); const right = new Float32Array(128).fill(-0.25); right[frame] = invalid;
      const imported = await source([left, right]); let trackId: string | undefined;
      if (destination === 'selected track') {
        const track = createTrack('audio', 'Existing audio', '#06b6d4'); trackId = track.id;
        expect(await projects.apply({ id: createId('tx'), clientOperationId: createId('target'), projectId, actor: HUMAN_ACTOR, label: 'Placement target fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations: [{ kind: 'track.add', track }] })).toMatchObject({ status: 'committed' });
      }
      const before = projects.getProject(projectId)!; const derive = vi.spyOn(projects, 'applyDerived');
      await expect(media.createAudioClip(projectId, imported.asset.id, trackId, 960)).rejects.toThrow('WAV contains non-finite samples');
      expect(derive).not.toHaveBeenCalled(); expect(projects.getProject(projectId)).toEqual(before);
      expect((await readFile(imported.managedPath)).equals(imported.bytes)).toBe(true);
    });
  }

  it('keeps finite above-unity and silent PCM unchanged with natural duration and atomic history', async () => {
    const imported = await source([new Float32Array(128).fill(2), new Float32Array(128)]); const before = projects.getProject(projectId)!;
    const clip = await media.createAudioClip(projectId, imported.asset.id, undefined, 960);
    expect(clip).toMatchObject({ assetId: imported.asset.id, sourceStartSample: 0, sourceDurationSamples: 128, startTick: 960, durationTicks: 6 });
    expect(projects.getProject(projectId)!.revision).toBe(before.revision + 1);
    const bytes = await readFile(imported.managedPath); expect(bytes.equals(imported.bytes)).toBe(true); const decoded = decodeWav(bytes);
    expect(decoded.data[0].every(sample => sample === 2)).toBe(true); expect(decoded.data[1].every(sample => sample === 0)).toBe(true);
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!.tracks).toEqual(before.tracks); expect(projects.getProject(projectId)!.clips).toEqual(before.clips); expect(projects.getProject(projectId)!.assets).toEqual(before.assets);
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!.clips[clip.id]).toMatchObject({ id: clip.id, kind: 'audio', trackId: clip.trackId, assetId: imported.asset.id, sourceStartSample: 0, sourceDurationSamples: 128, startTick: 960, durationTicks: 6, revision: clip.revision + 1, updatedBy: HUMAN_ACTOR.id });
  });
});
