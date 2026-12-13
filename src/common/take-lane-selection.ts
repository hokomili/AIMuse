import type { AIMuseProject, Id, ProjectOperation } from '@aimuse/core';

export interface TakeLaneSelectionCapture {
  projectId: Id;
  trackId: Id;
  expectedTrackRevision: number;
  expectedLanes: Array<{ laneId: Id; expectedRevision: number }>;
}
export function captureTakeLaneSelection(project: AIMuseProject, trackId: Id): TakeLaneSelectionCapture {
  return { projectId: project.id, trackId, expectedTrackRevision: project.tracks[trackId].revision, expectedLanes: Object.values(project.takeLanes).filter(lane => lane.trackId === trackId).map(lane => ({ laneId: lane.id, expectedRevision: lane.revision })) };
}
export function takeLaneSelection(captured: TakeLaneSelectionCapture, laneId: Id | null): Extract<ProjectOperation, { kind: 'take-lane.select' }> {
  return { kind: 'take-lane.select', trackId: captured.trackId, laneId, expectedTrackRevision: captured.expectedTrackRevision, expectedLanes: captured.expectedLanes.map(lane => ({ ...lane })) };
}
/** Stable audible structure; names and attribution alone do not change playback. */
export function takeLanePlaybackState(project: AIMuseProject, trackId?: Id): unknown {
  const lanes = Object.keys(project.takeLanes).sort().map(id => project.takeLanes[id]).filter(lane => trackId === undefined || lane.trackId === trackId).map(lane => ({ id: lane.id, trackId: lane.trackId, active: lane.active, clipIds: lane.clipIds }));
  const clips = Object.keys(project.clips).sort().map(id => project.clips[id]).filter(clip => clip.takeLaneId !== undefined && (trackId === undefined || clip.trackId === trackId)).map(clip => ({ id: clip.id, trackId: clip.trackId, takeLaneId: clip.takeLaneId }));
  const segments = Object.keys(project.compSegments).sort().map(id => project.compSegments[id]).filter(segment => trackId === undefined || segment.trackId === trackId).map(segment => ({ id: segment.id, trackId: segment.trackId, takeLaneId: segment.takeLaneId, startTick: segment.startTick, endTick: segment.endTick }));
  const compPlayback = Object.keys(project.tracks).sort().map(id => project.tracks[id]).filter(track => track.compPlaybackEnabled === true && (trackId === undefined || track.id === trackId)).map(track => ({ trackId: track.id, kind: track.kind, clipIds: track.clipIds }));
  return { lanes, clips, segments, compPlayback };
}
