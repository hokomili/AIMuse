import type { AIMuseProject, ProjectOperation, Track } from '@aimuse/core';

export type TrackDropPlacement = 'before' | 'after' | 'inside';
export interface TrackMoveSubject {
  projectId: string;
  source: Pick<Track, 'id' | 'revision' | 'name' | 'kind' | 'parentId'>;
  rootOrder: string[];
  tracks: Record<string, Pick<Track, 'name' | 'kind' | 'parentId' | 'collapsed'> & { childTrackIds: string[] }>;
}
export interface TrackDropPlan { targetId: string; placement: TrackDropPlacement; label: string; operation: Extract<ProjectOperation, { kind: 'track.move' }> }
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, index) => id === b[index]);

/** Capture membership independently of future project objects or mutable arrays. */
export function captureTrackMove(project: AIMuseProject, trackId: string): TrackMoveSubject | undefined {
  const track = project.tracks[trackId]; if (!track) return;
  const sourceOrder = track.parentId ? project.tracks[track.parentId]?.childTrackIds : project.trackOrder;
  if (!sourceOrder?.includes(track.id)) return;
  return { projectId: project.id, source: { id: track.id, revision: track.revision, name: track.name, kind: track.kind, parentId: track.parentId }, rootOrder: [...project.trackOrder], tracks: Object.fromEntries(Object.entries(project.tracks).map(([id, item]) => [id, { name: item.name, kind: item.kind, parentId: item.parentId, collapsed: item.collapsed, childTrackIds: [...item.childTrackIds] }])) };
}

/** A changed hierarchy/layout retires an unsent pointer subject, never rebases it. */
export function trackMoveStillCurrent(project: AIMuseProject, subject: TrackMoveSubject): boolean {
  if (project.id !== subject.projectId || project.tracks[subject.source.id]?.revision !== subject.source.revision || !same(project.trackOrder, subject.rootOrder) || Object.keys(project.tracks).length !== Object.keys(subject.tracks).length) return false;
  return Object.entries(subject.tracks).every(([id, captured]) => {
    const current = project.tracks[id];
    return current && current.kind === captured.kind && current.parentId === captured.parentId && current.collapsed === captured.collapsed && same(current.childTrackIds, captured.childTrackIds);
  });
}

/** Index is measured after removing the source, matching canonical track.move. */
export function trackDropPlan(subject: TrackMoveSubject, targetId: string, placement: TrackDropPlacement): TrackDropPlan | undefined {
  const target = subject.tracks[targetId]; if (!target || targetId === subject.source.id || placement === 'inside' && target.kind !== 'folder') return;
  const parentId = placement === 'inside' ? targetId : target.parentId;
  if (subject.source.kind === 'master' && parentId) return;
  const seen = new Set<string>(); let ancestor = parentId;
  while (ancestor) { if (ancestor === subject.source.id || seen.has(ancestor) || !subject.tracks[ancestor]) return; seen.add(ancestor); ancestor = subject.tracks[ancestor].parentId; }
  const original = parentId ? subject.tracks[parentId]?.childTrackIds : subject.rootOrder;
  if (!original || parentId && subject.tracks[parentId]?.kind !== 'folder') return;
  const destination = original.filter(id => id !== subject.source.id);
  const targetIndex = destination.indexOf(targetId);
  if (placement !== 'inside' && targetIndex < 0) return;
  const index = placement === 'inside' ? destination.length : targetIndex + (placement === 'after' ? 1 : 0);
  if (parentId === subject.source.parentId && original.indexOf(subject.source.id) === index) return;
  return { targetId, placement, label: `${placement === 'inside' ? 'Inside' : placement === 'before' ? 'Before' : 'After'} “${target.name}”`, operation: { kind: 'track.move', trackId: subject.source.id, ...(parentId ? { parentId } : {}), index, expectedRevision: subject.source.revision, expectedDestinationOrder: [...original] } };
}
