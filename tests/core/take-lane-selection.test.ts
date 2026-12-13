import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createId, createProject, createTrack, entityBase, HUMAN_ACTOR, nowIso, ProjectTransactionSchema, validateProject, type AIMuseProject, type ProjectOperation, type TakeLane } from '@aimuse/core';

function fixture() {
  const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
  const lanes: TakeLane[] = ['First take', 'Second take', 'Empty take'].map((name, index) => ({ ...entityBase('take'), trackId: track.id, name, active: index === 0, clipIds: [] }));
  for (const lane of lanes) project.takeLanes[lane.id] = lane;
  const other = createTrack('audio', 'Other', '#abc'); other.routing.outputTrackId = project.trackOrder.at(-1)!; project.tracks[other.id] = other; project.trackOrder.splice(1, 0, other.id);
  const unrelated = { ...entityBase('take'), trackId: other.id, name: 'Other take', active: true, clipIds: [] }; project.takeLanes[unrelated.id] = unrelated;
  return { project, track, lanes, other, unrelated };
}
function selection(project: AIMuseProject, trackId: string, laneId: string | null): ProjectOperation {
  return { kind: 'take-lane.select', trackId, laneId, expectedTrackRevision: project.tracks[trackId].revision, expectedLanes: Object.values(project.takeLanes).filter(lane => lane.trackId === trackId).map(lane => ({ laneId: lane.id, expectedRevision: lane.revision })) } as unknown as ProjectOperation;
}
const transaction = (project: AIMuseProject, operations: ProjectOperation[]) => ({ id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Select take fixture', createdAt: nowIso(), operations });
const apply = (project: AIMuseProject, operations: ProjectOperation[]) => applyProjectTransaction(project, transaction(project, operations));

describe('complete guarded take selection', () => {
  it('selects atomically, preserves content and attributes only changed lanes', () => {
    const h = fixture(); const before = structuredClone(h.project); const result = apply(h.project, [selection(h.project, h.track.id, h.lanes[1].id)]);
    expect(h.project).toEqual(before); expect(result.project.tracks).toEqual(before.tracks); expect(result.project.clips).toEqual(before.clips); expect(result.project.takeLanes[h.unrelated.id]).toEqual(h.unrelated);
    expect(h.lanes.map(lane => result.project.takeLanes[lane.id].active)).toEqual([false, true, false]);
    for (const lane of h.lanes.slice(0, 2)) expect(result.project.takeLanes[lane.id]).toMatchObject({ name: lane.name, clipIds: lane.clipIds, revision: lane.revision + 1, updatedBy: HUMAN_ACTOR.id, createdAt: lane.createdAt });
    expect(result.project.takeLanes[h.lanes[2].id]).toEqual(h.lanes[2]); expect(result.project.revision).toBe(h.project.revision + 1);
  });
  it('clears all active flags with explicit None and handles zero lanes', () => {
    const h = fixture(); const cleared = apply(h.project, [selection(h.project, h.track.id, null)]).project; expect(Object.values(cleared.takeLanes).filter(lane => lane.trackId === h.track.id).every(lane => !lane.active)).toBe(true);
    h.project.takeLanes = {}; expect(apply(h.project, [selection(h.project, h.track.id, null)]).project.takeLanes).toEqual({});
  });
  it('keeps readable ambiguous stored state and repairs it only on explicit selection', () => {
    const h = fixture(); h.lanes[1].active = true; expect(validateProject(h.project).takeLanes[h.lanes[1].id].active).toBe(true);
    expect(apply(h.project, [selection(h.project, h.track.id, h.lanes[2].id)]).project.takeLanes[h.lanes[2].id].active).toBe(true); expect(h.lanes[0].active).toBe(true);
  });
  it('accepts complete guards in any order and strictly round-trips the operation schema', () => {
    const h = fixture(); const raw = selection(h.project, h.track.id, h.lanes[1].id) as unknown as { expectedLanes: unknown[] }; raw.expectedLanes.reverse();
    const edit = transaction(h.project, [raw as unknown as ProjectOperation]); expect(ProjectTransactionSchema.parse(JSON.parse(JSON.stringify(edit)))).toEqual(edit); expect(apply(h.project, edit.operations).project.takeLanes[h.lanes[1].id].active).toBe(true);
  });
  it.each(['track', 'changed-lane', 'added-lane', 'removed-lane', 'foreign-target'] as const)('rejects %s before any selection or preceding edit takes effect', kind => {
    const h = fixture(); const operation = selection(h.project, h.track.id, kind === 'foreign-target' ? h.unrelated.id : h.lanes[1].id); const peer = structuredClone(h.project);
    if (kind === 'track') peer.tracks[h.track.id].revision++;
    if (kind === 'changed-lane') peer.takeLanes[h.lanes[2].id].revision++;
    if (kind === 'added-lane') { const lane = { ...entityBase('take'), trackId: h.track.id, name: 'Later', clipIds: [], active: false }; peer.takeLanes[lane.id] = lane; }
    if (kind === 'removed-lane') delete peer.takeLanes[h.lanes[2].id];
    const before = structuredClone(peer); expect(() => apply(peer, [{ kind: 'track.update', trackId: h.other.id, changes: { name: 'Must roll back' } }, operation])).toThrow(/take|lane|track|revision/i); expect(peer).toEqual(before);
  });
  it.each([
    { expectedTrackRevision: undefined }, { expectedTrackRevision: -1 }, { expectedTrackRevision: Number.MAX_SAFE_INTEGER + 1 },
    { expectedLanes: undefined }, { expectedLanes: null }, { expectedLanes: [] }, { expectedLanes: [{ laneId: '', expectedRevision: 0 }] },
    { laneId: undefined }, { laneId: 4 },
  ])('rejects malformed required guards at canonical application %j', changes => {
    const h = fixture(); const bad = { ...selection(h.project, h.track.id, h.lanes[1].id), ...changes } as unknown as ProjectOperation; const before = structuredClone(h.project);
    expect(() => apply(h.project, [bad])).toThrow(); expect(h.project).toEqual(before);
  });
  it.each(['duplicate', 'foreign', 'negative', 'missing-revision', 'unsafe', 'unknown-field'] as const)('rejects %s lane guards in the strict schema or canonical set check', kind => {
    const h = fixture(); const raw = selection(h.project, h.track.id, h.lanes[1].id) as unknown as { expectedLanes: Array<Record<string, unknown>> };
    if (kind === 'duplicate') raw.expectedLanes[2] = { ...raw.expectedLanes[0] };
    if (kind === 'foreign') raw.expectedLanes[2].laneId = h.unrelated.id;
    if (kind === 'negative') raw.expectedLanes[2].expectedRevision = -1;
    if (kind === 'missing-revision') delete raw.expectedLanes[2].expectedRevision;
    if (kind === 'unsafe') raw.expectedLanes[2].expectedRevision = Number.MAX_SAFE_INTEGER + 1;
    if (kind === 'unknown-field') { raw.expectedLanes[2].authorization = true; expect(() => ProjectTransactionSchema.parse(transaction(h.project, [raw as unknown as ProjectOperation]))).toThrow(); return; }
    expect(() => apply(h.project, [raw as unknown as ProjectOperation])).toThrow();
  });
  it.each(['master', 'folder', 'midi', 'aux'] as const)('rejects selection on a %s track', kind => {
    const h = fixture(); h.track.kind = kind; expect(() => apply(h.project, [selection(h.project, h.track.id, null)])).toThrow(/audio|instrument|track/i);
  });
  it('supports audio tracks and selects without changing empty-lane membership', () => {
    const h = fixture(); h.track.kind = 'audio'; const selected = apply(h.project, [selection(h.project, h.track.id, h.lanes[2].id)]).project; expect(selected.takeLanes[h.lanes[2].id].clipIds).toEqual([]); expect(selected.tracks[h.track.id]).toEqual(h.track);
  });
  it('keeps ordinary selective undo/redo and refuses a later conflicting flag edit', () => {
    const h = fixture(); const result = apply(h.project, [selection(h.project, h.track.id, h.lanes[1].id)]); const unrelated = apply(result.project, [{ kind: 'track.update', trackId: h.other.id, changes: { name: 'Peer name' } }]).project;
    const undone = applyHistoryPatches(unrelated, result.inversePatches, HUMAN_ACTOR, 'Undo take', 'undo', result.patches); expect(h.lanes.map(lane => undone.takeLanes[lane.id].active)).toEqual([true, false, false]); expect(undone.tracks[h.other.id].name).toBe('Peer name');
    const redone = applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Redo take', 'redo', result.inversePatches); expect(h.lanes.map(lane => redone.takeLanes[lane.id].active)).toEqual([false, true, false]);
    const changed = apply(result.project, [{ kind: 'take-lane.update', laneId: h.lanes[0].id, changes: { active: true } }]).project; expect(() => applyHistoryPatches(changed, result.inversePatches, HUMAN_ACTOR, 'Conflicting undo', 'undo', result.patches)).toThrow();
  });
});
