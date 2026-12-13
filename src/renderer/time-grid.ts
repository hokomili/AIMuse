export interface TimeGridWindow { startTick: number; durationTicks: number }

function range(view: TimeGridWindow, snapTicks: number): number {
  const end = view.startTick + view.durationTicks;
  if (!Number.isSafeInteger(view.startTick) || view.startTick < 0 || !Number.isSafeInteger(view.durationTicks) || view.durationTicks < 1 || !Number.isSafeInteger(end) || !Number.isSafeInteger(snapTicks) || snapTicks < 1) throw new Error('Time snap requires an exact positive grid and time range.');
  return end;
}

/** Closest zero-origin grid tick inside the visible page; never invent an off-grid boundary. */
export function timePointerTick(view: TimeGridWindow, fraction: number, snapTicks: number): number {
  const end = range(view, snapTicks);
  if (!Number.isFinite(fraction)) throw new Error('Time pointer position must be finite.');
  const offset = (snapTicks - view.startTick % snapTicks) % snapTicks;
  if (offset > view.durationTicks) throw new Error('No snap line in this view. Zoom out or choose a finer snap.');
  const first = view.startTick + offset; const last = end - end % snapTicks;
  const raw = view.startTick + Math.max(0, Math.min(1, fraction)) * view.durationTicks;
  const remainder = raw % snapTicks;
  const nearest = remainder < snapTicks / 2 ? raw - remainder : raw + (snapTicks - remainder);
  return Math.max(first, Math.min(last, nearest));
}

/** Omit intermediate grid lines in dense views, with at most 65 zero-origin lines. */
export function timeGridLines(view: TimeGridWindow, snapTicks: number): Array<{ tick: number; x: number }> {
  const end = range(view, snapTicks); if (snapTicks === 1) return [];
  const step = snapTicks * 2 ** Math.max(0, Math.ceil(Math.log2(view.durationTicks / snapTicks / 64)));
  const offset = (step - view.startTick % step) % step;
  if (offset > view.durationTicks) return [];
  const lines: Array<{ tick: number; x: number }> = [];
  for (let tick = view.startTick + offset; tick <= end;) {
    lines.push({ tick, x: (tick - view.startTick) / view.durationTicks * 1000 });
    if (step > end - tick) break;
    tick += step;
  }
  return lines;
}

/** Snap the movement, retaining each event's original grid offset; bounds apply afterward. */
export function snapTickDelta(ticks: number, snapTicks: number): number {
  if (!Number.isFinite(ticks) || !Number.isSafeInteger(snapTicks) || snapTicks < 1) throw new Error('Time movement requires a finite delta and an exact positive grid.');
  return Math.max(-Number.MAX_SAFE_INTEGER, Math.min(Number.MAX_SAFE_INTEGER, Math.round(ticks / snapTicks) * snapTicks));
}
