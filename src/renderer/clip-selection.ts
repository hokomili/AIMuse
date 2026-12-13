import type { AIMuseProject } from '@aimuse/core';
import type { TimelineSelection } from '../common/contracts';

/** Local membership keeps the first surviving clip as the disclosed editor.
 * Range consumers use current canonical bounds, including hidden members.
 */
export function clipMembersSelection(project: AIMuseProject, members: readonly string[], fallbackTracks: readonly string[] = []): TimelineSelection {
  const clipIds = [...new Set(members)].filter(id => { const clip = project.clips[id]; return clip && project.tracks[clip.trackId]; });
  const clips = clipIds.map(id => project.clips[id]);
  const trackIds = clips.length ? [...new Set(clips.map(clip => clip.trackId))] : [...new Set(fallbackTracks)].filter(id => project.tracks[id]);
  const selection: TimelineSelection = { trackIds, clipIds };
  let startTick = Infinity; let endTick = -Infinity;
  for (const clip of clips) {
    const end = clip.startTick + clip.durationTicks;
    if (!Number.isSafeInteger(clip.startTick) || clip.startTick < 0 || !Number.isSafeInteger(clip.durationTicks) || clip.durationTicks < 1 || !Number.isSafeInteger(end)) return selection;
    startTick = Math.min(startTick, clip.startTick); endTick = Math.max(endTick, end);
  }
  if (clips.length) Object.assign(selection, { startTick, endTick });
  return selection;
}

/** Plain activation replaces membership; Ctrl/Command toggles one identity. */
export function selectClipMembers(project: AIMuseProject, currentIds: readonly string[], targetId: string, toggle = false): TimelineSelection | undefined {
  const target = project.clips[targetId]; if (!target || !project.tracks[target.trackId]) return undefined;
  const members = toggle ? currentIds.includes(targetId) ? currentIds.filter(id => id !== targetId) : [...currentIds, targetId] : [targetId];
  return clipMembersSelection(project, members, [target.trackId]);
}
