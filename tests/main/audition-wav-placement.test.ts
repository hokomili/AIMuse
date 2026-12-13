import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createProject, createTrack, entityBase, validateProject, type AIMuseProject, type MediaAsset } from '@aimuse/core';
import { MediaManager } from '../../src/main/media-manager';
import { ProjectService } from '../../src/main/project-service';
import { encodeFloat32Wav } from '../../src/main/wav';
import type { AuthorityManager } from '../../src/main/authority-manager';
import * as Reads from '../../src/main/read-wav-bytes';

describe('deliberate audition WAV placement', () => {
  let root: string; let sequence = 0;
  beforeAll(async () => { root = process.env.AIMUSE_AUDITION_PLACEMENT_EVIDENCE_DIR ?? await mkdtemp(join(tmpdir(), 'aimuse-audition-placement-')); await mkdir(root, { recursive: true }); });
  afterEach(() => vi.restoreAllMocks());

  async function fixture(kind: MediaAsset['kind'] = 'audition', mimeType = 'audio/wav') {
    const directory = await mkdtemp(join(root, `source-${sequence++}-`)); const source = join(directory, 'Audition.wav');
    const channel = new Float32Array(4096).fill(0.25); const bytes = encodeFloat32Wav([channel, channel.map(sample => -sample)], 48000, false); await writeFile(source, bytes);
    const project = createProject('song'); const track = createTrack('audio', 'Existing audio', '#abc'); track.routing.outputTrackId = project.trackOrder.at(-1)!; project.tracks[track.id] = track; project.trackOrder.splice(project.trackOrder.length - 1, 0, track.id);
    const asset: MediaAsset = { ...entityBase('asset'), kind, name: 'Audition.wav', mimeType, sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'managed-cache', externalPath: source, sampleRate: 48000, channels: 2, durationSamples: 4096, source: 'render' };
    project.assets[asset.id] = asset; const parsed = validateProject(project);
    // The real service/reducer/history owns commits. Graph, journal and trace are inert;
    // no AudioEngine instance, ProjectService.initialize, device or native helper starts.
    const audio = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) });
    const journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) }; const trace = { append: vi.fn(async () => undefined) };
    const projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(directory, 'unused-checkpoints'), audio, journal, trace } as unknown as ConstructorParameters<typeof ProjectService>[0]);
    const state = projects as unknown as { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
    state.projects.set(parsed.id, parsed); state.operationIds.set(parsed.id, new Map()); state.changes.set(parsed.id, []); state.activeProjectId = parsed.id; projects.registerAssetSource(asset.id, source);
    const media = new MediaManager(join(directory, 'unused-managed'), projects, {} as AuthorityManager);
    return { directory, source, bytes, asset, track, projects, state, media, audio, journal, trace, projectId: parsed.id };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const noCommit = (h: Fixture, before: AIMuseProject) => {
    expect(h.projects.getProject(h.projectId)).toEqual(before); expect(h.audio.prepareProject).not.toHaveBeenCalled(); expect(h.audio.commitPreparedProject).not.toHaveBeenCalled(); expect(h.journal.appendTransaction).not.toHaveBeenCalled(); expect(h.trace.append).not.toHaveBeenCalled();
  };

  it('places the verified render on an existing audio track with human attribution and reversible history, preserving the audition asset', async () => {
    const h = await fixture(); const before = h.projects.getProject(h.projectId)!;
    expect(before.clips).toEqual({}); expect(h.projects.snapshot().canUndo).toBe(false);
    const clip = await h.media.createAudioClip(h.projectId, h.asset.id, h.track.id, 960);
    expect(clip).toMatchObject({ kind: 'audio', assetId: h.asset.id, trackId: h.track.id, startTick: 960, sourceStartSample: 0, sourceDurationSamples: 4096, createdBy: 'human-local' });
    const placed = h.projects.getProject(h.projectId)!; expect(placed.trackOrder).toEqual(before.trackOrder); expect(placed.tracks[h.track.id].clipIds).toEqual([clip.id]); expect(placed.assets).toEqual(before.assets); expect(placed.activity.at(-1)!.actor.kind).toBe('human'); expect(h.projects.snapshot().canUndo).toBe(true);
    expect((await h.projects.undo(h.projectId)).status).toBe('committed'); expect(h.projects.getProject(h.projectId)!.clips).toEqual(before.clips); expect(h.projects.getProject(h.projectId)!.assets).toEqual(before.assets);
    expect((await h.projects.redo(h.projectId)).status).toBe('committed'); const committed = placed.clips[clip.id]; const restored = h.projects.getProject(h.projectId)!.clips[clip.id]; expect(restored).toEqual({ ...committed, revision: committed.revision + 1, updatedAt: restored.updatedAt }); expect(Date.parse(restored.updatedAt)).toBeGreaterThanOrEqual(Date.parse(committed.updatedAt)); expect(h.projects.getProject(h.projectId)!.assets).toEqual(before.assets); expect(h.projects.getAssetSource(h.projectId, h.asset.id)).toBe(h.source); expect(await readFile(h.source)).toEqual(h.bytes);
  });

  it('adds a separate audio track before the master only on explicit placement, and undo removes both track and clip', async () => {
    const h = await fixture(); const before = h.projects.getProject(h.projectId)!; const master = before.trackOrder.find(id => before.tracks[id].kind === 'master')!;
    const clip = await h.media.createAudioClip(h.projectId, h.asset.id, undefined, 1440); const placed = h.projects.getProject(h.projectId)!; const expectedOrder = [...before.trackOrder]; expectedOrder.splice(expectedOrder.indexOf(master), 0, clip.trackId);
    expect(placed.trackOrder).toEqual(expectedOrder); expect(placed.tracks[clip.trackId]).toMatchObject({ kind: 'audio', name: 'Audition', clipIds: [clip.id], createdBy: 'human-local' }); expect(clip.startTick).toBe(1440); expect(placed.assets[h.asset.id]).toEqual(h.asset);
    expect((await h.projects.undo(h.projectId)).status).toBe('committed'); const undone = h.projects.getProject(h.projectId)!; expect(undone.trackOrder).toEqual(before.trackOrder); expect(undone.tracks[clip.trackId]).toBeUndefined(); expect(undone.clips[clip.id]).toBeUndefined(); expect(undone.assets).toEqual(before.assets); expect(await readFile(h.source)).toEqual(h.bytes);
  });

  it.each([{ kind: 'analysis', mime: 'audio/wav' }, { kind: 'midi', mime: 'audio/wav' }, { kind: 'audition', mime: 'audio/mpeg' }] as const)('rejects unsupported $kind / $mime before source reads or project effects', async ({ kind, mime }) => {
    const h = await fixture(kind, mime); const before = h.projects.getProject(h.projectId)!; const read = vi.spyOn(Reads, 'readBoundedWavBytes');
    await expect(h.media.createAudioClip(h.projectId, h.asset.id, undefined, 0)).rejects.toThrow('Audio asset does not exist.'); expect(read).not.toHaveBeenCalled(); noCommit(h, before);
  });

  it.each(['changed bytes', 'changed length'] as const)('rejects $fault without creating a track or clip, then allows an explicit repaired retry', async fault => {
    const h = await fixture(); const changed = fault === 'changed length' ? Buffer.concat([h.bytes, Buffer.from([0])]) : Buffer.from(h.bytes); if (fault === 'changed bytes') changed.writeFloatLE(0.5, 58); await writeFile(h.source, changed); const before = h.projects.getProject(h.projectId)!;
    await expect(h.media.createAudioClip(h.projectId, h.asset.id, undefined, 480)).rejects.toThrow('recorded asset identity'); noCommit(h, before);
    await writeFile(h.source, h.bytes); const clip = await h.media.createAudioClip(h.projectId, h.asset.id, undefined, 480); expect(clip.assetId).toBe(h.asset.id); expect(h.projects.getProject(h.projectId)!.assets[h.asset.id]).toEqual(h.asset);
  });

  it.each(['asset revision', 'asset deletion', 'source path'] as const)('rejects an in-flight $fault change instead of committing a stale render source', async fault => {
    const h = await fixture(); const read = Reads.readBoundedWavBytes; let rebound!: AIMuseProject;
    vi.spyOn(Reads, 'readBoundedWavBytes').mockImplementationOnce(async (...args) => {
      const bytes = await read(...args); rebound = structuredClone(h.projects.getProject(h.projectId)!);
      if (fault === 'asset revision') { rebound.assets[h.asset.id].revision++; rebound.assets[h.asset.id].name = 'Peer render.wav'; }
      if (fault === 'asset deletion') delete rebound.assets[h.asset.id];
      if (fault === 'source path') { const other = join(h.directory, 'Other.wav'); await writeFile(other, h.bytes); h.projects.registerAssetSource(h.asset.id, other); }
      h.state.projects.set(h.projectId, rebound); return bytes;
    });
    await expect(h.media.createAudioClip(h.projectId, h.asset.id, undefined, 480)).rejects.toThrow('Audio asset changed while it was being read; place it again.'); noCommit(h, rebound); expect(await readFile(h.source)).toEqual(h.bytes);
  });
});
