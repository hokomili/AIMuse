import type { AutomationLane, AutomationPoint } from './model';

/** Existing track lanes store normalized values, matching the original editor. */
export function trackAutomationValue(parameter: 'gainDb' | 'pan', normalized: number): number {
  return parameter === 'gainDb' ? normalized * 72 - 60 : normalized * 2 - 1;
}

export function normalizeTrackAutomationValue(parameter: 'gainDb' | 'pan', value: number): number {
  return parameter === 'gainDb' ? (value + 60) / 72 : (value + 1) / 2;
}

export function orderedAutomationPoints(lane: AutomationLane): AutomationPoint[] {
  // Stable sort gives equal-tick points their explicit pointOrder precedence.
  return lane.pointOrder.map(id => lane.points[id]).sort((a, b) => a.tick - b.tick);
}

export function interpolateAutomation(left: AutomationPoint, right: AutomationPoint, tick: number): number {
  if (left.curve === 'hold') return left.value;
  const x = Math.max(0, Math.min(1, (tick - left.tick) / (right.tick - left.tick)));
  // Cubic Bezier controls: (1/3, (1+t)/3), (2/3, (2+t)/3).
  // This reduces to x+t*x*(1-x), stays monotone and cannot overshoot.
  const amount = left.curve === 'bezier' ? x + (left.tension ?? 0) * x * (1 - x) : x;
  return left.value + (right.value - left.value) * amount;
}

/** Monotonic playback cursor; undefined before the first point uses the static fader. */
export function automationReader(lane: AutomationLane): (tick: number) => number | undefined {
  const points = orderedAutomationPoints(lane);
  let index = -1;
  return tick => {
    if (index >= 0 && tick < points[index].tick) index = -1;
    while (index + 1 < points.length && points[index + 1].tick <= tick) index++;
    const point = points[index];
    if (!point) return undefined;
    const next = points[index + 1];
    return next ? interpolateAutomation(point, next, tick) : point.value;
  };
}
