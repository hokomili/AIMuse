import type { MidiClip, MidiNote } from '@aimuse/core';

interface PedalPoint { tick: number; down: boolean; releaseTick: number }

/** Clip-relative CC64 state, compiled once and reset at each clip repetition. */
export function sustainNoteOff(clip: Pick<MidiClip, 'controls' | 'controlOrder'>): (note: Pick<MidiNote, 'startTick' | 'durationTicks' | 'channel'>, cycleEnd: number) => number {
  const channels = new Map<number, PedalPoint[]>();
  // Stable sorting retains canonical controlOrder for simultaneous pedal events.
  const controls = clip.controlOrder.map(id => clip.controls[id]).filter(event => event?.controller === 64).sort((a, b) => a.tick - b.tick);
  for (const event of controls) {
    const points = channels.get(event.channel) ?? [];
    if (points.at(-1)?.tick === event.tick) points.pop();
    points.push({ tick: event.tick, down: event.value >= 0.5, releaseTick: Infinity });
    channels.set(event.channel, points);
  }
  for (const points of channels.values()) {
    let nextUp = Infinity;
    for (let i = points.length - 1; i >= 0; i--) {
      if (!points[i].down) nextUp = points[i].tick;
      points[i].releaseTick = nextUp;
    }
  }
  return (note, cycleEnd) => {
    const off = Math.min(note.startTick + note.durationTicks, cycleEnd);
    const points = channels.get(note.channel);
    if (!points) return off;
    let low = 0; let high = points.length;
    while (low < high) { const mid = Math.floor((low + high) / 2); if (points[mid].tick <= off) low = mid + 1; else high = mid; }
    const point = points[low - 1];
    return point?.down ? Math.min(point.releaseTick, cycleEnd) : off;
  };
}
