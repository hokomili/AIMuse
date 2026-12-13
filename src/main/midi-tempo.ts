import { createTempoMap, sortedTempoEvents, type AIMuseProject } from '@aimuse/core';

/** SMF has step tempos only; approximate each ramp with <=0.5 ms midpoint error. */
export function midiTempoEvents(project: AIMuseProject): Array<{ ticks: number; bpm: number }> {
  const points = sortedTempoEvents(project).filter((event, index, all) => all[index + 1]?.tick !== event.tick);
  const map = createTempoMap(project); const result: Array<{ ticks: number; bpm: number }> = [];
  const segment = (start: number, end: number): void => {
    const seconds = map.secondsAtTick(start); const duration = map.secondsAtTick(end) - seconds;
    const middle = Math.floor((start + end) / 2);
    const error = Math.abs(map.secondsAtTick(middle) - seconds - duration * (middle - start) / (end - start));
    if (end - start > 1 && error > 0.0005) { segment(start, middle); segment(middle, end); return; }
    result.push({ ticks: start, bpm: 60 * (end - start) / (project.settings.ppq * duration) });
  };
  for (let index = 0; index < points.length; index++) {
    const point = points[index]; const next = points[index + 1];
    if (point.curve === 'linear' && next && point.bpm !== next.bpm) segment(point.tick, next.tick);
    else result.push({ ticks: point.tick, bpm: point.bpm });
  }
  return result.length ? result : [{ ticks: 0, bpm: 120 }];
}
