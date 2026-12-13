export interface TrackScrollBounds { left: number; top: number; width: number; height: number }
export interface TrackScrollRow extends TrackScrollBounds { id: string }
export interface TrackScrollViewport { left: number; right: number; top: number; bottom: number }

/** Pixels for this frame: vertical only, with no catch-up jump after a pause. */
export function trackEdgeScrollDelta(point: { x: number; y: number }, view: TrackScrollViewport, elapsedMs: number): number {
  if (![point.x, point.y, view.left, view.right, view.top, view.bottom, elapsedMs].every(Number.isFinite) || elapsedMs <= 0 || view.right <= view.left || view.bottom - view.top < 32 || point.x < view.left || point.x > view.right || point.y < view.top || point.y > view.bottom) return 0;
  const band = Math.min(28, (view.bottom - view.top) / 3); const strength = point.y < view.top + band ? -(1 - (point.y - view.top) / band) : point.y > view.bottom - band ? 1 - (view.bottom - point.y) / band : 0;
  return Math.round(strength * 360 * Math.min(elapsedMs, 32) / 1000);
}

/** Accept a scroll translation, never a fresh layout, identity or row ordering. */
export function trackScrollTranslationMatches(before: TrackScrollBounds, rows: readonly TrackScrollRow[], after: TrackScrollBounds, nextRows: readonly TrackScrollRow[], delta: number): boolean {
  const matches = (a: TrackScrollBounds, b: TrackScrollBounds) => [a.left, a.top, a.width, a.height, b.left, b.top, b.width, b.height].every(Number.isFinite) && a.width >= 0 && a.height >= 0 && b.width >= 0 && b.height >= 0 && Math.abs(a.left - b.left) <= 0.5 && Math.abs(a.top - delta - b.top) <= 0.5 && Math.abs(a.width - b.width) <= 0.5 && Math.abs(a.height - b.height) <= 0.5;
  return Number.isFinite(delta) && matches(before, after) && rows.length === nextRows.length && rows.every((row, i) => Boolean(row.id) && row.id === nextRows[i].id && matches(row, nextRows[i]));
}
