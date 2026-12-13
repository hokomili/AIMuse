import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createId, endTickAfterSeconds, entityBase, HUMAN_ACTOR, nowIso, type AsyncJob, type ProjectOperation, type SfxDeliverable } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { ExportManager } from '../../src/main/export-manager';
import { RecoveryJournal } from '../../src/main/journal';
import { McpHost } from '../../src/main/mcp-host';
import { MediaManager } from '../../src/main/media-manager';
import { PluginManager } from '../../src/main/plugin-manager';
import { ProjectService } from '../../src/main/project-service';
import * as SfxProcessing from '../../src/main/sfx-processing';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { inspectWav } from '../../src/main/wav-inspection';

const raw = encodeFloat32Wav([Float32Array.from({ length: 2048 }, (_, i) => Math.sin(i / 11) * 0.2), Float32Array.from({ length: 2048 }, (_, i) => Math.cos(i / 17) * 0.1)], 48000);

describe('captured processed SFX preview', () => {
  let root: string; let audio: AudioEngineController; let projects: ProjectService; let host: McpHost; let exports: ExportManager; let item: SfxDeliverable; let projectId: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'aimuse-sfx-preview-')); audio = new AudioEngineController();
    projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio });
    const authority = new AuthorityManager(); const media = new MediaManager(join(root, 'managed'), projects, authority); const plugins = new PluginManager(join(root, 'plugins.json'), undefined, projects, authority); exports = new ExportManager(projects, audio, authority);
    host = new McpHost({ appVersion: 'test', profileId: '1'.repeat(64), portSettingsPath: join(root, 'mcp-port.json'), cacheRoot: join(root, 'managed'), projects, audio, authority, media, plugins, exports });
    await projects.initialize(); projectId = projects.getActiveProject()!.id;
    item = { ...entityBase('sfx'), name: 'Loop fixture', startTick: 120, endTick: 960, targetLufs: -18, tailMilliseconds: 500, seamlessLoop: true, loopStartSample: 200, loopEndSample: 1500, tags: [], namingTemplate: '{name}-{index}', variantCount: 2, variation: { seed: 314, pitchRangeSemitones: 5, gainRangeDb: 3, timingRangeMilliseconds: 2 }, exportFormat: 'wav' };
    await edit([{ kind: 'sfx-deliverable.add', deliverable: item }]);
    vi.spyOn(audio, 'render').mockImplementation(async (_project, path) => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, raw); return { destination: path, durationSamples: 2048, warnings: ['Injected render warning.'] }; });
  });
  afterEach(async () => { await host.stop(); await audio.stop(); vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });
  async function edit(operations: ProjectOperation[]) {
    const result = await projects.apply({ id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'SFX preview fixture', createdAt: nowIso(), operations, checkpointPolicy: 'none' }, HUMAN_ACTOR); expect(result.status).toBe('committed');
  }
  async function jobWhen(id: string, predicate: (job: AsyncJob) => boolean = job => ['completed', 'failed'].includes(job.status)) {
    await expect.poll(() => predicate(projects.getJob(id)!), { timeout: 5000 }).toBe(true); return projects.getJob(id)!;
  }
  const request = (variantIndex = 1) => ({ projectId, sfx: { deliverableId: item.id, expectedRevision: projects.getProject(projectId)!.sfxDeliverables[item.id].revision, variantIndex } });

  it.each([1, 2])('retains exact export bytes for loop variant %i with attributed frame metadata and unchanged source content', async variantIndex => {
    const native = vi.spyOn(audio, 'start'); const before = projects.getProject(projectId)!;
    const preview = await jobWhen(host.renderProjectMedia(request(variantIndex)).jobId); expect(preview.status).toBe('completed');
    const result = preview.result as { assetId: string; renderSubject: unknown; sfxProcessing: string; warnings: string[] };
    expect(result).toMatchObject({ sfxProcessing: 'completed', renderSubject: { projectId, revision: before.revision, startTick: item.startTick, endTick: item.endTick, sfx: { deliverable: before.sfxDeliverables[item.id], variantIndex } } }); expect(result.warnings).toContain('Injected render warning.');
    const current = projects.getProject(projectId)!; const asset = current.assets[result.assetId];
    expect(asset).toMatchObject({ kind: 'audition', createdBy: HUMAN_ACTOR.id, source: 'render', durationSamples: 1300, channels: 2, sampleRate: 48000, sampleLoop: { startFrame: 0, endFrame: 1300 } });
    const bytes = await readFile(asset.externalPath!); expect(asset.sha256).toBe(createHash('sha256').update(bytes).digest('hex')); expect(inspectWav(bytes).sampleLoop).toEqual(asset.sampleLoop);
    expect(current.sfxDeliverables).toEqual(before.sfxDeliverables); expect(current.clips).toEqual(before.clips);
    const destination = join(root, 'batch'); const batch = await jobWhen(exports.start({ projectId, kind: 'sfx-batch', destination }).jobId); expect(batch.status).toBe('completed');
    expect(bytes).toEqual(await readFile(join(destination, `Loop fixture-${String(variantIndex).padStart(2, '0')}.wav`))); expect(native).not.toHaveBeenCalled();
  });
  it('uses captured one-shot tail timing and omits loop metadata', async () => {
    await edit([{ kind: 'sfx-deliverable.update', deliverableId: item.id, changes: { seamlessLoop: false } }]); const before = projects.getProject(projectId)!;
    const job = await jobWhen(host.renderProjectMedia(request()).jobId); const result = job.result as { assetId: string; renderSubject: { endTick: number } };
    expect(result.renderSubject.endTick).toBe(endTickAfterSeconds(before, item.endTick, 0.5));
    const asset = projects.getProject(projectId)!.assets[result.assetId]; expect(asset.durationSamples).toBe(2048); expect(asset.sampleLoop).toBeUndefined(); expect(inspectWav(await readFile(asset.externalPath!)).sampleLoop).toBeUndefined();
  });
  it.each([1, 2])('retains identical named-cue bytes and complete loss records in preview and batch variant %i', async variantIndex => {
    const points = [
      { name: 'Impact', tick: 136 }, { name: 'Écho', tick: 140 }, { name: '尾音', tick: 144 },
      { name: 'Before crop', tick: 120 }, { name: 'Ranged cue', tick: 145, endTick: 146 }, { name: 'Outside', tick: 119 }, { name: 'End excluded', tick: 960 },
    ].map(value => ({ ...entityBase('marker'), color: '#ff8800', kind: 'cue' as const, ...value }));
    await edit(points.map(marker => ({ kind: 'marker.add', marker }))); const before = projects.getProject(projectId)!;
    const preview = await jobWhen(host.renderProjectMedia(request(variantIndex)).jobId);
    const result = preview.result as Pick<SfxProcessing.ProcessedSfxWav, 'cuePoints' | 'cueOmissions'> & { assetId: string; warnings: string[] };
    expect(result.cuePoints.map(cue => cue.marker)).toEqual(points.slice(0, 3).map(marker => before.markers[marker.id])); expect(result.cueOmissions.map(cue => cue.marker)).toEqual(points.slice(3, 5).map(marker => before.markers[marker.id])); expect(result.cuePoints[2]).toMatchObject({ labelOmission: expect.stringContaining('ISO-8859-1') }); expect(result.cuePoints[2].label).toBeUndefined(); expect(result.warnings).toContainEqual(expect.stringContaining('尾音'));
    const asset = projects.getProject(projectId)!.assets[result.assetId]; const bytes = await readFile(asset.externalPath!);
    let table: Buffer | undefined; for (let offset = 12; offset < bytes.length;) { const size = bytes.readUInt32LE(offset + 4); if (bytes.toString('ascii', offset, offset + 4) === 'cue ') table = bytes.subarray(offset + 8, offset + 8 + size); offset += 8 + size + size % 2; }
    expect(table?.readUInt32LE(0)).toBe(3); expect(result.cuePoints.map((cue, i) => [table!.readUInt32LE(4 + i * 24), table!.readUInt32LE(24 + i * 24)])).toEqual(result.cuePoints.map(cue => [cue.cueId, cue.frame]));
    const destination = join(root, 'cued-batch'); const batch = await jobWhen(exports.start({ projectId, kind: 'sfx-batch', destination }).jobId); expect(batch.status).toBe('completed');
    expect(bytes).toEqual(await readFile(join(destination, `Loop fixture-${String(variantIndex).padStart(2, '0')}.wav`)));
    const manifest = JSON.parse(await readFile(join(destination, 'sfx-export.json'), 'utf8')) as { files: Array<Record<string, unknown>> };
    expect(manifest.files[variantIndex - 1]).toMatchObject({ cuePoints: result.cuePoints, cueOmissions: result.cueOmissions }); expect(projects.getProject(projectId)!.markers).toEqual(before.markers);
  });
  it('keeps captured cue names and positions when markers change during a pending render', async () => {
    const marker = { ...entityBase('marker'), kind: 'cue' as const, name: 'Original cue', tick: 136, color: '#ff8800' }; await edit([{ kind: 'marker.add', marker }]);
    const before = projects.getProject(projectId)!; let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    vi.mocked(audio.render).mockImplementation(async (_project, path) => { await gate; await mkdir(dirname(path), { recursive: true }); await writeFile(path, raw); return { destination: path, durationSamples: 2048, warnings: [] }; });
    const { jobId } = host.renderProjectMedia(request()); await edit([{ kind: 'marker.update', markerId: marker.id, changes: { name: 'New cue', tick: 148 }, expectedRevision: marker.revision }]); release();
    const job = await jobWhen(jobId); expect(job.status).toBe('completed'); expect(job.result).toMatchObject({ cuePoints: [{ marker: before.markers[marker.id], sourceFrame: 400, frame: 200 }] }); expect(projects.getProject(projectId)!.markers[marker.id].name).toBe('New cue');
  });
  it('keeps the original deliverable and processing snapshot across live edits during rendering', async () => {
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    vi.mocked(audio.render).mockImplementation(async (_project, path) => { await gate; await mkdir(dirname(path), { recursive: true }); await writeFile(path, raw); return { destination: path, durationSamples: 2048, warnings: [] }; });
    const before = projects.getProject(projectId)!; const { jobId } = host.renderProjectMedia(request(2));
    await edit([{ kind: 'sfx-deliverable.update', deliverableId: item.id, changes: { name: 'New loop', targetLufs: -24, loopStartSample: 400, loopEndSample: 1000, variation: { ...item.variation, seed: 999 } } }]); release();
    const job = await jobWhen(jobId); const result = job.result as { assetId: string; renderSubject: { sfx: { deliverable: SfxDeliverable } } }; expect(result.renderSubject.sfx.deliverable).toEqual(before.sfxDeliverables[item.id]);
    const asset = projects.getProject(projectId)!.assets[result.assetId]; expect(asset.name).toContain('Loop fixture variant 2'); expect(asset.durationSamples).toBe(1300);
    const reference = join(root, 'reference.wav'); await writeFile(reference, raw); await SfxProcessing.processSfxWav(reference, before.sfxDeliverables[item.id], 2, before); expect(await readFile(asset.externalPath!)).toEqual(await readFile(reference)); expect(projects.getProject(projectId)!.sfxDeliverables[item.id].name).toBe('New loop');
  });
  it('rejects stale, missing, unsupported and malformed selections before job or render creation', async () => {
    const valid = request(); const before = projects.listJobs().length;
    for (const invalid of [
      { ...valid, sfx: { ...valid.sfx, expectedRevision: -1 } }, { ...valid, sfx: { ...valid.sfx, expectedRevision: valid.sfx.expectedRevision + 1 } }, { ...valid, sfx: { ...valid.sfx, deliverableId: 'missing' } },
      { ...valid, sfx: { ...valid.sfx, variantIndex: 0 } }, { ...valid, sfx: { ...valid.sfx, variantIndex: 3 } }, { ...valid, sfx: { ...valid.sfx, variantIndex: 1.5 } }, { ...valid, sfx: { ...valid.sfx, extra: true } }, { ...valid, startTick: 0, endTick: 960 }, { ...valid, destination: root },
    ]) expect(() => host.renderProjectMedia(invalid)).toThrow();
    await edit([{ kind: 'sfx-deliverable.update', deliverableId: item.id, changes: { exportFormat: 'flac' } }]); expect(() => host.renderProjectMedia(request())).toThrow(/Choose WAV/);
    expect(projects.listJobs()).toHaveLength(before); expect(audio.render).not.toHaveBeenCalled();
  });
  it('reports a retained failed processing output without registering an invalid preview asset', async () => {
    await edit([{ kind: 'sfx-deliverable.update', deliverableId: item.id, changes: { loopEndSample: 3000 } }]); const before = projects.getProject(projectId)!;
    const job = await jobWhen(host.renderProjectMedia(request()).jobId); expect(job).toMatchObject({ status: 'failed', result: { sfxProcessing: 'running', partial: { cache: 'retained', project: 'unchanged' } } }); expect(job.message).toMatch(/exceeds the rendered/);
    expect(projects.getProject(projectId)!.assets).toEqual(before.assets);
  });
  it('keeps cancellation terminal while in-flight processing settles and retains its exact processed cache without asset registration', async () => {
    const original = SfxProcessing.processSfxWav; let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    const process = vi.spyOn(SfxProcessing, 'processSfxWav').mockImplementation(async (...args) => { await gate; return original(...args); });
    const before = projects.getProject(projectId)!; const { jobId } = host.renderProjectMedia(request()); await expect.poll(() => process.mock.calls.length).toBe(1); host.cancelJob(jobId); release();
    const job = await jobWhen(jobId, value => value.status === 'cancelled' && (value.result as { sfxProcessing?: string }).sfxProcessing === 'completed'); expect(job).toMatchObject({ status: 'cancelled', cancellable: false, result: { partial: { cache: 'retained', project: 'unchanged' } } });
    expect(projects.getProject(projectId)!.assets).toEqual(before.assets); const bytes = await readFile(process.mock.calls[0][0]); expect(inspectWav(bytes).sampleLoop).toEqual({ startFrame: 0, endFrame: 1300 }); expect(decodeWav(bytes).frames).toBe(1300);
  });
});
