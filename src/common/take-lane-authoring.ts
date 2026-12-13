import type { AIMuseProject, Id, ProjectOperation, TakeLane } from '@aimuse/core';

export interface TakeLaneAuthoringCapture {
  projectId: Id;
  trackId: Id;
  expectedTrackRevision: number;
  expectedLanes: Array<{ laneId: Id; expectedRevision: number; expectedClipIds: Id[] }>;
}
export interface ClipTakeLaneCapture extends TakeLaneAuthoringCapture { clipId: Id; expectedClipRevision: number; expectedTakeLaneId: Id | null }
export function captureTakeLaneAuthoring(project: AIMuseProject, trackId: Id): TakeLaneAuthoringCapture {
  return { projectId: project.id, trackId, expectedTrackRevision: project.tracks[trackId].revision, expectedLanes: Object.values(project.takeLanes).filter(lane => lane.trackId === trackId).map(lane => ({ laneId: lane.id, expectedRevision: lane.revision, expectedClipIds: [...lane.clipIds] })) };
}
export function captureClipTakeLane(project: AIMuseProject, clipId: Id): ClipTakeLaneCapture {
  const clip = project.clips[clipId]; return { ...captureTakeLaneAuthoring(project, clip.trackId), clipId, expectedClipRevision: clip.revision, expectedTakeLaneId: clip.takeLaneId ?? null };
}
const guards = (captured: TakeLaneAuthoringCapture) => ({ expectedTrackRevision: captured.expectedTrackRevision, expectedLanes: captured.expectedLanes.map(lane => ({ ...lane, expectedClipIds: [...lane.expectedClipIds] })) });
export function takeLaneCreation(captured: TakeLaneAuthoringCapture, lane: TakeLane): Extract<ProjectOperation, { kind: 'take-lane.create' }> {
  return { kind: 'take-lane.create', lane: structuredClone(lane), ...guards(captured) };
}
export function clipTakeLaneAssignment(captured: ClipTakeLaneCapture, laneId: Id | null): Extract<ProjectOperation, { kind: 'take-lane.assign' }> {
  return { kind: 'take-lane.assign', trackId: captured.trackId, clipId: captured.clipId, laneId, expectedClipRevision: captured.expectedClipRevision, expectedTakeLaneId: captured.expectedTakeLaneId, ...guards(captured) };
}
/** Duplicate names stay valid; show their full identities in the choice text. */
export function takeLaneLabels(lanes: readonly TakeLane[]): Map<Id, string> {
  const counts = new Map<string, number>(); for (const lane of lanes) counts.set(lane.name, (counts.get(lane.name) ?? 0) + 1);
  return new Map(lanes.map(lane => [lane.id, counts.get(lane.name)! > 1 ? lane.name + ' · ' + lane.id : lane.name]));
}
