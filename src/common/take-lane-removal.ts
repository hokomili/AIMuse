import type { AIMuseProject, Id, ProjectOperation } from '@aimuse/core';
import { captureTakeLaneRename, takeLaneRename, type TakeLaneRenameCapture } from './take-lane-rename';

export function takeLaneRemovalError(project: AIMuseProject, laneId: Id): string | undefined {
  const lane = project.takeLanes[laneId]; const track = lane && project.tracks[lane.trackId];
  if (!lane || !track || !['audio', 'instrument'].includes(track.kind)) return 'Choose a current audio/instrument take lane.';
  if (typeof lane.name !== 'string' || !lane.name.length || lane.name.length > 200) return 'Take lane name is invalid.';
  if (lane.active !== false || !Array.isArray(lane.clipIds) || lane.clipIds.length || Object.values(project.clips).some(clip => clip.takeLaneId === lane.id)) return 'Only an empty inactive lane without clip references can be removed.';
  if (Object.values(project.compSegments).some(segment => segment.takeLaneId === lane.id)) return 'A lane referenced by comp segments cannot be removed here.';
}
export function captureTakeLaneRemoval(project: AIMuseProject, trackId: Id, laneId: Id): TakeLaneRenameCapture {
  const captured = captureTakeLaneRename(project, trackId, laneId); const error = takeLaneRemovalError(project, laneId); if (error) throw new Error(error); return captured;
}
export function takeLaneRemoval(project: AIMuseProject, captured: TakeLaneRenameCapture): Extract<ProjectOperation, { kind: 'take-lane.delete' }> {
  // Reuse the detached scope/revision/creation/exact-name preflight; unchanged naming emits no update.
  takeLaneRename(project, captured, captured.name);
  const error = takeLaneRemovalError(project, captured.laneId); if (error) throw new Error(error);
  return { kind: 'take-lane.delete', laneId: captured.laneId, expectedRevision: captured.expectedRevision, expectedTrackId: captured.trackId, expectedCreatedAt: captured.expectedCreatedAt, requireEmptyInactive: true };
}
