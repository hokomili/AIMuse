import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { RecoveryJournal } from '../../src/main/journal';
import { MediaManager } from '../../src/main/media-manager';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { encodeFloat32Wav } from '../../src/main/wav';

vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof fs>(); return { ...actual, open: vi.fn(actual.open) };
});
const originalFs = await vi.importActual<typeof fs>('node:fs/promises');

describe('WAV placement source admission', () => {
  let root: string; let audio: AudioEngineController; let projects: ProjectService; let media: MediaManager; let source: string; let assetId: string; let projectId: string; let bytes: Buffer;
  const handles: Awaited<ReturnType<typeof fs.open>>[] = [];
  beforeEach(async () => {
    vi.mocked(fs.open).mockImplementation(originalFs.open); root = await fs.mkdtemp(join(tmpdir(), 'aimuse-placement-admission-')); audio = new AudioEngineController(); await audio.start();
    projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio }); await projects.initialize(); projectId = projects.getActiveProjectId()!;
    bytes = encodeFloat32Wav([new Float32Array(441).fill(0.1)], 44100); const input = join(root, 'source.wav'); await fs.writeFile(input, bytes); media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager()); const imported = (await media.importPaths(projectId, [input])).imported[0]; assetId = imported.asset.id; source = imported.managedPath;
  });
  afterEach(async () => { vi.restoreAllMocks(); vi.mocked(fs.open).mockReset(); for (const handle of handles.splice(0)) await handle.close().catch(() => undefined); await audio.stop(); await fs.rm(root, { recursive: true, force: true }); });

  it.each(['oversized', 'recorded length', 'truncated', 'grown', 'read failure'] as const)('rejects %s input before entering the mutation queue and closes the admitted handle', async mode => {
    const handle = await fs.open(source, 'r'); handles.push(handle); const stat = handle.stat.bind(handle); vi.mocked(fs.open).mockResolvedValueOnce(handle); const close = vi.spyOn(handle, 'close'); const reads = vi.spyOn(handle, 'read'); const derive = vi.spyOn(projects, 'applyDerived'); const before = structuredClone(projects.getProject(projectId));
    if (mode === 'read failure') reads.mockRejectedValueOnce(new Error('Injected WAV read failure.'));
    else vi.spyOn(handle, 'stat').mockImplementationOnce(async () => {
      const info = await stat(); if (mode === 'oversized' || mode === 'recorded length') Object.defineProperty(info, 'size', { value: mode === 'oversized' ? 256 * 1024 * 1024 + 1 : bytes.length + 1 });
      else await fs.truncate(source, mode === 'truncated' ? bytes.length - 1 : bytes.length + 1); return info;
    });
    const error = mode === 'oversized' ? '256 MiB per-source limit' : mode === 'recorded length' ? 'recorded asset identity' : mode === 'read failure' ? 'Injected WAV read failure' : 'size changed while reading';
    await expect(media.createAudioClip(projectId, assetId, undefined, 0)).rejects.toThrow(error); expect(close).toHaveBeenCalledOnce(); if (mode === 'oversized' || mode === 'recorded length') expect(reads).not.toHaveBeenCalled(); expect(derive).not.toHaveBeenCalled(); expect(projects.getProject(projectId)).toEqual(before);
  });
  it('rejects different valid WAV bytes at the recorded length without installing a clip or track', async () => {
    const before = structuredClone(projects.getProject(projectId)); const changed = encodeFloat32Wav([new Float32Array(441).fill(0.9)], 44100); expect(changed.length).toBe(bytes.length); await fs.writeFile(source, changed); const derive = vi.spyOn(projects, 'applyDerived');
    await expect(media.createAudioClip(projectId, assetId, undefined, 0)).rejects.toThrow('recorded asset identity'); expect(derive).not.toHaveBeenCalled(); expect(projects.getProject(projectId)).toEqual(before);
  });
  it('places the admitted immutable bytes with natural duration and reversible canonical content', async () => {
    const before = projects.getProject(projectId)!; const clip = await media.createAudioClip(projectId, assetId, undefined, 960); expect(clip).toMatchObject({ sourceDurationSamples: 441, durationTicks: 20, startTick: 960 }); expect(projects.getProject(projectId)!.tracks[clip.trackId].clipIds).toEqual([clip.id]); expect(await fs.readFile(source)).toEqual(bytes);
    await projects.undo(projectId); expect(projects.getProject(projectId)!.tracks[clip.trackId]).toBeUndefined(); expect(projects.getProject(projectId)!.clips[clip.id]).toBeUndefined(); expect(projects.getProject(projectId)!.assets).toEqual(before.assets);
  });
  describe('analysis input admission', () => {
    it.each(['oversized', 'recorded length', 'truncated', 'grown', 'read failure'] as const)('rejects %s analysis before creating artifacts or submitting a project transaction', async mode => {
      const handle = await fs.open(source, 'r'); handles.push(handle); const stat = handle.stat.bind(handle); vi.mocked(fs.open).mockResolvedValueOnce(handle); const close = vi.spyOn(handle, 'close'); const reads = vi.spyOn(handle, 'read'); const apply = vi.spyOn(projects, 'applyDerived'); const before = structuredClone(projects.getProject(projectId)); const artifactRoot = join(root, 'managed', 'analysis');
      if (mode === 'read failure') reads.mockRejectedValueOnce(new Error('Injected analysis read failure.'));
      else vi.spyOn(handle, 'stat').mockImplementationOnce(async () => { const info = await stat(); if (mode === 'oversized' || mode === 'recorded length') Object.defineProperty(info, 'size', { value: mode === 'oversized' ? 256 * 1024 * 1024 + 1 : bytes.length + 1 }); else await fs.truncate(source, mode === 'truncated' ? bytes.length - 1 : bytes.length + 1); return info; });
      const error = mode === 'oversized' ? '256 MiB per-source limit' : mode === 'recorded length' ? 'recorded asset identity' : mode === 'read failure' ? 'Injected analysis read failure' : 'size changed while reading';
      await expect(media.analyze(projectId, assetId)).rejects.toThrow(error); expect(close).toHaveBeenCalledOnce(); if (mode === 'oversized' || mode === 'recorded length') expect(reads).not.toHaveBeenCalled(); expect(apply).not.toHaveBeenCalled(); expect(projects.getProject(projectId)).toEqual(before); await expect(fs.access(artifactRoot)).rejects.toMatchObject({ code: 'ENOENT' });
    });
    it('rejects different valid same-length bytes before writing analysis artifacts', async () => {
      await fs.writeFile(source, encodeFloat32Wav([new Float32Array(441).fill(0.9)], 44100)); const before = structuredClone(projects.getProject(projectId)); const apply = vi.spyOn(projects, 'applyDerived'); await expect(media.analyze(projectId, assetId)).rejects.toThrow('recorded asset identity'); expect(apply).not.toHaveBeenCalled(); expect(projects.getProject(projectId)).toEqual(before); await expect(fs.access(join(root, 'managed', 'analysis'))).rejects.toMatchObject({ code: 'ENOENT' });
    });
    it('registers the three admitted analysis artifacts atomically and retains them on canonical undo', async () => {
      const before = projects.getProject(projectId)!; const result = await media.analyze(projectId, assetId); const ids = [result.analysisAssetId, result.waveformAssetId, result.spectrogramAssetId]; const paths = ids.map(id => projects.getAssetSource(projectId, id)!); expect(projects.getProject(projectId)!.revision).toBe(before.revision + 1); expect(ids.every(id => projects.getProject(projectId)!.assets[id].kind === 'analysis')).toBe(true); expect(projects.getProject(projectId)!.tracks).toEqual(before.tracks); expect(result.analysis.waveform.some(bin => bin.rms > 0.09)).toBe(true); expect(await fs.readFile(source)).toEqual(bytes);
      await projects.undo(projectId); expect(projects.getProject(projectId)!.assets).toEqual(before.assets); for (const path of paths) await expect(fs.access(path)).resolves.toBeUndefined();
    });
  });

});
