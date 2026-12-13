export interface TrackSelectionModifiers { toggle?: boolean; range?: boolean }

/** Selection is local; a range follows only the currently visible hierarchy. */
export function selectTrackMembers(visibleIds: readonly string[], currentIds: readonly string[], targetId: string, anchorId: string | undefined, modifiers: TrackSelectionModifiers = {}) {
  const membership = new Set(visibleIds); const visible = [...membership]; const target = visible.indexOf(targetId);
  if (target < 0) return undefined;
  const current = [...new Set(currentIds)];
  if (modifiers.range) {
    const anchor = anchorId && membership.has(anchorId) ? anchorId : current.find(id => membership.has(id)) ?? targetId;
    const start = visible.indexOf(anchor); const interval = visible.slice(Math.min(start, target), Math.max(start, target) + 1);
    const range = [anchor, ...interval.filter(id => id !== anchor)];
    return { trackIds: modifiers.toggle ? [...new Set([...current, ...range])] : range, anchorId: anchor };
  }
  return { trackIds: modifiers.toggle ? current.includes(targetId) ? current.filter(id => id !== targetId) : [...current, targetId] : [targetId], anchorId: targetId };
}

export function adjacentTrack(visibleIds: readonly string[], trackId: string, key: 'ArrowUp' | 'ArrowDown' | 'Home' | 'End') {
  const index = visibleIds.indexOf(trackId); if (index < 0) return undefined;
  const next = key === 'Home' ? 0 : key === 'End' ? visibleIds.length - 1 : Math.max(0, Math.min(visibleIds.length - 1, index + (key === 'ArrowUp' ? -1 : 1)));
  return visibleIds[next];
}
