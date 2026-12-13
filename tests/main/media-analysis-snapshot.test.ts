import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, HUMAN_ACTOR, nowIso, type MediaAsset, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { RecoveryJournal } from '../../src/main/journal';
import { MediaManager } from '../../src/main/media-manager';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { encodeFloat32Wav } from '../../src/main/wav';

describe('persistent analysis source snapshot settlement', () => {
  let root: string; let audio: AudioEngineController; let projects: ProjectService; let media: MediaManager; let asset: MediaAsset; let projectId: string; let source: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'aimuse-analysis-snapshot-')); audio = new AudioEngineController(); projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio }); await projects.initialize(); projectId = projects.getActiveProjectId()!;
    const input = join(root, 'source.wav'); await writeFile(input, encodeFloat32Wav([new Float32Array(4096).fill(0.1)], 48000)); media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager()); const imported = (await media.importPaths(projectId, [input])).imported[0]; asset = imported.asset; source = imported.managedPath;
  });
  afterEach(async () => { vi.restoreAllMocks(); await audio.stop(); await rm(root, { recursive: true, force: true }); });
  const edit = (operations: ProjectOperation[]): ProjectTransaction => ({ id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Concurrent source fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations });

  it.each(['source replacement', 'source removal', 'source redirection', 'independent mix'] as const)('settles queued analysis against the current %s state and preserves cache files', async change => {
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); let entered!: () => void; const preparing = new Promise<void>(resolve => { entered = resolve; }); const prepare = audio.prepareProject.bind(audio); vi.spyOn(audio, 'prepareProject').mockImplementationOnce(async value => { entered(); await gate; return prepare(value); });
    const firstTrack = projects.getProject(projectId)!.trackOrder[0]; const operations: ProjectOperation[] = change === 'source replacement' ? [{ kind: 'asset.delete', assetId: asset.id }, { kind: 'asset.add', asset: { ...asset, name: 'Replacement', sha256: 'a'.repeat(64) } }] : change === 'source removal' ? [{ kind: 'asset.delete', assetId: asset.id }] : [{ kind: 'track.update', trackId: firstTrack, changes: { pan: 0.5 }, expectedRevision: 0 }];
    const concurrent = projects.apply(edit(operations), HUMAN_ACTOR); await preparing;
    let submitted!: () => void; const queued = new Promise<void>(resolve => { submitted = resolve; }); const apply = projects.apply.bind(projects); vi.spyOn(projects, 'apply').mockImplementation((transaction, ...args) => { const result = apply(transaction, ...args); if (transaction.label.startsWith('Analyze ')) submitted(); return result; }); const derive = projects.applyDerived.bind(projects); vi.spyOn(projects, 'applyDerived').mockImplementation((...args) => { const result = derive(...args); submitted(); return result; });
    const analysis = media.analyze(projectId, asset.id); const settled = analysis.then(value => ({ value }), error => ({ error }));
    try {
      await queued; const cache = join(root, 'managed', 'analysis'); const files = await readdir(cache); expect(files).toHaveLength(3); const saved = await Promise.all(files.map(name => readFile(join(cache, name)))); if (change === 'source redirection') projects.registerAssetSource(asset.id, join(root, 'redirected.wav')); release(); expect((await concurrent).status).toBe('committed'); const afterPeer = projects.getProject(projectId)!; const outcome = await settled;
      if (change === 'independent mix') { expect('value' in outcome).toBe(true); if (!('value' in outcome)) throw outcome.error; const ids = [outcome.value.analysisAssetId, outcome.value.waveformAssetId, outcome.value.spectrogramAssetId]; expect(ids.every(id => projects.getProject(projectId)!.assets[id].kind === 'analysis')).toBe(true); expect(projects.getProject(projectId)!.tracks[firstTrack].pan).toBe(0.5); expect(projects.getProject(projectId)!.revision).toBe(afterPeer.revision + 1); }
      else { expect('error' in outcome).toBe(true); if (!('error' in outcome)) throw new Error('Stale analysis unexpectedly registered.'); expect(String(outcome.error)).toContain('Audio asset changed'); expect(projects.getProject(projectId)).toEqual(afterPeer); expect(Object.values(afterPeer.assets).some(value => value.kind === 'analysis')).toBe(false); }
      expect(await Promise.all(files.map(name => readFile(join(cache, name))))).toEqual(saved); expect(await readFile(source)).toBeDefined();
    } finally { release(); await Promise.allSettled([concurrent, analysis]); }
  });
});
