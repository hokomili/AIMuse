import type { AIMuseProject, Track } from '@aimuse/core';

/** Flatten every stored descendant in order, including collapsed folders. */
export function dawProjectTracks(project: AIMuseProject): Track[] {
  const tracks: Track[] = []; const seen = new Set<string>(); const pending = [...project.trackOrder].reverse();
  while (pending.length) {
    const trackId = pending.pop()!; if (seen.has(trackId)) continue; seen.add(trackId);
    const track = project.tracks[trackId]; if (!track) continue; tracks.push(track);
    for (let index = track.childTrackIds.length - 1; index >= 0; index--) pending.push(track.childTrackIds[index]);
  }
  return tracks;
}

/** Nest complete reciprocal metadata; preserve the existing flat fallback otherwise. */
export function dawTrackStructure(project: AIMuseProject, records: ReadonlyMap<string, string>): { xml: string; mapped: boolean } {
  const roots = new Set(project.trackOrder);
  const complete = roots.size === project.trackOrder.length && records.size === Object.keys(project.tracks).length && Object.entries(project.tracks).every(([trackId, track]) => {
    if (!records.has(track.id) || new Set(track.childTrackIds).size !== track.childTrackIds.length || (track.kind !== 'folder' && track.childTrackIds.length)) return false;
    if (track.parentId) {
      const parent = project.tracks[track.parentId];
      if (roots.has(trackId) || track.kind === 'master' || parent?.kind !== 'folder' || !parent.childTrackIds.includes(trackId)) return false;
    } else if (!roots.has(trackId)) return false;
    return track.childTrackIds.every(childId => project.tracks[childId]?.parentId === trackId);
  });
  if (!complete) return { xml: [...records.values()].join(''), mapped: false };
  const chunks: string[] = []; const pending = project.trackOrder.map(trackId => ({ trackId, close: false })).reverse();
  while (pending.length) {
    const entry = pending.pop()!;
    if (entry.close) { chunks.push('</Track>'); continue; }
    // The caller supplies a complete Track element with Channel before children.
    const track = project.tracks[entry.trackId];
    chunks.push(records.get(track.id)!.slice(0, -'</Track>'.length)); pending.push({ ...entry, close: true });
    const children = track.childTrackIds;
    for (let index = children.length - 1; index >= 0; index--) pending.push({ trackId: children[index], close: false });
  }
  return { xml: chunks.join(''), mapped: true };
}
