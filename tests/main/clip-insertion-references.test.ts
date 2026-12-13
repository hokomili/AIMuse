import { describe, expect, it, vi } from 'vitest';
import { createProject, createTrack, entityBase, HUMAN_ACTOR, type AIMuseProject, type Actor, type AudioClip, type ProjectOperation } from '@aimuse/core';
import { ProjectService } from '../../src/main/project-service';
import type { HumanLock } from '../../src/common/contracts';
import { makeMidiClip, transaction } from '../../src/renderer/editor-helpers';

const AGENT: Actor = { id: 'insertion-agent', kind: 'agent', name: 'Insertion fixture', color: '#abc' };

// Only in-memory admission is exercised. No engine instance, initialization, file I/O or process is started.
function fixture(audio = false) {
  const project = createProject('song'); const track = audio ? createTrack('audio', 'Paste audio', '#abc') : project.tracks[project.trackOrder[0]];
  if (audio) { project.tracks[track.id] = track; project.trackOrder.push(track.id); }
  const source = { ...entityBase('asset'), kind: 'audio' as const, name: 'Source.wav', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 172, storage: 'embedded' as const, sampleRate: 48000, channels: 1, durationSamples: 64, source: 'import' as const }; if (audio) project.assets[source.id] = source;
  const clip = audio ? { ...entityBase('clip'), kind: 'audio', trackId: track.id, assetId: source.id, name: 'Paste audio', color: '#abc', startTick: 960, durationTicks: 960, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, sourceStartSample: 0, sourceDurationSamples: 64, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] } as AudioClip : makeMidiClip(track.id, 960);
  const operation: Extract<ProjectOperation, { kind: 'clip.add' }> = { kind: 'clip.add', clip, expectedTrackReference: { revision: track.revision, kind: track.kind, createdAt: track.createdAt, createdBy: track.createdBy } };
  if (audio) operation.expectedAssetReference = { revision: source.revision, kind: source.kind, createdAt: source.createdAt, createdBy: source.createdBy, sha256: source.sha256, byteLength: source.byteLength, sampleRate: source.sampleRate, channels: source.channels, durationSamples: source.durationSamples };
  const effects = { audio: { on: vi.fn(), prepareProject: vi.fn(), commitPreparedProject: vi.fn() }, journal: { appendTransaction: vi.fn() }, trace: { append: vi.fn() } };
  const service = new ProjectService({ appVersion: 'fixture', checkpointRoot: 'unused-fixture-path', ...effects } as unknown as ConstructorParameters<typeof ProjectService>[0]);
  const state = service as unknown as { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; locks: Map<string, HumanLock> }; state.projects.set(project.id, project); state.operationIds.set(project.id, new Map());
  const lock: HumanLock = { id: 'fixture-lock', projectId: project.id, actorId: HUMAN_ACTOR.id, entityIds: [], range: { trackId: track.id, startTick: 960, endTick: 1920 }, phase: 'gesture', acquiredAt: '2020-01-01T00:00:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z' }; state.locks.set(lock.id, lock);
  const edit = transaction(project, 'Protected insertion', [operation]);
  const unchanged = (before: AIMuseProject) => { expect(service.getProject(project.id)).toEqual(before); expect(state.operationIds.get(project.id)?.size).toBe(0); expect(effects.audio.prepareProject).not.toHaveBeenCalled(); expect(effects.audio.commitPreparedProject).not.toHaveBeenCalled(); expect(effects.journal.appendTransaction).not.toHaveBeenCalled(); expect(effects.trace.append).not.toHaveBeenCalled(); };
  return { project, track, source, operation, service, state, lock, edit, unchanged };
}

describe('human protection precedes captured insertion reference conflicts', () => {
  it.each(['track revision', 'track identity', 'asset revision', 'asset identity'] as const)('keeps the timeline human lock ahead of stale %s without installing the discarded preview', async field => {
    const h = fixture(field.startsWith('asset')); if (field === 'track revision') h.track.revision++; else if (field === 'track identity') h.track.createdBy = 'replacement'; else if (field === 'asset revision') h.source.revision++; else h.source.sha256 = 'b'.repeat(64);
    const before = structuredClone(h.project); expect(await h.service.apply(h.edit, AGENT)).toMatchObject({ status: 'locked' }); h.unchanged(before);
    h.state.locks.clear(); expect(await h.service.apply(h.edit, AGENT)).toMatchObject({ status: 'conflict', conflict: { retryable: field.endsWith('revision') } }); h.unchanged(before);
  });

  it('does not invent a lock for an unrelated track range', async () => {
    const h = fixture(); h.track.createdBy = 'replacement'; h.lock.range!.trackId = h.project.trackOrder[1]; const before = structuredClone(h.project);
    expect(await h.service.apply(h.edit, AGENT)).toMatchObject({ status: 'conflict', message: expect.stringContaining('Target track reference changed') }); h.unchanged(before);
  });

  it('retains invalid proposed-content conflict instead of treating a stale read as a lock', async () => {
    const h = fixture(true); h.source.sha256 = 'b'.repeat(64); h.operation.clip.startTick = Number.MAX_SAFE_INTEGER; const before = structuredClone(h.project);
    expect(await h.service.apply(h.edit, AGENT)).toMatchObject({ status: 'conflict' }); h.unchanged(before);
  });

  it('retains human actor stale-reference rejection without adopting agent lock precedence', async () => {
    const h = fixture(); h.track.createdBy = 'replacement'; const before = structuredClone(h.project);
    expect(await h.service.apply(h.edit, HUMAN_ACTOR)).toMatchObject({ status: 'conflict', message: expect.stringContaining('Target track reference changed') }); h.unchanged(before);
  });

  it('protects insertion with matching references through actual admission without preparing audio', async () => {
    const h = fixture(true); const before = structuredClone(h.project); expect(await h.service.apply(h.edit, AGENT)).toMatchObject({ status: 'locked' }); h.unchanged(before);
  });
});
