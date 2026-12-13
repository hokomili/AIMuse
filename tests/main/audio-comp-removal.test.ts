import { EventEmitter } from 'node:events';
import { applyPatches } from 'immer';
import { describe, expect, it, vi } from 'vitest';
import { applyProjectTransaction, captureAudioCompPlayback, createProject, createTrack, entityBase, HUMAN_ACTOR, projectOperationSchema, validateProject, type AIMuseProject, type AudioClip, type AudioCompPlaybackCapture, type ProjectOperation } from '@aimuse/core';
import { transaction } from '../../src/renderer/editor-helpers';
import { ProjectService } from '../../src/main/project-service';

type GuardedDelete = Extract<ProjectOperation, { kind: 'comp-segment.delete' }> & { expectedAudioComp?: AudioCompPlaybackCapture };
function fixture() {
  const source = createProject('song'), track = source.tracks[source.trackOrder[0]]; track.kind = 'audio'; track.compPlaybackEnabled = true;
  const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Unused fixture source.wav', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 58, storage: 'linked' as const, externalPath: '/unused-comp-removal.wav' }; source.assets[asset.id] = asset;
  const lanes = [0, 1].map(index => ({ ...entityBase('take'), trackId: track.id, name: 'Lane ' + index, active: true, clipIds: [] as string[] }));
  const clips: AudioClip[] = [0, 1].map(index => ({ ...entityBase('clip'), kind: 'audio', trackId: track.id, name: 'Clip ' + index, color: track.color, startTick: 0, durationTicks: 1920, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, assetId: asset.id, sourceStartSample: 0, sourceDurationSamples: 16, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [], takeLaneId: lanes[0].id }));
  for (const clip of clips) { source.clips[clip.id] = clip; track.clipIds.push(clip.id); lanes[0].clipIds.push(clip.id); } for (const lane of lanes) source.takeLanes[lane.id] = lane;
  const segments = lanes.map((lane, index) => ({ ...entityBase('comp'), trackId: track.id, takeLaneId: lane.id, startTick: index * 960, endTick: index * 960 + 480 })); for (const segment of segments) source.compSegments[segment.id] = segment;
  const other = createTrack('audio', 'Independent', '#abc'); other.routing.outputTrackId = source.trackOrder.at(-1)!; source.tracks[other.id] = other; source.trackOrder.splice(1, 0, other.id);
  const project = validateProject(source); return { project, trackId: track.id, otherId: other.id, lanes: lanes.map(lane => project.takeLanes[lane.id]), clips: clips.map(clip => project.clips[clip.id] as AudioClip), segments: segments.map(segment => project.compSegments[segment.id]) };
}
function operation(h: ReturnType<typeof fixture>): GuardedDelete { return { kind: 'comp-segment.delete', segmentId: h.segments[0].id, expectedRevision: h.segments[0].revision, expectedAudioComp: captureAudioCompPlayback(h.project, h.trackId) }; }
function apply(project: AIMuseProject, op: GuardedDelete) { return applyProjectTransaction(project, transaction(project, 'Remove chosen comp record', [op])); }
function unchangedMembers(before: AIMuseProject, after: AIMuseProject) { expect(after.tracks).toEqual(before.tracks); expect(after.clips).toEqual(before.clips); expect(after.takeLanes).toEqual(before.takeLanes); expect(after.assets).toEqual(before.assets); }
function service(project: AIMuseProject) {
  const audio = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }), journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) }, trace = { append: vi.fn(async () => undefined) };
  const projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: '/unused-comp-removal-checkpoints', audio, journal, trace } as unknown as ConstructorParameters<typeof ProjectService>[0]); const state = projects as unknown as { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string }; state.projects.set(project.id, project); state.operationIds.set(project.id, new Map()); state.changes.set(project.id, []); state.activeProjectId = project.id; return { projects, audio, journal, trace, state };
}

describe('captured audio comp record removal', () => {
  it('removes only the captured record with exact raw inverse and no input/member/mode change', () => {
    const h = fixture(), before = structuredClone(h.project), result = apply(h.project, operation(h)); expect(h.project).toEqual(before); expect(result.project.compSegments).toEqual({ [h.segments[1].id]: h.segments[1] }); unchangedMembers(before, result.project); expect(result.project.tracks[h.trackId].compPlaybackEnabled).toBe(true); expect(applyPatches(result.project, result.inversePatches)).toEqual(before);
  });
  it('preserves legacy deletion admission when the optional complete guard is absent', () => {
    const h = fixture(), before = structuredClone(h.project), result = apply(h.project, { kind: 'comp-segment.delete', segmentId: h.segments[0].id, expectedRevision: 0 }); expect(result.project.compSegments[h.segments[0].id]).toBeUndefined(); unchangedMembers(before, result.project);
  });
  it('allows an explicit guarded removal to resolve an existing overlap without repairing other records', () => {
    const h = fixture(); h.segments[1].startTick = 200; const before = structuredClone(h.project), result = apply(h.project, operation(h)); expect(result.project.compSegments[h.segments[1].id]).toEqual(before.compSegments[h.segments[1].id]); unchangedMembers(before, result.project);
  });
  it('removes the final segment without selecting a lane disabling comp mode or inventing fallback', () => {
    const h = fixture(); delete h.project.compSegments[h.segments[1].id]; const before = structuredClone(h.project), result = apply(h.project, operation(h)); expect(result.project.compSegments).toEqual({}); unchangedMembers(before, result.project); expect(result.project.tracks[h.trackId].compPlaybackEnabled).toBe(true);
  });
  it('admits an independent other-track edit after capture while retaining its content', () => {
    const h = fixture(), op = operation(h); h.project.tracks[h.otherId].name = 'Peer independent name'; h.project.tracks[h.otherId].revision++; const before = structuredClone(h.project), result = apply(h.project, op); unchangedMembers(before, result.project); expect(result.project.compSegments[h.segments[0].id]).toBeUndefined();
  });
  it('accepts reordered captured sets while preserving musical membership arrays', () => {
    const h = fixture(), op = operation(h); op.expectedAudioComp!.segments.reverse(); op.expectedAudioComp!.lanes.reverse(); op.expectedAudioComp!.clips.reverse(); const before = structuredClone(h.project), result = apply(h.project, op); unchangedMembers(before, result.project);
  });
  it('strictly admits the optional complete guard with its matching selected segment revision', () => { const h = fixture(), op = operation(h); expect(projectOperationSchema('comp-segment.delete').safeParse(op).success).toBe(true); expect(projectOperationSchema('comp-segment.delete').parse(op)).toEqual(op); });
  for (const mismatch of ['missing segment', 'revision', 'track'] as const) it('refuses a schema-level captured ' + mismatch + ' mismatch', () => {
    const h = fixture(), op = operation(h); if (mismatch === 'missing segment') op.expectedAudioComp!.segments = []; if (mismatch === 'revision') op.expectedRevision = 1; if (mismatch === 'track') op.expectedAudioComp!.track.id = h.otherId;
    const result = projectOperationSchema('comp-segment.delete').safeParse(op); expect(result.success).toBe(false); if (!result.success) expect(result.error.message).toContain('Comp removal requires a captured segment and matching expected revision.');
  });
  for (const change of ['project creation', 'track creation', 'track revision', 'segment range', 'segment creation', 'segment add', 'segment delete', 'lane active', 'lane membership order', 'clip binding'] as const) it('refuses a captured peer ' + change + ' change before any input mutation', () => {
    const h = fixture(), op = operation(h);
    if (change === 'project creation') h.project.createdAt = '2000-01-01T00:00:00.000Z'; if (change === 'track creation') h.project.tracks[h.trackId].createdAt = '2000-01-01T00:00:00.000Z'; if (change === 'track revision') h.project.tracks[h.trackId].revision++;
    if (change === 'segment range') h.segments[0].endTick--; if (change === 'segment creation') h.segments[0].createdAt = '2000-01-01T00:00:00.000Z'; if (change === 'segment add') { const segment = { ...h.segments[1], ...entityBase('comp'), startTick: 1920, endTick: 2400 }; h.project.compSegments[segment.id] = segment; } if (change === 'segment delete') delete h.project.compSegments[h.segments[1].id]; if (change === 'lane active') h.lanes[0].active = false; if (change === 'lane membership order') h.lanes[0].clipIds.reverse();
    if (change === 'clip binding') { h.clips[0].takeLaneId = h.lanes[1].id; h.lanes[0].clipIds = [h.clips[1].id]; h.lanes[1].clipIds = [h.clips[0].id]; }
    const before = structuredClone(h.project); expect(() => apply(h.project, op)).toThrow('Captured audio comp structure changed'); expect(h.project).toEqual(before);
  });
  it('commits through real serialized service attribution and supports ordinary undo redo without native use', async () => {
    const h = fixture(), before = structuredClone(h.project), s = service(h.project), op = operation(h), result = await s.projects.apply(transaction(h.project, 'Remove chosen comp record', [op])); expect(result.status).toBe('committed'); expect(s.projects.getProject(h.project.id)!.compSegments[op.segmentId]).toBeUndefined(); unchangedMembers(before, s.projects.getProject(h.project.id)!); expect(s.projects.getProject(h.project.id)!.activity.at(-1)?.actor.id).toBe(HUMAN_ACTOR.id);
    expect((await s.projects.undo(h.project.id, HUMAN_ACTOR)).status).toBe('committed'); expect(s.projects.getProject(h.project.id)!.compSegments[op.segmentId]).toMatchObject({ id: op.segmentId, trackId: h.trackId, takeLaneId: h.lanes[0].id, startTick: 0, endTick: 480 }); expect((await s.projects.redo(h.project.id, HUMAN_ACTOR)).status).toBe('committed'); expect(s.projects.getProject(h.project.id)!.compSegments[op.segmentId]).toBeUndefined(); unchangedMembers(before, s.projects.getProject(h.project.id)!); expect(s.audio.start).not.toHaveBeenCalled(); expect(s.journal.appendTransaction).toHaveBeenCalledOnce(); expect(s.journal.appendSnapshot).toHaveBeenCalledTimes(2);
  });
  it('refuses a service-side peer edit after capture before graph journal or trace effects', async () => {
    const h = fixture(), op = operation(h), s = service(h.project), next = structuredClone(h.project); next.compSegments[h.segments[1].id].endTick--; s.state.projects.set(next.id, next); const before = structuredClone(next), result = await s.projects.apply(transaction(next, 'Remove chosen comp record', [op])); expect(result.status).toBe('conflict'); expect(result.message).toContain('Captured audio comp structure changed'); expect(s.projects.getProject(next.id)).toEqual(before); expect(s.audio.start).not.toHaveBeenCalled(); expect(s.audio.prepareProject).not.toHaveBeenCalled(); expect(s.journal.appendTransaction).not.toHaveBeenCalled(); expect(s.trace.append).not.toHaveBeenCalled();
  });
});
