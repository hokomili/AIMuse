import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createId, createProject, entityBase, HUMAN_ACTOR, nowIso, ProjectTransactionSchema, validateProject, type AIMuseProject, type MidiClip, type ProjectOperation } from '@aimuse/core';
import { takeLanePlaybackState } from '../../src/common/take-lane-selection';

// Dynamic loading lets the canonical replacement baseline run before the new UI helper exists.
const helperPath = '../../src/common/take-lane-rename';
const helper = () => import(helperPath) as Promise<typeof import('../../src/common/take-lane-rename')>;
function fixture() {
  const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
  const lanes = [true, false, false].map((active, index) => ({ ...entityBase('take'), trackId: track.id, name: 'Take ' + index, active, clipIds: [] as string[] }));
  const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', trackId: track.id, takeLaneId: lanes[1].id, name: 'Content', color: '#abc', startTick: 120, durationTicks: 960, gainDb: -3, muted: false, loopEnabled: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, notes: {}, noteOrder: [], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
  project.clips[clip.id] = clip; track.clipIds.push(clip.id); lanes[1].clipIds.push(clip.id); for (const lane of lanes) project.takeLanes[lane.id] = lane;
  const comp = { ...entityBase('comp'), trackId: track.id, takeLaneId: lanes[1].id, startTick: 120, endTick: 480 }; project.compSegments[comp.id] = comp;
  return { project, track, lanes, clip, comp };
}
const tx = (project: AIMuseProject, operations: ProjectOperation[]) => ({ id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Rename take', createdAt: nowIso(), operations });
const raw = (operation: unknown) => operation as ProjectOperation;
function capturedUpdate(h: ReturnType<typeof fixture>): ProjectOperation { const lane = h.lanes[1]; return raw({ kind: 'take-lane.update', laneId: lane.id, changes: { name: 'Renamed' }, expectedRevision: lane.revision, expectedTrackId: lane.trackId, expectedCreatedAt: lane.createdAt }); }

describe('guarded take-lane rename', () => {
  it('canonically rejects a same-ID replacement at the same revision before changing any field', () => {
    const h = fixture(); const operation = capturedUpdate(h); h.lanes[1].createdAt = '2026-10-03T00:00:00.000Z'; const before = structuredClone(h.project);
    expect(() => applyProjectTransaction(h.project, tx(h.project, [operation]))).toThrow(/identity|created|replaced/i); expect(h.project).toEqual(before);
  });
  it.each(['track', 'creation'] as const)('checks the captured %s identity even when the proposed name is unchanged', guard => {
    const h = fixture(); const operation = capturedUpdate(h); const value = operation as unknown as { changes: { name: string }; expectedTrackId: string; expectedCreatedAt: string }; value.changes.name = h.lanes[1].name;
    if (guard === 'track') value.expectedTrackId = 'another-track'; else value.expectedCreatedAt = '2026-01-01T00:00:00.000Z';
    expect(() => applyProjectTransaction(h.project, tx(h.project, [operation]))).toThrow(/track|identity|created/i);
  });
  it('renames an inactive lane to a duplicate name without changing musical structure or other entities', async () => {
    const h = fixture(); h.lanes[2].active = true; const before = structuredClone(h.project); const m = await helper(); const captured = m.captureTakeLaneRename(h.project, h.track.id, h.lanes[1].id); const operation = m.takeLaneRename(h.project, captured, '  ' + h.lanes[0].name + '  ')!;
    ProjectTransactionSchema.parse(tx(h.project, [operation])); const result = applyProjectTransaction(h.project, tx(h.project, [operation])); const renamed = result.project.takeLanes[h.lanes[1].id];
    expect(renamed).toEqual({ ...h.lanes[1], name: h.lanes[0].name, revision: h.lanes[1].revision + 1, updatedAt: renamed.updatedAt, updatedBy: HUMAN_ACTOR.id });
    expect(operation).toMatchObject({ kind: 'take-lane.update', laneId: h.lanes[1].id, changes: { name: h.lanes[0].name }, expectedRevision: h.lanes[1].revision, expectedTrackId: h.track.id, expectedCreatedAt: h.lanes[1].createdAt });
    expect(result.project.tracks).toEqual(before.tracks); expect(result.project.clips).toEqual(before.clips); expect(result.project.compSegments).toEqual(before.compSegments); for (const lane of [h.lanes[0], h.lanes[2]]) expect(result.project.takeLanes[lane.id]).toEqual(lane);
    expect(takeLanePlaybackState(result.project)).toEqual(takeLanePlaybackState(before)); expect(validateProject(JSON.parse(JSON.stringify(result.project)))).toEqual(result.project); expect(h.project).toEqual(before);
  });
  it.each(['project', 'revision', 'name', 'deleted', 'recreated', 'moved'] as const)('keeps a detached capture and rejects %s drift', async drift => {
    const h = fixture(); const m = await helper(); const captured = m.captureTakeLaneRename(h.project, h.track.id, h.lanes[1].id); const frozen = structuredClone(captured);
    if (drift === 'project') h.project.id = 'replacement-project'; else if (drift === 'revision') h.lanes[1].revision++; else if (drift === 'name') h.lanes[1].name = 'Loaded peer name'; else if (drift === 'deleted') delete h.project.takeLanes[h.lanes[1].id]; else if (drift === 'recreated') h.lanes[1].createdAt = '2026-01-01T00:00:00.000Z'; else h.lanes[1].trackId = h.project.trackOrder.at(-1)!;
    expect(() => m.takeLaneRename(h.project, captured, 'New')).toThrow(/changed|missing|replaced|current/i); expect(captured).toEqual(frozen);
  });
  it('does not normalize untouched legacy names and admits the exact new-name bound', async () => {
    const h = fixture(); const m = await helper(); h.lanes[1].name = '  Legacy  '; const captured = m.captureTakeLaneRename(h.project, h.track.id, h.lanes[1].id); expect(m.takeLaneRename(h.project, captured, h.lanes[1].name)).toBeUndefined();
    for (const name of ['', '   ', 'a'.repeat(201)]) expect(() => m.takeLaneRename(h.project, captured, name)).toThrow(/name|200/i);
    expect(m.takeLaneRename(h.project, captured, 'a'.repeat(200))!.changes.name).toHaveLength(200); expect(m.takeLaneRename(h.project, captured, ' Legacy ')!.changes.name).toBe('Legacy');
  });
  it('atomically rolls back an earlier valid operation when a later identity guard is stale', () => {
    const h = fixture(); const before = structuredClone(h.project); const operation = capturedUpdate(h); (operation as unknown as { expectedTrackId: string }).expectedTrackId = 'other';
    expect(() => applyProjectTransaction(h.project, tx(h.project, [{ kind: 'track.update', trackId: h.track.id, changes: { name: 'Earlier' } }, operation]))).toThrow(); expect(h.project).toEqual(before);
  });
  it('retains legacy name/active updates without identity guards and exposes optional guards in the schema', () => {
    const h = fixture(); const legacy: ProjectOperation = { kind: 'take-lane.update', laneId: h.lanes[1].id, changes: { name: ' Legacy ', active: true }, expectedRevision: h.lanes[1].revision }; ProjectTransactionSchema.parse(tx(h.project, [legacy])); expect(applyProjectTransaction(h.project, tx(h.project, [legacy])).project.takeLanes[h.lanes[1].id]).toMatchObject({ name: ' Legacy ', active: true });
    ProjectTransactionSchema.parse(tx(h.project, [capturedUpdate(h)])); for (const changes of [{ expectedTrackId: '' }, { expectedCreatedAt: 'yesterday' }]) expect(() => ProjectTransactionSchema.parse(tx(h.project, [raw({ ...capturedUpdate(h), ...changes })]))).toThrow();
  });
  it('selectively undoes and redoes a name with attribution while retaining a peer content edit', async () => {
    const h = fixture(); const m = await helper(); const operation = m.takeLaneRename(h.project, m.captureTakeLaneRename(h.project, h.track.id, h.lanes[1].id), 'Renamed')!; const result = applyProjectTransaction(h.project, tx(h.project, [operation]));
    const peer = applyProjectTransaction(result.project, tx(result.project, [{ kind: 'clip.update', clipId: h.clip.id, changes: { name: 'Peer content' } }])).project;
    const undone = applyHistoryPatches(peer, result.inversePatches, HUMAN_ACTOR, 'Undo rename', 'undo', result.patches); expect(undone.takeLanes[h.lanes[1].id].name).toBe(h.lanes[1].name); expect(undone.clips[h.clip.id].name).toBe('Peer content');
    const redone = applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Redo rename', 'redo', result.inversePatches); expect(redone.takeLanes[h.lanes[1].id]).toMatchObject({ name: 'Renamed', active: false, clipIds: h.lanes[1].clipIds, updatedBy: HUMAN_ACTOR.id }); expect(redone.compSegments).toEqual(h.project.compSegments);
  });
});
