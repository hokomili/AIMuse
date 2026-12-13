import type { AIMuseProject, Track } from '@aimuse/core';
import { trackHierarchyRows } from './track-hierarchy';

/** Routing includes all hierarchy members, independent of presentation collapse. */
export function routingTracks(project: AIMuseProject): Track[] {
  return trackHierarchyRows(project).map(row => row.track);
}

/** Output, send and detector edges all contribute to possible routing feedback. */
function reaches(project: AIMuseProject, start: string, target: string, ignoredSidechainId?: string, seen = new Set<string>()): boolean {
  if (start === target) return true;
  if (seen.has(start)) return false;
  seen.add(start);
  const track = project.tracks[start];
  if (!track || track.kind === 'master') return false;
  const outputs = Object.values(project.sends).filter(send => send.enabled && send.sourceTrackId === start).map(send => send.destinationTrackId);
  const output = track.routing.outputTrackId ?? project.trackOrder.find(id => project.tracks[id]?.kind === 'master');
  if (output) outputs.push(output);
  // Include bypassed destinations conservatively so re-enabling them stays safe.
  for (const route of Object.values(project.sidechains)) {
    if (route.enabled && route.id !== ignoredSidechainId && route.sourceTrackId === start) {
      const destination = project.devices[route.destinationDeviceId]; if (destination) outputs.push(destination.trackId);
    }
  }
  return outputs.some(next => reaches(project, next, target, ignoredSidechainId, seen));
}

/** A new edge is safe only when its destination cannot reach the source. */
export function availableRoutingDestinations(project: AIMuseProject, sourceId: string) {
  return routingTracks(project).filter(track => ['aux', 'master'].includes(track.kind) && !reaches(project, track.id, sourceId));
}

/** Replacing a detector edge excludes only that route from the feedback check. */
export function availableCompressorKeySources(project: AIMuseProject, destinationTrackId: string, routeId?: string) {
  return routingTracks(project).filter(track => !['folder', 'master'].includes(track.kind) && !reaches(project, destinationTrackId, track.id, routeId));
}
