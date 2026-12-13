import type { AIMuseProject, Id, ProjectOperation } from '@aimuse/core';

export interface TakeLaneRenameCapture {
  projectId: Id;
  trackId: Id;
  laneId: Id;
  expectedRevision: number;
  expectedCreatedAt: string;
  name: string;
}
export function captureTakeLaneRename(project: AIMuseProject, trackId: Id, laneId: Id): TakeLaneRenameCapture {
  const lane = project.takeLanes[laneId]; const track = project.tracks[trackId];
  if (!track || !['audio', 'instrument'].includes(track.kind) || !lane || lane.trackId !== trackId) throw new Error('The take lane changed or is missing. Choose a current lane.');
  return { projectId: project.id, trackId, laneId, expectedRevision: lane.revision, expectedCreatedAt: lane.createdAt, name: lane.name };
}
export function takeLaneRename(project: AIMuseProject, captured: TakeLaneRenameCapture, name: string): Extract<ProjectOperation, { kind: 'take-lane.update' }> | undefined {
  const current = captureTakeLaneRename(project, captured.trackId, captured.laneId);
  if (current.projectId !== captured.projectId || current.expectedRevision !== captured.expectedRevision || current.expectedCreatedAt !== captured.expectedCreatedAt || current.name !== captured.name) throw new Error('The take lane changed or was replaced. Retry from its current name.');
  // An untouched legacy name is not an instruction to normalize saved whitespace.
  if (name === captured.name) return;
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 200) throw new Error('Take lane name must contain 1–200 characters.');
  if (trimmed === captured.name) return;
  return { kind: 'take-lane.update', laneId: captured.laneId, changes: { name: trimmed }, expectedRevision: captured.expectedRevision, expectedTrackId: captured.trackId, expectedCreatedAt: captured.expectedCreatedAt };
}
