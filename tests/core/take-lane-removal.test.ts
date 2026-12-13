import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createId, createProject, entityBase, HUMAN_ACTOR, nowIso, ProjectTransactionSchema, validateProject, type AIMuseProject, type MidiClip, type ProjectOperation } from '@aimuse/core';

const helperPath = '../../src/common/take-lane-removal';
const helper = () => import(helperPath) as Promise<typeof import('../../src/common/take-lane-removal')>;
function fixture() {
  const project = createProject('song'); const track = project.tracks[project.trackOrder[0]]; const lanes = [true, false, false].map((active, index) => ({ ...entityBase('take'), trackId: track.id, name: index === 2 ? 'Same name' : 'Take ' + index, active, clipIds: [] as string[] })); lanes[1].name = 'Same name';
  const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', trackId: track.id, takeLaneId: lanes[0].id, name: 'Retained content', color: '#abc', startTick: 120, durationTicks: 960, gainDb: -3, muted: false, loopEnabled: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, notes: {}, noteOrder: [], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] }; project.clips[clip.id] = clip; track.clipIds.push(clip.id); lanes[0].clipIds.push(clip.id); for (const lane of lanes) project.takeLanes[lane.id] = lane;
  const comp = { ...entityBase('comp'), trackId: track.id, takeLaneId: lanes[2].id, startTick: 120, endTick: 480 }; project.compSegments[comp.id] = comp; return { project, track, lanes, clip, comp };
}
const tx = (project: AIMuseProject, operations: ProjectOperation[]) => ({ id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Remove empty take', createdAt: nowIso(), operations });
const raw = (value: unknown) => value as ProjectOperation;
function remove(h: ReturnType<typeof fixture>, laneId = h.lanes[1].id): ProjectOperation { const lane = h.project.takeLanes[laneId]; return raw({ kind: 'take-lane.delete', laneId, expectedRevision: lane.revision, expectedTrackId: lane.trackId, expectedCreatedAt: lane.createdAt, requireEmptyInactive: true }); }
const apply = (project: AIMuseProject, operations: ProjectOperation[]) => applyProjectTransaction(project, tx(project, operations));

describe('guarded empty inactive take-lane removal', () => {
  it('rejects a guarded active/content lane before legacy unassignment or comp cleanup can occur', () => { const h = fixture(); const before = structuredClone(h.project); expect(() => apply(h.project, [remove(h, h.lanes[0].id)])).toThrow(/empty|inactive/i); expect(h.project).toEqual(before); });
  it('removes only the chosen empty inactive lane, preserving all original content and active/comp state', async () => {
    const h = fixture(); const before = structuredClone(h.project); const m = await helper(); const captured = m.captureTakeLaneRemoval(h.project, h.track.id, h.lanes[1].id); const operation = m.takeLaneRemoval(h.project, captured); ProjectTransactionSchema.parse(tx(h.project, [operation])); const result = apply(h.project, [operation]);
    expect(result.project.takeLanes[h.lanes[1].id]).toBeUndefined(); for (const lane of [h.lanes[0], h.lanes[2]]) expect(result.project.takeLanes[lane.id]).toEqual(lane); for (const key of ['tracks', 'clips', 'compSegments', 'assets', 'checkpoints'] as const) expect(result.project[key]).toEqual(before[key]); expect(validateProject(JSON.parse(JSON.stringify(result.project)))).toEqual(result.project); expect(h.project).toEqual(before);
  });
  it.each(['active', 'member', 'reciprocal', 'comp', 'invalid-name', 'unsupported-track'] as const)('rejects %s even when the lane revision was not advanced', subject => {
    const h = fixture(); const operation = remove(h); const lane = h.lanes[1]; if (subject === 'active') lane.active = true; else if (subject === 'member') lane.clipIds.push(h.clip.id); else if (subject === 'reciprocal') { h.clip.takeLaneId = lane.id; h.lanes[0].clipIds = []; } else if (subject === 'comp') h.comp.takeLaneId = lane.id; else if (subject === 'invalid-name') lane.name = ''; else { h.track.kind = 'audio'; delete h.project.clips[h.clip.id]; h.track.clipIds = []; h.lanes[0].clipIds = []; h.track.kind = 'midi'; }
    const before = structuredClone(h.project); expect(() => apply(h.project, [operation])).toThrow(/empty|inactive|reference|name|track/i); expect(h.project).toEqual(before);
  });
  it.each(['revision', 'track', 'creation'] as const)('canonically rejects stale %s identity atomically', field => {
    const h = fixture(); const operation = remove(h); if (field === 'revision') h.lanes[1].revision++; else if (field === 'track') (operation as unknown as { expectedTrackId: string }).expectedTrackId = 'foreign'; else h.lanes[1].createdAt = '2026-01-01T00:00:00.000Z'; const before = structuredClone(h.project); expect(() => apply(h.project, [{ kind: 'track.update', trackId: h.track.id, changes: { name: 'Earlier batch edit' } }, operation])).toThrow(/changed|identity/i); expect(h.project).toEqual(before);
  });
  it('requires a literal true safety policy when supplied and leaves legacy omission behavior intact', () => {
    const h = fixture(); const invalid = raw({ ...remove(h), requireEmptyInactive: false }); expect(() => ProjectTransactionSchema.parse(tx(h.project, [invalid]))).toThrow(); expect(() => apply(h.project, [invalid])).toThrow(/empty|inactive|policy/i);
    const old: ProjectOperation = { kind: 'take-lane.delete', laneId: h.lanes[0].id, expectedRevision: h.lanes[0].revision }; ProjectTransactionSchema.parse(tx(h.project, [old])); const result = apply(h.project, [old]).project; expect(result.takeLanes[h.lanes[0].id]).toBeUndefined(); expect(result.clips[h.clip.id].takeLaneId).toBeUndefined();
  });
  it.each(['project', 'name', 'creation', 'deleted'] as const)('retains a detached authoring capture through %s drift and refuses retargeting', async drift => {
    const h = fixture(); const m = await helper(); const captured = m.captureTakeLaneRemoval(h.project, h.track.id, h.lanes[1].id); const frozen = structuredClone(captured); if (drift === 'project') h.project.id = 'other-project'; else if (drift === 'name') h.lanes[1].name = 'Peer'; else if (drift === 'creation') h.lanes[1].createdAt = '2026-01-01T00:00:00.000Z'; else delete h.project.takeLanes[h.lanes[1].id]; expect(() => m.takeLaneRemoval(h.project, captured)).toThrow(/changed|missing|replaced|current/i); expect(captured).toEqual(frozen);
  });
  it('selectively restores the original lane through history without undoing a later content change', () => {
    const h = fixture(); const result = apply(h.project, [remove(h)]); const peer = apply(result.project, [{ kind: 'clip.update', clipId: h.clip.id, changes: { name: 'Peer content' } }]).project; const undone = applyHistoryPatches(peer, result.inversePatches, HUMAN_ACTOR, 'Undo empty removal', 'undo', result.patches); expect(undone.takeLanes[h.lanes[1].id]).toMatchObject({ id: h.lanes[1].id, name: h.lanes[1].name, active: false, clipIds: [], createdAt: h.lanes[1].createdAt }); expect(undone.clips[h.clip.id].name).toBe('Peer content'); const redone = applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Redo empty removal', 'redo', result.inversePatches); expect(redone.takeLanes[h.lanes[1].id]).toBeUndefined(); expect(redone.compSegments).toEqual(h.project.compSegments);
  });
  it('exposes optional identity fields and safety policy without changing legacy schema admission', () => { const h = fixture(); ProjectTransactionSchema.parse(tx(h.project, [remove(h)])); ProjectTransactionSchema.parse(tx(h.project, [{ kind: 'take-lane.delete', laneId: h.lanes[1].id }])); for (const changes of [{ expectedTrackId: '' }, { expectedCreatedAt: 'yesterday' }, { requireEmptyInactive: 'true' }]) expect(() => ProjectTransactionSchema.parse(tx(h.project, [raw({ ...remove(h), ...changes })]))).toThrow(); });
});
