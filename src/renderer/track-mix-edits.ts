import type { AIMuseProject, Track } from '@aimuse/core';
import { transaction } from './editor-helpers';

export interface TrackMixSnapshot { projectId: string; trackId: string; revision: number }
export type TrackMixChanges = Partial<Pick<Track, 'gainDb' | 'pan' | 'mute' | 'solo'>>;
export function captureTrackMix(project: AIMuseProject, track: Track): TrackMixSnapshot {
  return { projectId: project.id, trackId: track.id, revision: track.revision };
}
export function trackMixEdit(project: AIMuseProject, base: TrackMixSnapshot, changes: TrackMixChanges) {
  const track = project.tracks[base.trackId];
  if (project.id !== base.projectId || !track) throw new Error('The mixer track changed. Retry from the current values.');
  return transaction(project, 'Mix ' + track.name, [{ kind: 'track.update', trackId: base.trackId, changes, expectedRevision: base.revision }]);
}
