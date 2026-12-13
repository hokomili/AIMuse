import type { AIMuseProject, TimeSignatureEvent } from './model';

type MeterProject = Pick<AIMuseProject, 'settings' | 'timeSignatureEvents' | 'timeSignatureOrder'>;
interface MeterPoint { tick: number; numerator: number; denominator: TimeSignatureEvent['denominator'] }
interface MeterSegment extends MeterPoint { bar: number; ticksPerBeat: number; ticksPerBar: number }
export interface MusicalPosition extends MeterPoint { bar: number; beat: number; tickInBeat: number; barStartTick: number }
export interface MeterBar extends MeterPoint { number: number; endTick: number; ticksPerBeat: number }

export function sortedMeterEvents(project: Pick<AIMuseProject, 'timeSignatureEvents' | 'timeSignatureOrder'>): TimeSignatureEvent[] {
  return project.timeSignatureOrder.map(id => project.timeSignatureEvents[id]).filter(Boolean).sort((a, b) => a.tick - b.tick);
}

/** Every meter change begins a new bar; an interrupted previous bar counts once. */
export function createMeterMap(project: MeterProject) {
  const points: MeterPoint[] = [];
  for (const event of sortedMeterEvents(project)) {
    if (points.at(-1)?.tick === event.tick) points[points.length - 1] = event;
    else points.push(event);
  }
  if (!points.length || points[0].tick > 0) points.unshift({ tick: 0, numerator: 4, denominator: 4 });
  const segments: MeterSegment[] = [];
  for (const point of points) {
    const previous = segments.at(-1); const ticksPerBeat = project.settings.ppq * 4 / point.denominator;
    segments.push({ ...point, bar: previous ? previous.bar + Math.ceil((point.tick - previous.tick) / previous.ticksPerBar) : 1, ticksPerBeat, ticksPerBar: ticksPerBeat * point.numerator });
  }
  const indexAt = (tick: number) => {
    let low = 0; let high = segments.length - 1;
    while (low < high) { const middle = Math.ceil((low + high) / 2); if (segments[middle].tick <= tick) low = middle; else high = middle - 1; }
    return low;
  };
  const positionAtTick = (tick: number): MusicalPosition => {
    const at = Math.max(0, tick); const segment = segments[indexAt(at)]; const delta = at - segment.tick;
    const bars = Math.floor(delta / segment.ticksPerBar); const withinBar = delta - bars * segment.ticksPerBar;
    const beat = Math.floor(withinBar / segment.ticksPerBeat);
    return { tick: at, bar: segment.bar + bars, beat: beat + 1, tickInBeat: Math.floor(withinBar - beat * segment.ticksPerBeat), barStartTick: segment.tick + bars * segment.ticksPerBar, numerator: segment.numerator, denominator: segment.denominator };
  };
  return {
    positionAtTick,
    meterAtTick(tick: number): MeterPoint { const { numerator, denominator, tick: start } = segments[indexAt(Math.max(0, tick))]; return { tick: start, numerator, denominator }; },
    barsInRange(startTick: number, endTick: number, limit = 4096): MeterBar[] {
      if (endTick <= startTick) return [];
      const bars: MeterBar[] = []; let cursor = positionAtTick(startTick).barStartTick;
      while (cursor < endTick && bars.length < limit) {
        const index = indexAt(cursor); const segment = segments[index]; const position = positionAtTick(cursor);
        const end = Math.min(position.barStartTick + segment.ticksPerBar, segments[index + 1]?.tick ?? Infinity);
        if (end <= cursor) break;
        bars.push({ tick: position.barStartTick, endTick: end, number: position.bar, ticksPerBeat: segment.ticksPerBeat, numerator: segment.numerator, denominator: segment.denominator });
        cursor = end;
      }
      return bars;
    },
  };
}
