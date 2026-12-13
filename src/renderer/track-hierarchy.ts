import type { AIMuseProject, Track } from '@aimuse/core';

export interface TrackHierarchyRow { track: Track; depth: number }

/** New root tracks precede the current Master, including after explicit reorder. */
export function rootTrackInsertion(project: AIMuseProject) {
  const masterIndex = project.trackOrder.findIndex(id => project.tracks[id]?.kind === 'master');
  return { index: masterIndex < 0 ? project.trackOrder.length : masterIndex, expectedDestinationOrder: [...project.trackOrder] };
}

/** Presentation follows stored membership and never changes canonical hierarchy. */
export function trackHierarchyRows(project: AIMuseProject, visibleOnly = false): TrackHierarchyRow[] {
  const rows: TrackHierarchyRow[] = []; const seen = new Set<string>();
  const pending = project.trackOrder.map(trackId => ({ trackId, depth: 0 })).reverse();
  while (pending.length) {
    const entry = pending.pop()!; if (seen.has(entry.trackId)) continue; seen.add(entry.trackId);
    const track = project.tracks[entry.trackId]; if (!track) continue; rows.push({ track, depth: entry.depth });
    if (visibleOnly && track.kind === 'folder' && track.collapsed) continue;
    for (let i = track.childTrackIds.length - 1; i >= 0; i--) pending.push({ trackId: track.childTrackIds[i], depth: entry.depth + 1 });
  }
  return rows;
}

/** Compute aligned row offsets in one pass without mutating the input rows. */
export function trackHierarchyLayout(rows: readonly TrackHierarchyRow[], normalHeight: number, collapsedHeight: number) {
  const entries: Array<{ trackId: string; top: number; height: number }> = []; let height = 0;
  for (const { track } of rows) {
    const rowHeight = track.collapsed ? collapsedHeight : normalHeight; entries.push({ trackId: track.id, top: height, height: rowHeight }); height += rowHeight;
  }
  return { entries, height };
}

/** A folder cannot become a child of itself or any member of its own subtree. */
export function availableTrackParents(project: AIMuseProject, track: Track): Track[] {
  if (track.kind === 'master') return [];
  const excluded = new Set([track.id]); const pending = [...track.childTrackIds];
  while (pending.length) {
    const id = pending.pop()!; if (excluded.has(id)) continue; excluded.add(id);
    for (const childId of project.tracks[id]?.childTrackIds ?? []) pending.push(childId);
  }
  return trackHierarchyRows(project).map(row => row.track).filter(candidate => candidate.kind === 'folder' && !excluded.has(candidate.id));
}
