import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createId, createProject, createTrack, entityBase, HUMAN_ACTOR, nowIso, ProjectTransactionSchema, validateProject, type AIMuseProject, type MidiClip, type ProjectOperation, type TakeLane } from '@aimuse/core';
import { playbackCacheKey } from '../../src/main/playback-cache-key';

function fixture() {
  const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
  const clips: MidiClip[] = ['Unlaned', 'Moved', 'Destination member', 'Source member'].map(name => ({ ...entityBase('clip'), kind: 'midi', trackId: track.id, name, color: track.color, startTick: 120, durationTicks: 480, muted: false, gainDb: -3, loopEnabled: true, loopLengthTicks: 240, fadeIn: { durationTicks: 12, curve: 'linear' }, fadeOut: { durationTicks: 14, curve: 'linear' }, notes: {}, noteOrder: [], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] }));
  const lanes: TakeLane[] = ['Same name', 'Destination', 'Same name'].map((name, i) => ({ ...entityBase('take'), trackId: track.id, name, active: i === 0, clipIds: i === 0 ? [clips[3].id, clips[1].id] : i === 1 ? [clips[2].id] : [] }));
  for (const clip of clips) { project.clips[clip.id] = clip; track.clipIds.push(clip.id); } clips[1].takeLaneId = lanes[0].id; clips[3].takeLaneId = lanes[0].id; clips[2].takeLaneId = lanes[1].id;
  for (const lane of lanes) project.takeLanes[lane.id] = lane;
  const other = createTrack('audio', 'Other', '#abc'); other.routing.outputTrackId = project.trackOrder.at(-1)!; project.tracks[other.id] = other; project.trackOrder.splice(1, 0, other.id);
  const foreign = { ...entityBase('take'), trackId: other.id, name: 'Foreign', active: false, clipIds: [] }; project.takeLanes[foreign.id] = foreign;
  const comp = { ...entityBase('comp'), trackId: track.id, takeLaneId: lanes[0].id, startTick: 120, endTick: 240 }; project.compSegments[comp.id] = comp;
  return { project, track, clips, lanes, other, foreign, comp };
}
function guards(project: AIMuseProject, trackId: string) { return { expectedTrackRevision: project.tracks[trackId].revision, expectedLanes: Object.values(project.takeLanes).filter(lane => lane.trackId === trackId).map(lane => ({ laneId: lane.id, expectedRevision: lane.revision, expectedClipIds: [...lane.clipIds] })) }; }
function create(project: AIMuseProject, trackId: string, name = 'New take'): ProjectOperation { return { kind: 'take-lane.create', lane: { ...entityBase('take'), trackId, name, active: false, clipIds: [] }, ...guards(project, trackId) } as unknown as ProjectOperation; }
function assign(project: AIMuseProject, clipId: string, laneId: string | null): ProjectOperation { const clip = project.clips[clipId]; return { kind: 'take-lane.assign', trackId: clip.trackId, clipId, laneId, expectedClipRevision: clip.revision, expectedTakeLaneId: clip.takeLaneId ?? null, ...guards(project, clip.trackId) } as unknown as ProjectOperation; }
const tx = (project: AIMuseProject, operations: ProjectOperation[]) => ({ id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Author takes', createdAt: nowIso(), operations });
const apply = (project: AIMuseProject, operations: ProjectOperation[]) => applyProjectTransaction(project, tx(project, operations));
const raw = (operation: ProjectOperation) => operation as unknown as Record<string, unknown>;

describe('guarded take-lane authoring', () => {
  it.each(['instrument', 'audio'] as const)('creates an empty inactive %s lane without selecting or repairing ambiguity', kind => {
    const h = fixture(); if (kind === 'audio') { h.track.kind = 'audio'; for (const clip of h.clips) delete h.project.clips[clip.id]; h.track.clipIds = []; h.lanes.forEach(lane => { lane.clipIds = []; }); } h.lanes[1].active = true;
    const before = structuredClone(h.project); const op = create(h.project, h.track.id, 'Same name'); ProjectTransactionSchema.parse(tx(h.project, [op])); const result = apply(h.project, [op]).project;
    const lane = raw(op).lane as TakeLane; expect(result.takeLanes[lane.id]).toMatchObject({ name: 'Same name', active: false, clipIds: [], updatedBy: HUMAN_ACTOR.id });
    for (const existing of Object.values(before.takeLanes)) expect(result.takeLanes[existing.id]).toEqual(existing); expect(result.tracks).toEqual(before.tracks); expect(result.clips).toEqual(before.clips); expect(result.compSegments).toEqual(before.compSegments); expect(h.project).toEqual(before);
  });
  it('moves one clip atomically, preserves other order/content and attributes only affected entities', () => {
    const h = fixture(); const before = structuredClone(h.project); const op = assign(h.project, h.clips[1].id, h.lanes[1].id); ProjectTransactionSchema.parse(tx(h.project, [op])); const result = apply(h.project, [op]).project;
    expect(result.takeLanes[h.lanes[0].id].clipIds).toEqual([h.clips[3].id]); expect(result.takeLanes[h.lanes[1].id].clipIds).toEqual([h.clips[2].id, h.clips[1].id]); expect(result.tracks).toEqual(before.tracks); expect(result.compSegments).toEqual(before.compSegments);
    expect(result.clips[h.clips[1].id]).toEqual({ ...h.clips[1], takeLaneId: h.lanes[1].id, revision: h.clips[1].revision + 1, updatedAt: result.clips[h.clips[1].id].updatedAt, updatedBy: HUMAN_ACTOR.id });
    for (const lane of h.lanes.slice(0, 2)) expect(result.takeLanes[lane.id]).toMatchObject({ revision: lane.revision + 1, active: lane.active, updatedBy: HUMAN_ACTOR.id });
    for (const clip of [h.clips[0], h.clips[2], h.clips[3]]) expect(result.clips[clip.id]).toEqual(clip); expect(result.takeLanes[h.lanes[2].id]).toEqual(h.lanes[2]); expect(result.takeLanes[h.foreign.id]).toEqual(h.foreign); expect(validateProject(JSON.parse(JSON.stringify(result)))).toEqual(result); expect(h.project).toEqual(before);
  });
  it('returns to the existing absent Unlaned representation and admits an unlaned clip into a lane', () => {
    const h = fixture(); const unlaned = apply(h.project, [assign(h.project, h.clips[1].id, null)]).project; expect(Object.hasOwn(unlaned.clips[h.clips[1].id], 'takeLaneId')).toBe(false); expect(unlaned.takeLanes[h.lanes[0].id].clipIds).toEqual([h.clips[3].id]);
    const assigned = apply(unlaned, [assign(unlaned, h.clips[0].id, h.lanes[2].id)]).project; expect(assigned.takeLanes[h.lanes[2].id].clipIds).toEqual([h.clips[0].id]); expect(assigned.clips[h.clips[0].id].takeLaneId).toBe(h.lanes[2].id);
  });
  it.each(['lane', 'unlaned'] as const)('validates a same-binding %s choice and preserves every entity and order', binding => {
    const h = fixture(); const clip = h.clips[binding === 'lane' ? 1 : 0]; const result = apply(h.project, [assign(h.project, clip.id, clip.takeLaneId ?? null)]).project; expect(result.clips).toEqual(h.project.clips); expect(result.takeLanes).toEqual(h.project.takeLanes); expect(result.tracks).toEqual(h.project.tracks);
  });
  it.each(['track', 'lane', 'member-delete', 'member-order', 'lane-add', 'lane-delete', 'clip', 'binding'] as const)('refuses a captured %s race atomically before an assignment or no-op', race => {
    const h = fixture(); const op = assign(h.project, h.clips[1].id, h.lanes[0].id); const peer = structuredClone(h.project);
    if (race === 'track') peer.tracks[h.track.id].revision++;
    if (race === 'lane') peer.takeLanes[h.lanes[2].id].revision++;
    if (race === 'member-delete') { delete peer.clips[h.clips[3].id]; peer.tracks[h.track.id].clipIds = peer.tracks[h.track.id].clipIds.filter(id => id !== h.clips[3].id); peer.takeLanes[h.lanes[0].id].clipIds = [h.clips[1].id]; }
    if (race === 'member-order') peer.takeLanes[h.lanes[0].id].clipIds.reverse();
    if (race === 'lane-add') { const lane = { ...entityBase('take'), trackId: h.track.id, name: 'Peer', active: false, clipIds: [] }; peer.takeLanes[lane.id] = lane; }
    if (race === 'lane-delete') delete peer.takeLanes[h.lanes[2].id];
    if (race === 'clip') peer.clips[h.clips[1].id].revision++;
    if (race === 'binding') { delete peer.clips[h.clips[1].id].takeLaneId; peer.takeLanes[h.lanes[0].id].clipIds = [h.clips[3].id]; }
    const before = structuredClone(peer); expect(() => apply(peer, [{ kind: 'track.update', trackId: h.other.id, changes: { name: 'Roll back' } }, op])).toThrow(/take|lane|track|clip|revision/i); expect(peer).toEqual(before);
  });
  it('refuses stale creation membership after canonical clip deletion with an unchanged lane revision', () => { const h = fixture(); const op = create(h.project, h.track.id); const peer = apply(h.project, [{ kind: 'clip.delete', clipId: h.clips[3].id }]).project; expect(peer.takeLanes[h.lanes[0].id].revision).toBe(h.lanes[0].revision); expect(() => apply(peer, [op])).toThrow(/member|lane/i); });
  it.each(['missing', 'duplicate', 'membership', 'unsafe'] as const)('rejects malformed %s guards in public or canonical admission', reason => {
    const h = fixture(); const op = assign(h.project, h.clips[1].id, h.lanes[1].id); const data = raw(op); const lanes = data.expectedLanes as Array<Record<string, unknown>>;
    if (reason === 'missing') delete data.expectedTakeLaneId;
    if (reason === 'duplicate') lanes[2] = structuredClone(lanes[0]);
    if (reason === 'membership') delete lanes[0].expectedClipIds;
    if (reason === 'unsafe') data.expectedClipRevision = Number.MAX_SAFE_INTEGER + 1;
    expect(() => apply(h.project, [op])).toThrow(); expect(() => ProjectTransactionSchema.parse(tx(h.project, [op]))).toThrow();
  });
  it.each(['master', 'folder', 'midi', 'aux'] as const)('rejects authoring on a %s track', kind => { const h = fixture(); const op = create(h.project, h.track.id); h.track.kind = kind; expect(() => apply(h.project, [op])).toThrow(/audio|instrument|track/i); expect(() => apply(h.project, [assign(h.project, h.clips[1].id, h.lanes[1].id)])).toThrow(/audio|instrument|track/i); });
  it.each(['active', 'members', 'existing', 'name'] as const)('rejects a %s creation payload without an implicit selection or repair', reason => { const h = fixture(); const op = create(h.project, h.track.id); const lane = raw(op).lane as TakeLane; if (reason === 'active') lane.active = true; if (reason === 'members') lane.clipIds = [h.clips[0].id]; if (reason === 'existing') lane.id = h.lanes[0].id; if (reason === 'name') lane.name = ''; expect(() => apply(h.project, [op])).toThrow(); });
  it('rejects a foreign destination and refuses opportunistic reciprocal-state repair, including no-op', () => {
    const h = fixture(); expect(() => apply(h.project, [assign(h.project, h.clips[1].id, h.foreign.id)])).toThrow(/track|lane/i);
    h.lanes[0].clipIds = [h.clips[3].id]; const before = structuredClone(h.project); for (const choice of [h.lanes[0].id, h.lanes[1].id, null]) expect(() => apply(h.project, [assign(h.project, h.clips[1].id, choice)])).toThrow(/recipro|member|lane/i); expect(h.project).toEqual(before);
  });
  it('preserves selective undo/redo consistency and refuses restoring a concurrently deleted source member', () => {
    const h = fixture(); const result = apply(h.project, [assign(h.project, h.clips[1].id, h.lanes[1].id)]); const peer = apply(result.project, [{ kind: 'track.update', trackId: h.other.id, changes: { name: 'Peer' } }]).project;
    const undone = applyHistoryPatches(peer, result.inversePatches, HUMAN_ACTOR, 'Undo assignment', 'undo', result.patches); expect(undone.takeLanes[h.lanes[0].id].clipIds).toEqual(h.lanes[0].clipIds); expect(undone.clips[h.clips[1].id].takeLaneId).toBe(h.lanes[0].id); expect(undone.tracks[h.other.id].name).toBe('Peer');
    const redone = applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Redo assignment', 'redo', result.inversePatches); expect(redone.takeLanes[h.lanes[1].id].clipIds).toEqual([h.clips[2].id, h.clips[1].id]);
    const removed = apply(result.project, [{ kind: 'clip.delete', clipId: h.clips[3].id }]).project; const before = structuredClone(removed); expect(() => applyHistoryPatches(removed, result.inversePatches, HUMAN_ACTOR, 'Stale undo', 'undo', result.patches)).toThrow(); expect(removed).toEqual(before); expect(removed.clips[h.clips[3].id]).toBeUndefined();
  });
  it('binds equal-revision playback cache identity to assignment and preserves it for a same-binding choice', () => { const h = fixture(); const before = playbackCacheKey(h.project, 'fixture'); const moved = apply(h.project, [assign(h.project, h.clips[1].id, h.lanes[1].id)]).project; expect(playbackCacheKey({ ...moved, revision: h.project.revision }, 'fixture')).not.toBe(before); const noop = apply(h.project, [assign(h.project, h.clips[1].id, h.lanes[0].id)]).project; expect(playbackCacheKey({ ...noop, revision: h.project.revision }, 'fixture')).toBe(before); });
});
