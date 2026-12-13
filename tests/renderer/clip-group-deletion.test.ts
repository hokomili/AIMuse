import { describe, expect, it } from 'vitest';
import { applyPatches } from 'immer';
import { applyHistoryPatches, applyProjectTransaction, createProject, createTrack, HUMAN_ACTOR } from '@aimuse/core';
import { makeMidiClip, transaction } from '../../src/renderer/editor-helpers';
import { clipDeletionSubject } from '../../src/renderer/clip-group-deletion';

function fixture() {
  const project = createProject('song'); const track = createTrack('instrument', 'Group other', '#abc'); project.tracks[track.id] = track; project.trackOrder.push(track.id);
  const clips = [makeMidiClip(project.trackOrder[0], 240), makeMidiClip(track.id, 4800), makeMidiClip(project.trackOrder[0], 2400)]; clips.forEach(clip => { clip.durationTicks = 960; project.clips[clip.id] = clip; project.tracks[clip.trackId].clipIds.push(clip.id); }); return { project, clips, track };
}
describe('captured complete clip deletion', () => {
  it('captures same-track bounds, ordered identities and each starting revision without mutating the project', () => {
    const { project, clips } = fixture(); const before = structuredClone(project); const subject = clipDeletionSubject(project, [clips[2].id, clips[0].id])!;
    expect(subject.request).toEqual({ projectId: project.id, entityIds: [clips[2].id, clips[0].id], range: { trackId: clips[0].trackId, startTick: 240, endTick: 3360 } }); expect(subject.operations).toEqual([clips[2], clips[0]].map(clip => ({ kind: 'clip.delete', clipId: clip.id, expectedRevision: 0 }))); expect(project).toEqual(before); clips[2].revision++; expect(subject.operations[0]).toMatchObject({ expectedRevision: 0 });
  });
  it('uses the existing unqualified time range for multiple tracks and includes hidden or muted selected members', () => {
    const { project, clips, track } = fixture(); track.collapsed = true; clips[1].muted = true; const subject = clipDeletionSubject(project, clips.map(clip => clip.id))!;
    expect(subject.members).toEqual(clips.map(clip => ({ clipId: clip.id, trackId: clip.trackId, revision: 0 }))); expect(subject.request).toEqual({ projectId: project.id, entityIds: clips.map(clip => clip.id), range: { startTick: 240, endTick: 5760 } });
  });
  it('commits all deletions in one canonical revision and its inverse restores every clip and membership', () => {
    const { project, clips } = fixture(); const before = structuredClone(project); const subject = clipDeletionSubject(project, clips.map(clip => clip.id))!; const result = applyProjectTransaction(project, transaction(project, 'Delete 3 selected clips', subject.operations));
    expect(result.project.revision).toBe(project.revision + 1); expect(Object.keys(result.project.clips)).toEqual([]); expect(Object.values(result.project.tracks).flatMap(track => track.clipIds)).toEqual([]); expect(project).toEqual(before); const restored = applyPatches(result.project, result.inversePatches); expect(restored.clips).toEqual(project.clips); expect(restored.tracks).toEqual(project.tracks); expect(restored.assets).toEqual(project.assets);
  });
  it('rejects a changed later member atomically without removing an earlier clip or widening captured revisions', () => {
    const { project, clips } = fixture(); const subject = clipDeletionSubject(project, clips.map(clip => clip.id))!; const peer = applyProjectTransaction(project, transaction(project, 'Peer edits second', [{ kind: 'clip.update', clipId: clips[1].id, expectedRevision: 0, changes: { gainDb: -3 } }])).project; const before = structuredClone(peer);
    expect(() => applyProjectTransaction(peer, transaction(peer, 'Delete 3 selected clips', subject.operations))).toThrow(/changed from revision/); expect(peer).toEqual(before); expect(Object.keys(peer.clips)).toHaveLength(3); expect(subject.operations[1]).toMatchObject({ expectedRevision: 0 });
  });
  it('restores and repeats the complete group through canonical selective Undo/Redo after history updates entity metadata', () => {
    const { project, clips } = fixture(); const subject = clipDeletionSubject(project, clips.map(clip => clip.id))!; const deleted = applyProjectTransaction(project, transaction(project, 'Delete group', subject.operations)); let current = deleted.project;
    for (let cycle = 0; cycle < 2; cycle++) {
      current = applyHistoryPatches(current, deleted.inversePatches, HUMAN_ACTOR, 'Undo group', 'undo', deleted.patches); expect(Object.keys(current.clips)).toEqual(Object.keys(project.clips)); for (const clip of clips) expect(current.clips[clip.id]).toMatchObject({ trackId: clip.trackId, startTick: clip.startTick, durationTicks: clip.durationTicks, notes: clip.notes }); for (const track of Object.values(project.tracks)) expect(current.tracks[track.id].clipIds).toEqual(track.clipIds);
      current = applyHistoryPatches(current, deleted.patches, HUMAN_ACTOR, 'Redo group', 'redo', deleted.inversePatches); expect(Object.keys(current.clips)).toEqual([]); expect(Object.values(current.tracks).flatMap(track => track.clipIds)).toEqual([]);
    }
  });
  it('keeps group Redo atomic when a later restored member has a newer content edit', () => {
    const { project, clips } = fixture(); const subject = clipDeletionSubject(project, clips.map(clip => clip.id))!; const deleted = applyProjectTransaction(project, transaction(project, 'Delete group', subject.operations)); const restored = applyHistoryPatches(deleted.project, deleted.inversePatches, HUMAN_ACTOR, 'Undo group', 'undo', deleted.patches); const peer = applyProjectTransaction(restored, transaction(restored, 'Peer changes restored clip', [{ kind: 'clip.update', clipId: clips[1].id, expectedRevision: restored.clips[clips[1].id].revision, changes: { gainDb: -6 } }])).project; const before = structuredClone(peer);
    expect(() => applyHistoryPatches(peer, deleted.patches, HUMAN_ACTOR, 'Rejected group Redo', 'redo', deleted.inversePatches)).toThrow(/overlaps newer edits/); expect(peer).toEqual(before); expect(Object.keys(peer.clips)).toHaveLength(3);
  });
  it('rejects incomplete, repeated, foreign, single and missing-track groups rather than deleting a surviving subset', () => {
    const { project, clips, track } = fixture(); for (const ids of [[], [clips[0].id], [clips[0].id, clips[0].id], [clips[0].id, 'missing']]) expect(clipDeletionSubject(project, ids)).toBeUndefined(); expect(clipDeletionSubject(createProject('song'), clips.map(clip => clip.id))).toBeUndefined(); delete project.tracks[track.id]; expect(clipDeletionSubject(project, clips.map(clip => clip.id))).toBeUndefined();
  });
  it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER])('rejects unsafe group timing %s without clamping or filtering members', startTick => {
    const { project, clips } = fixture(); clips[1].startTick = startTick; expect(clipDeletionSubject(project, clips.map(clip => clip.id))).toBeUndefined();
  });
  it.each([-1, 0.5, NaN, Infinity])('rejects unsafe member revision %s', revision => {
    const { project, clips } = fixture(); clips[1].revision = revision; expect(clipDeletionSubject(project, clips.map(clip => clip.id))).toBeUndefined();
  });
});
