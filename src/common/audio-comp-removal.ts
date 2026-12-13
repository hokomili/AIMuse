import { assertAudioCompPlaybackCapture, captureAudioCompPlayback, type AIMuseProject, type AudioCompPlaybackCapture, type Id, type ProjectOperation } from '@aimuse/core';

export interface AudioCompRemovalCapture { segmentId: Id; subject: AudioCompPlaybackCapture }
export function captureAudioCompRemoval(project: AIMuseProject, trackId: Id, segmentId: Id): AudioCompRemovalCapture {
  const segment = Object.hasOwn(project.compSegments, segmentId) ? project.compSegments[segmentId] : undefined;
  if (!segment || segment.trackId !== trackId) throw new Error('Choose a current comp segment on this audio track.');
  const subject = captureAudioCompPlayback(project, trackId);
  if (!subject.segments.some(value => value.id === segmentId)) throw new Error('Choose a current comp segment on this audio track.');
  return { segmentId, subject };
}
export function audioCompRemoval(project: AIMuseProject, captured: AudioCompRemovalCapture): Extract<ProjectOperation, { kind: 'comp-segment.delete' }> {
  assertAudioCompPlaybackCapture(project, captured.subject.track.id, captured.subject.track.revision, captured.subject);
  const segment = captured.subject.segments.find(value => value.id === captured.segmentId);
  if (!segment) throw new Error('Choose a current comp segment on this audio track.');
  return { kind: 'comp-segment.delete', segmentId: captured.segmentId, expectedRevision: segment.revision, expectedAudioComp: structuredClone(captured.subject) };
}
