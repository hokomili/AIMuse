import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, createTrack, HUMAN_ACTOR, ProjectTransactionSchema } from '@aimuse/core';
import { makeMidiClip, transaction } from '../../src/renderer/editor-helpers';
import { clipMovementSubject, clipStepSubject } from '../../src/renderer/clip-group-edits';

function fixture() {
  const project = createProject('song'); const other = createTrack('instrument', 'Group other', '#abc'); project.tracks[other.id] = other; project.trackOrder.push(other.id);
  const clips = [makeMidiClip(project.trackOrder[0], 125), makeMidiClip(other.id, 481), makeMidiClip(project.trackOrder[0], 3200), makeMidiClip(project.trackOrder[0], 6500)]; clips.forEach((clip, index) => { clip.durationTicks = [1000, 750, 1920, 480][index]; project.clips[clip.id] = clip; project.tracks[clip.trackId].clipIds.push(clip.id); }); return { project, clips, other };
}
describe('guarded complete clip translation', () => {
  it('captures a mixed-track translation in activation order and protects the union of old and new positions', () => {
    const { project, clips } = fixture(); const before = structuredClone(project); const ids = [clips[2].id, clips[1].id, clips[0].id]; const subject = clipMovementSubject(project, ids, 320)!;
    expect(subject.offsetTicks).toBe(195); expect(subject.request).toEqual({ projectId: project.id, entityIds: ids, range: { startTick: 125, endTick: 5315 } }); expect(subject.operations).toEqual([clips[2], clips[1], clips[0]].map(clip => ({ kind: 'clip.update', clipId: clip.id, expectedRevision: clip.revision, changes: { startTick: clip.startTick + 195 } }))); expect(project).toEqual(before); expect(ids).toEqual([clips[2].id, clips[1].id, clips[0].id]);
  });
  it('uses adjacent song-origin grid points, fine increments and a bounded first point without altering offsets', () => {
    const { project, clips } = fixture(); const ids = clips.slice(0, 3).map(clip => clip.id); expect(clipStepSubject(project, ids, 1, 320)?.offsetTicks).toBe(195); expect(clipStepSubject(project, ids, -1, 320)?.offsetTicks).toBe(-125); expect(clipStepSubject(project, ids, 1, 1)?.offsetTicks).toBe(1); expect(clipStepSubject(project, ids, -1, 1)?.offsetTicks).toBe(-1); clips[0].startTick = 320; expect(clipStepSubject(project, ids, 1, 320)?.offsetTicks).toBe(320); expect(clipStepSubject(project, ids, -1, 320)?.offsetTicks).toBe(-320); clips[0].startTick = 0; expect(clipStepSubject(project, ids, -1, 320)).toBeUndefined();
  });
  it('keeps a same-track request qualified and covers the old tail when moving earlier, including hidden members', () => {
    const { project, clips } = fixture(); project.tracks[clips[0].trackId].collapsed = true; const subject = clipMovementSubject(project, [clips[2].id, clips[0].id], 0)!; expect(subject.request).toEqual({ projectId: project.id, entityIds: [clips[2].id, clips[0].id], range: { trackId: clips[0].trackId, startTick: 0, endTick: 5120 } }); expect(subject.offsetTicks).toBe(-125);
  });
  it('admits start-only operations through the canonical schema and preserves stored clip order and every other content field', () => {
    const { project, clips } = fixture(); const before = structuredClone(project); const ids = [clips[2].id, clips[0].id, clips[1].id]; const subject = clipMovementSubject(project, ids, 320)!; const edit = ProjectTransactionSchema.parse(transaction(project, 'Move group', subject.operations)); const result = applyProjectTransaction(project, edit).project; expect(result.revision).toBe(project.revision + 1);
    for (const track of Object.values(project.tracks)) expect(result.tracks[track.id].clipIds).toEqual(track.clipIds); for (const clip of clips.slice(0, 3)) { const expected = { ...clip }; const actual = { ...result.clips[clip.id] }; for (const key of ['revision', 'updatedAt', 'updatedBy', 'startTick'] as const) { delete (expected as Partial<typeof clip>)[key]; delete (actual as Partial<typeof clip>)[key]; } expect(actual).toEqual(expected); expect(result.clips[clip.id].startTick).toBe(clip.startTick + 195); } expect(result.clips[clips[3].id]).toEqual(clips[3]); expect(result.assets).toEqual(project.assets); expect(project).toEqual(before);
  });
  it('keeps captured revisions and rejects a changed later member without partially moving the first clip', () => {
    const { project, clips } = fixture(); const ids = clips.slice(0, 3).map(clip => clip.id); const subject = clipMovementSubject(project, ids, 320)!; const peer = applyProjectTransaction(project, transaction(project, 'Peer timing', [{ kind: 'clip.update', clipId: clips[1].id, expectedRevision: 0, changes: { startTick: 600 } }])).project; const before = structuredClone(peer); expect(() => applyProjectTransaction(peer, transaction(peer, 'Rejected group', subject.operations))).toThrow(/changed from revision/); expect(peer).toEqual(before); expect(subject.operations[1]).toMatchObject({ expectedRevision: 0, changes: { startTick: 676 } });
  });
  it('restores group offsets and saved order through selective Undo/Redo while retaining an independent clip edit', () => {
    const { project, clips } = fixture(); const subject = clipMovementSubject(project, clips.slice(0, 3).map(clip => clip.id), 320)!; const moved = applyProjectTransaction(project, transaction(project, 'Move group', subject.operations)); const peer = applyProjectTransaction(moved.project, transaction(moved.project, 'Independent clip', [{ kind: 'clip.update', clipId: clips[3].id, expectedRevision: 0, changes: { gainDb: -9 } }])).project; const restored = applyHistoryPatches(peer, moved.inversePatches, HUMAN_ACTOR, 'Undo group', 'undo', moved.patches); const repeated = applyHistoryPatches(restored, moved.patches, HUMAN_ACTOR, 'Redo group', 'redo', moved.inversePatches); for (const clip of clips.slice(0, 3)) { expect(restored.clips[clip.id].startTick).toBe(clip.startTick); expect(repeated.clips[clip.id].startTick).toBe(clip.startTick + 195); } for (const track of Object.values(project.tracks)) expect(repeated.tracks[track.id].clipIds).toEqual(track.clipIds); expect(repeated.clips[clips[3].id].gainDb).toBe(-9);
  });
  it('rejects duplicate, missing, single, foreign and no-op groups instead of translating a subset', () => {
    const { project, clips } = fixture(); for (const ids of [[], [clips[0].id], [clips[0].id, clips[0].id], [clips[0].id, 'missing']]) expect(clipMovementSubject(project, ids, 320)).toBeUndefined(); expect(clipMovementSubject(createProject('song'), clips.slice(0, 3).map(clip => clip.id), 320)).toBeUndefined(); expect(clipMovementSubject(project, clips.slice(0, 3).map(clip => clip.id), 125)).toBeUndefined();
  });
  it('admits an exact safe endpoint while rejecting an overflowing later member without shortening the group', () => {
    const { project, clips } = fixture(); clips[0].startTick = Number.MAX_SAFE_INTEGER - 3000; clips[1].startTick = Number.MAX_SAFE_INTEGER - 2000; clips[2].startTick = Number.MAX_SAFE_INTEGER - 1000; clips[2].durationTicks = 500; const ids = clips.slice(0, 3).map(clip => clip.id); const subject = clipMovementSubject(project, ids, Number.MAX_SAFE_INTEGER - 2500)!; expect(subject.offsetTicks).toBe(500); expect(subject.request.range.endTick).toBe(Number.MAX_SAFE_INTEGER); expect(clipMovementSubject(project, ids, Number.MAX_SAFE_INTEGER - 2499)).toBeUndefined();
  });
  it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER])('rejects invalid or overflowing group start %s without clipping any member', startTick => {
    const { project, clips } = fixture(); expect(clipMovementSubject(project, clips.slice(0, 3).map(clip => clip.id), startTick)).toBeUndefined();
  });
  it.each([0, -1, 0.5, NaN, Infinity])('rejects invalid grid step %s before creating a movement subject', step => {
    const { project, clips } = fixture(); expect(clipStepSubject(project, clips.slice(0, 3).map(clip => clip.id), 1, step)).toBeUndefined();
  });
});
