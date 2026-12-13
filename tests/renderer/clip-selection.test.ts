import { describe, expect, it } from 'vitest';
import { createProject, createTrack } from '@aimuse/core';
import { makeMidiClip } from '../../src/renderer/editor-helpers';
import { clipMembersSelection, selectClipMembers } from '../../src/renderer/clip-selection';

function fixture() {
  const project = createProject('song'); const other = createTrack('instrument', 'Other', '#abc'); project.tracks[other.id] = other; project.trackOrder.push(other.id);
  const clips = [makeMidiClip(project.trackOrder[0], 50, 'First'), makeMidiClip(other.id, 5, 'Other'), makeMidiClip(project.trackOrder[0], 90, 'Last')];
  clips.forEach((clip, index) => { clip.durationTicks = [20, 100, 5][index]; project.clips[clip.id] = clip; project.tracks[clip.trackId].clipIds.push(clip.id); }); return { project, clips, other };
}
describe('local arrangement clip membership and current range', () => {
  it('toggles identities in activation order and discloses the first survivor across tracks', () => {
    const { project, clips, other } = fixture(); const [a, b, c] = clips;
    expect(selectClipMembers(project, [a.id], b.id, true)).toEqual({ trackIds: [a.trackId, other.id], clipIds: [a.id, b.id], startTick: 5, endTick: 105 });
    expect(selectClipMembers(project, [a.id, b.id, c.id], a.id, true)).toEqual({ trackIds: [other.id, a.trackId], clipIds: [b.id, c.id], startTick: 5, endTick: 105 });
    expect(selectClipMembers(project, [a.id, b.id], c.id)).toEqual({ trackIds: [a.trackId], clipIds: [c.id], startTick: 90, endTick: 95 });
  });
  it('clears the final clip without an audio range while retaining only its clicked track', () => {
    const { project, clips } = fixture(); const clip = clips[0]; expect(selectClipMembers(project, [clip.id], clip.id, true)).toEqual({ trackIds: [clip.trackId], clipIds: [] });
  });
  it('deduplicates members, excludes deleted/foreign identities and retains hidden current clips without changing the project', () => {
    const { project, clips, other } = fixture(); other.collapsed = true; const before = structuredClone(project); const ids = [clips[1].id, clips[0].id, clips[1].id, 'missing'];
    expect(clipMembersSelection(project, ids)).toEqual({ trackIds: [other.id, clips[0].trackId], clipIds: [clips[1].id, clips[0].id], startTick: 5, endTick: 105 }); expect(ids).toEqual([clips[1].id, clips[0].id, clips[1].id, 'missing']); expect(project).toEqual(before); expect(selectClipMembers(project, ids, 'missing', true)).toBeUndefined();
    const foreign = createProject('song'); expect(clipMembersSelection(foreign, ids, [other.id])).toEqual({ trackIds: [], clipIds: [] });
  });
  it('derives new range and primary tracks from current moved or removed clips rather than saved selection bounds', () => {
    const { project, clips, other } = fixture(); clips[0].startTick = 1000; expect(clipMembersSelection(project, clips.map(clip => clip.id))).toMatchObject({ startTick: 5, endTick: 1020 });
    delete project.clips[clips[0].id]; expect(clipMembersSelection(project, clips.map(clip => clip.id))).toEqual({ trackIds: [other.id, clips[2].trackId], clipIds: [clips[1].id, clips[2].id], startTick: 5, endTick: 105 }); delete project.tracks[other.id]; expect(clipMembersSelection(project, [clips[1].id])).toEqual({ trackIds: [], clipIds: [] });
  });
  it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER])('omits unsafe combined range for start tick %s without inventing clamped timing', startTick => {
    const { project, clips } = fixture(); clips[0].startTick = startTick; expect(clipMembersSelection(project, clips.map(clip => clip.id))).toEqual({ trackIds: [clips[0].trackId, clips[1].trackId], clipIds: clips.map(clip => clip.id) });
  });
  it('keeps exact safe boundary ticks and valid fallback tracks when a peer removed all members', () => {
    const { project, clips, other } = fixture(); clips[0].startTick = Number.MAX_SAFE_INTEGER - 20; expect(clipMembersSelection(project, [clips[0].id])).toMatchObject({ startTick: Number.MAX_SAFE_INTEGER - 20, endTick: Number.MAX_SAFE_INTEGER });
    expect(clipMembersSelection(project, ['missing'], [other.id, other.id, 'foreign'])).toEqual({ trackIds: [other.id], clipIds: [] });
  });
});
