import { assertAudioCompPlaybackCapture, audioCompPlaybackSegments, captureAudioCompPlayback, entityBase, type AIMuseProject, type AudioCompPlaybackCapture, type CompSegment, type Id, type ProjectOperation } from '@aimuse/core';

export interface AudioCompRangeCapture { subject: AudioCompPlaybackCapture; segment: CompSegment; existing: boolean }
export class AudioCompRangeStaleError extends Error {}
export function captureAudioCompRange(project: AIMuseProject, trackId: Id, segmentId?: Id): AudioCompRangeCapture {
  const subject = captureAudioCompPlayback(project, trackId);
  const segment = segmentId === undefined ? { ...entityBase('comp'), trackId, takeLaneId: '', startTick: 0, endTick: 1 } : Object.hasOwn(project.compSegments, segmentId) ? project.compSegments[segmentId] : undefined;
  if (!segment || segment.trackId !== trackId) throw new Error('Choose a current comp range on this audio track.');
  return { subject, segment: structuredClone(segment), existing: segmentId !== undefined };
}
export function audioCompRange(project: AIMuseProject, captured: AudioCompRangeCapture, laneId: Id, startTick: number, endTick: number): Extract<ProjectOperation, { kind: 'comp-segment.upsert' }> {
  try { assertAudioCompPlaybackCapture(project, captured.subject.track.id, captured.subject.track.revision, captured.subject); }
  catch (cause) { throw new AudioCompRangeStaleError(cause instanceof Error ? cause.message : String(cause)); }
  if (!Number.isSafeInteger(startTick) || !Number.isSafeInteger(endTick) || startTick < 0 || endTick < 0) throw new Error('Enter a nonnegative safe whole tick for each bound.');
  if (endTick <= startTick) throw new Error('Choose a nonempty forward tick range.');
  if (!Object.hasOwn(project.takeLanes, laneId) || project.takeLanes[laneId].trackId !== captured.subject.track.id) throw new Error('Choose a current take lane on this audio track.');
  if (!captured.existing && Object.hasOwn(project.compSegments, captured.segment.id)) throw new AudioCompRangeStaleError('Comp range target changed. Observe current records before choosing again.');
  const segment = { ...structuredClone(captured.segment), takeLaneId: laneId, startTick, endTick };
  audioCompPlaybackSegments({ ...project, compSegments: { ...project.compSegments, [segment.id]: segment } }, segment.trackId);
  return { kind: 'comp-segment.upsert', segment, ...(captured.existing ? { expectedRevision: captured.segment.revision } : {}), expectedAudioComp: structuredClone(captured.subject) };
}
