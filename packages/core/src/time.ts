import type { AIMuseProject, TempoEvent } from './model';

type TimeProject = Pick<AIMuseProject, 'settings' | 'tempoEvents' | 'tempoOrder'>;

export function sortedTempoEvents(project: Pick<AIMuseProject, 'tempoEvents' | 'tempoOrder'>): TempoEvent[] {
  return project.tempoOrder.map((id) => project.tempoEvents[id]).filter(Boolean).sort((a, b) => a.tick - b.tick);
}

interface TempoSegment { tick: number; seconds: number; bpm: number; slope: number }

/** Compile once for sample-by-sample use; a tempo event's curve leads to the next event. */
export function createTempoMap(project: TimeProject): { secondsAtTick(tick: number): number; tickAtSeconds(seconds: number): number; bpmAtTick(tick: number): number } {
  const points: Array<Pick<TempoEvent, 'tick' | 'bpm' | 'curve'>> = [];
  for (const event of sortedTempoEvents(project)) {
    if (points.at(-1)?.tick === event.tick) points[points.length - 1] = event;
    else points.push(event);
  }
  if (!points.length || points[0].tick > 0) points.unshift({ tick: 0, bpm: points[0]?.bpm ?? 120, curve: 'step' });
  const factor = 60 / project.settings.ppq;
  const duration = (bpm: number, slope: number, ticks: number) => slope === 0 ? factor * ticks / bpm : factor / slope * Math.log1p(slope * ticks / bpm);
  const segments: TempoSegment[] = [];
  for (let index = 0; index < points.length; index++) {
    const point = points[index]; const next = points[index + 1]; const previous = segments[index - 1];
    const seconds = previous ? previous.seconds + duration(previous.bpm, previous.slope, point.tick - previous.tick) : 0;
    segments.push({ tick: point.tick, seconds, bpm: point.bpm, slope: point.curve === 'linear' && next ? (next.bpm - point.bpm) / (next.tick - point.tick) : 0 });
  }
  // Cursors make successive playback samples O(1), with binary lookup for seeks.
  const locator = (field: 'tick' | 'seconds') => {
    let index = 0;
    return (value: number): TempoSegment => {
      if (value < segments[index][field] || (index + 1 < segments.length && value >= segments[index + 1][field])) {
        let low = 0; let high = segments.length - 1;
        while (low < high) { const middle = Math.ceil((low + high) / 2); if (segments[middle][field] <= value) low = middle; else high = middle - 1; }
        index = low;
      }
      return segments[index];
    };
  };
  const tickSegment = locator('tick'); const secondsSegment = locator('seconds');
  return {
    bpmAtTick(tick) {
      const segment = tickSegment(Math.max(0, tick));
      return segment.bpm + segment.slope * (Math.max(0, tick) - segment.tick);
    },
    secondsAtTick(tick) {
      if (tick <= 0) return 0;
      const segment = tickSegment(tick);
      return segment.seconds + duration(segment.bpm, segment.slope, tick - segment.tick);
    },
    tickAtSeconds(seconds) {
      if (seconds <= 0) return 0;
      const segment = secondsSegment(seconds); const elapsed = seconds - segment.seconds;
      const delta = segment.slope === 0 ? elapsed * segment.bpm / factor : segment.bpm / segment.slope * Math.expm1(elapsed * segment.slope / factor);
      return segment.tick + delta;
    },
  };
}

export function ticksToSeconds(project: TimeProject, ticks: number): number {
  return createTempoMap(project).secondsAtTick(ticks);
}

export function tempoAtTick(project: TimeProject, tick: number): number {
  return createTempoMap(project).bpmAtTick(tick);
}

export function ticksToSamples(project: TimeProject, ticks: number): number {
  return Math.round(ticksToSeconds(project, ticks) * project.settings.sampleRate);
}

export function secondsToTicks(project: TimeProject, seconds: number): number {
  return Math.round(createTempoMap(project).tickAtSeconds(seconds));
}

export function samplesToTicks(project: TimeProject, samples: number): number {
  return secondsToTicks(project, samples / project.settings.sampleRate);
}

/** Cover a real-time duration at any project position, rounding the ending tick outward. */
export function endTickAfterSeconds(project: TimeProject, startTick: number, seconds: number): number {
  const map = createTempoMap(project);
  return Math.ceil(map.tickAtSeconds(map.secondsAtTick(startTick) + seconds) - 1e-7);
}
