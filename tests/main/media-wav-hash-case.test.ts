import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createProject, createTrack, entityBase, validateProject, type AIMuseProject, type AudioClip, type MediaAsset } from '@aimuse/core';
import { MediaManager } from '../../src/main/media-manager';
import { ProjectService } from '../../src/main/project-service';
import { encodeFloat32Wav } from '../../src/main/wav';
import type { AuthorityManager } from '../../src/main/authority-manager';
import * as Reads from '../../src/main/read-wav-bytes';
import * as Persistence from '../../src/main/persistence';

const operations = ['analysis', 'trim', 'placement', 'processed'] as const;
type ReadOperation = typeof operations[number];

describe('schema-valid verified WAV digest spelling', () => {
  let root: string; let sequence = 0;
  beforeAll(async () => { root = process.env.AIMUSE_WAV_HASH_CASE_EVIDENCE_DIR ?? await mkdtemp(join(tmpdir(), 'aimuse-wav-hash-case-')); await mkdir(root, { recursive: true }); });
  afterEach(() => vi.restoreAllMocks());

  async function fixture(spelling: 'lowercase' | 'uppercase' | 'mixed-case') {
    const directory = await mkdtemp(join(root, `source-${sequence++}-`)); const source = join(directory, 'Source.wav'); const managed = join(directory, 'managed');
    const left = new Float32Array(4096); left.fill(0.25, 128, 2048); const bytes = encodeFloat32Wav([left, left.map(sample => -sample)], 48000, false); await writeFile(source, bytes);
    const digest = createHash('sha256').update(bytes).digest('hex'); const sha256 = spelling === 'uppercase' ? digest.toUpperCase() : spelling === 'mixed-case' ? digest.replace(/[a-f]/g, (character, offset: number) => offset % 2 ? character.toUpperCase() : character) : digest;
    const project = createProject('song'); const track = createTrack('audio', 'Verified source', '#abc'); track.routing.outputTrackId = project.trackOrder.at(-1)!; project.tracks[track.id] = track; project.trackOrder.splice(project.trackOrder.length - 1, 0, track.id);
    const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Source.wav', mimeType: 'audio/wav', sha256, byteLength: bytes.length, storage: 'linked', externalPath: source, sampleRate: 48000, channels: 2, durationSamples: 4096, source: 'import' };
    const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', trackId: track.id, assetId: asset.id, name: 'Existing clip', color: track.color, startTick: 480, durationTicks: 164, muted: false, gainDb: 0, loopEnabled: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, sourceStartSample: 0, sourceDurationSamples: 4096, reverse: false, transposeSemitones: 0, stretchMode: 'repitch', warpMarkers: [] };
    project.assets[asset.id] = asset; project.clips[clip.id] = clip; track.clipIds.push(clip.id);
    const parsed = validateProject(project); expect(parsed.assets[asset.id].sha256).toBe(sha256);
    // Real schema/reducer/service queue; all graph/journal/trace dependencies are inert.
    // No AudioEngine instance, ProjectService.initialize, device or native helper starts.
    const audio = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) });
    const journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) }; const trace = { append: vi.fn(async () => undefined) };
    const projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(directory, 'unused-checkpoints'), audio, journal, trace } as unknown as ConstructorParameters<typeof ProjectService>[0]);
    const state = projects as unknown as { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
    state.projects.set(parsed.id, parsed); state.operationIds.set(parsed.id, new Map()); state.changes.set(parsed.id, []); state.activeProjectId = parsed.id; projects.registerAssetSource(asset.id, source);
    const media = new MediaManager(managed, projects, {} as AuthorityManager);
    return { directory, source, managed, bytes, digest, sha256, asset, clip, track, projects, media, audio, journal, trace, projectId: parsed.id };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const read = (h: Fixture, operation: ReadOperation) => {
    const current = h.projects.getProject(h.projectId)!;
    if (operation === 'analysis') return h.media.analyze(h.projectId, h.asset.id);
    if (operation === 'trim') return h.media.findSourceTrim({ projectId: h.projectId, assetId: h.asset.id, expectedAssetRevision: h.asset.revision, expectedAssetSha256: h.digest, sourceStartFrame: 0, sourceEndFrame: 4096, thresholdDb: -60, preRollMilliseconds: 0, postRollMilliseconds: 0 });
    if (operation === 'placement') return h.media.createAudioClip(h.projectId, h.asset.id, h.track.id, 960);
    return h.media.processedWaveform({ projectId: h.projectId, expectedProjectRevision: current.revision, clipId: h.clip.id, expectedClipRevision: current.clips[h.clip.id].revision, expectedAssetRevision: h.asset.revision, expectedAssetSha256: h.digest });
  };
  const unchangedEffects = (h: Fixture, before: AIMuseProject) => {
    expect(h.projects.getProject(h.projectId)).toEqual(before); expect(h.audio.prepareProject).not.toHaveBeenCalled(); expect(h.audio.commitPreparedProject).not.toHaveBeenCalled(); expect(h.journal.appendTransaction).not.toHaveBeenCalled(); expect(h.trace.append).not.toHaveBeenCalled();
  };

  it.each(['lowercase', 'uppercase', 'mixed-case'] as const)('accepts %s digest spelling through analysis, trim, placement and processed waveforms without rewriting identity', async spelling => {
    const h = await fixture(spelling); if (spelling !== 'lowercase') expect(h.sha256).not.toBe(h.digest); if (spelling === 'mixed-case') expect(h.sha256).not.toBe(h.digest.toUpperCase());
    const originalAsset = structuredClone(h.asset); const analysis = await h.media.analyze(h.projectId, h.asset.id); expect(analysis.analysis).toMatchObject({ assetId: h.asset.id, sampleRate: 48000, channels: 2, durationSamples: 4096 }); expect(analysis.analysis.waveform.some(bin => bin.max === 0.25 && bin.min === -0.25)).toBe(true);
    const current = h.projects.getProject(h.projectId)!; const ids = [analysis.analysisAssetId, analysis.waveformAssetId, analysis.spectrogramAssetId]; expect(ids.every(id => current.assets[id].kind === 'analysis')).toBe(true); expect(current.revision).toBe(1); expect(current.activity.at(-1)!.actor.kind).toBe('human');
    const json = JSON.parse(await readFile(h.projects.getAssetSource(h.projectId, analysis.analysisAssetId)!, 'utf8')); expect(json.assetId).toBe(h.asset.id); for (const id of ids) expect((await readFile(h.projects.getAssetSource(h.projectId, id)!)).length).toBeGreaterThan(0);
    const trim = await h.media.findSourceTrim({ projectId: h.projectId, assetId: h.asset.id, expectedAssetRevision: 0, expectedAssetSha256: h.digest, sourceStartFrame: 0, sourceEndFrame: 4096, thresholdDb: -60, preRollMilliseconds: 0, postRollMilliseconds: 0 }); expect(trim).toMatchObject({ sourceSha256: h.sha256, activity: { startFrame: 128, endFrame: 2048 }, trim: { startFrame: 128, endFrame: 2048 } }); expect(h.projects.getProject(h.projectId)).toEqual(current);
    const placed = await h.media.createAudioClip(h.projectId, h.asset.id, h.track.id, 960); expect(placed).toMatchObject({ assetId: h.asset.id, trackId: h.track.id, startTick: 960, sourceStartSample: 0, sourceDurationSamples: 4096 }); expect(h.projects.getProject(h.projectId)!.revision).toBe(2);
    const beforeWaveform = h.projects.getProject(h.projectId)!; const processed = await h.media.processedWaveform({ projectId: h.projectId, expectedProjectRevision: beforeWaveform.revision, clipId: h.clip.id, expectedClipRevision: h.clip.revision, expectedAssetRevision: 0, expectedAssetSha256: h.digest }); expect(processed).toMatchObject({ assetSha256: h.sha256, sourceSha256: h.sha256, channels: 2 }); expect(processed.peaks.some(peak => peak > 0)).toBe(true); expect(h.projects.getProject(h.projectId)).toEqual(beforeWaveform);
    expect(h.projects.getProject(h.projectId)!.assets[h.asset.id]).toEqual(originalAsset); expect(await readFile(h.source)).toEqual(h.bytes); expect(h.journal.appendTransaction).toHaveBeenCalledTimes(2); expect(h.audio.prepareProject).toHaveBeenCalledTimes(2); expect(h.projects.snapshot().canUndo).toBe(true);
  });

  const faults = operations.flatMap(operation => (['changed bytes', 'changed length'] as const).map(fault => ({ operation, fault })));
  it.each(faults)('rejects $fault for $operation despite uppercase identity, then permits an explicit fresh read', async ({ operation, fault }) => {
    const h = await fixture('uppercase'); const changed = fault === 'changed length' ? Buffer.concat([h.bytes, Buffer.from([0])]) : Buffer.from(h.bytes); if (fault === 'changed bytes') changed.writeFloatLE(0.5, 58); await writeFile(h.source, changed); const before = h.projects.getProject(h.projectId)!;
    await expect(read(h, operation)).rejects.toThrow('recorded asset identity'); unchangedEffects(h, before); expect(await readFile(h.source)).toEqual(changed); await expect(access(h.managed)).rejects.toMatchObject({ code: 'ENOENT' });
    await writeFile(h.source, h.bytes); await expect(read(h, operation)).resolves.toBeDefined(); expect(await readFile(h.source)).toEqual(h.bytes); expect(h.projects.getProject(h.projectId)!.assets[h.asset.id]).toEqual(h.asset);
  });

  it.each(operations)('retains captured source-path guards for uppercase %s after verified bytes return', async operation => {
    const h = await fixture('uppercase'); const redirected = join(h.directory, 'Redirected.wav'); await writeFile(redirected, h.bytes); const before = h.projects.getProject(h.projectId)!;
    const originalRead = Reads.readBoundedWavBytes; let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); let entered!: () => void; const started = new Promise<void>(resolve => { entered = resolve; });
    vi.spyOn(Reads, 'readBoundedWavBytes').mockImplementationOnce(async (...args) => { const bytes = await originalRead(...args); entered(); await gate; return bytes; }); const writes = vi.spyOn(Persistence, 'atomicWriteFile');
    const pending = read(h, operation); const settled = pending.then(value => ({ value }), error => ({ error }));
    try {
      await started; h.projects.registerAssetSource(h.asset.id, redirected); release(); const outcome = await settled; expect('error' in outcome).toBe(true); if (!('error' in outcome)) throw new Error('Changed source unexpectedly settled.'); expect(String(outcome.error)).toContain('changed'); unchangedEffects(h, before);
      if (operation === 'analysis') { expect(writes).toHaveBeenCalledTimes(3); for (const [file] of writes.mock.calls) expect((await readFile(file)).length).toBeGreaterThan(0); } else expect(writes).not.toHaveBeenCalled();
      expect(await readFile(h.source)).toEqual(h.bytes); expect(await readFile(redirected)).toEqual(h.bytes); h.projects.registerAssetSource(h.asset.id, h.source); await expect(read(h, operation)).resolves.toBeDefined(); expect(h.projects.getProject(h.projectId)!.assets[h.asset.id]).toEqual(h.asset);
    } finally { release(); await settled; }
  });
});
