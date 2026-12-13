import { audioCompPlaybackSegments, ticksToSamples, type AIMuseProject, type Clip, type Id } from '@aimuse/core';

export type AudioContributionGate = (absoluteFrame: number) => boolean;
interface FrameInterval { start: number; end: number }

/** A lane's sorted disjoint spans; search is logarithmic and never creates a mixed-track mask. */
function firstEndingAfter(intervals: FrameInterval[], frame: number): number {
  let low = 0, high = intervals.length;
  while (low < high) { const middle = Math.floor((low + high) / 2); if (intervals[middle].end <= frame) low = middle + 1; else high = middle; }
  return low;
}

export function createAudioCompPlaybackPlan(project: AIMuseProject, trackId: Id, sampleAtTick = (tick: number) => ticksToSamples(project, tick)) {
  const segments = audioCompPlaybackSegments(project, trackId), lanes = new Map<Id, FrameInterval[]>();
  const sample = (tick: number) => { const value = sampleAtTick(tick); if (!Number.isSafeInteger(value) || value < 0) throw new Error('Audio comp boundary has an invalid absolute sample frame.'); return value; };
  let previousEnd = -1;
  for (const segment of segments) {
    const start = sample(segment.startTick), end = sample(segment.endTick);
    if (end < start || start < previousEnd) throw new Error('Audio comp sample frame ranges are not forward and disjoint.');
    previousEnd = end;
    if (start === end) continue;
    const intervals = lanes.get(segment.takeLaneId) ?? []; intervals.push({ start, end }); lanes.set(segment.takeLaneId, intervals);
  }
  const gateForClip = (clip: Clip): AudioContributionGate | undefined => {
    if (clip.takeLaneId === undefined) return undefined;
    const intervals = lanes.get(clip.takeLaneId) ?? [];
    return frame => { const interval = intervals[firstEndingAfter(intervals, frame)]; return Boolean(interval && interval.start <= frame); };
  };
  const contributes = (clip: Clip, endFrame: number): boolean => {
    if (clip.takeLaneId === undefined) return true;
    const start = sample(clip.startTick), end = Math.min(endFrame, sample(clip.startTick + clip.durationTicks));
    if (start >= end) return false;
    const intervals = lanes.get(clip.takeLaneId) ?? [], interval = intervals[firstEndingAfter(intervals, start)];
    return Boolean(interval && interval.start < end);
  };
  return { gateForClip, contributes };
}
