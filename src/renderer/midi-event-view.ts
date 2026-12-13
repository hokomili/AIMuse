import type { MidiEventPosition } from './midi-event-gesture';

export interface MidiEventWindow { startTick: number; durationTicks: number }
const MAX = Number.MAX_SAFE_INTEGER;

export function midiEventExtent(duration: number, events: MidiEventPosition[]): number {
  return events.reduce((end, event) => Math.max(end, Math.min(MAX, event.tick + 1)), Math.max(1, Math.min(MAX, duration)));
}

export function boundMidiEventWindow(extent: number, requested?: MidiEventWindow): MidiEventWindow {
  const durationTicks = Math.max(1, Math.min(extent, Math.round(requested?.durationTicks ?? extent)));
  return { startTick: Math.max(0, Math.min(extent - durationTicks, Math.round(requested?.startTick ?? 0))), durationTicks };
}

export function centerMidiEventWindow(extent: number, durationTicks: number, center: number): MidiEventWindow {
  const width = boundMidiEventWindow(extent, { startTick: 0, durationTicks }).durationTicks;
  return boundMidiEventWindow(extent, { startTick: Math.round(center - width / 2), durationTicks: width });
}

export function zoomMidiEventWindow(extent: number, view: MidiEventWindow, factor: number, selectedTick?: number): MidiEventWindow {
  const center = selectedTick !== undefined && selectedTick >= view.startTick && selectedTick <= view.startTick + view.durationTicks ? selectedTick : view.startTick + view.durationTicks / 2;
  return centerMidiEventWindow(extent, Math.max(Math.min(240, extent), Math.min(extent, Math.round(view.durationTicks * factor))), center);
}

/** Input order breaks equal-tick ties. No stored value is invented before the first event. */
export function midiEventWindowPlot<T extends MidiEventPosition>(events: T[], view: MidiEventWindow) {
  const ordered = [...events].sort((a, b) => a.tick - b.tick);
  const endTick = view.startTick + view.durationTicks;
  const visible: T[] = []; const plot: Array<{ x: number; value: number }> = [];
  let held: number | undefined;
  for (const event of ordered) { if (event.tick >= view.startTick) break; held = event.value; }
  const heldAtStart = held;
  if (held !== undefined) plot.push({ x: 0, value: held });
  for (const event of ordered) {
    if (event.tick < view.startTick) continue;
    if (event.tick > endTick) break;
    const x = (event.tick - view.startTick) / view.durationTicks * 1000;
    visible.push(event);
    if (held !== undefined) plot.push({ x, value: held });
    plot.push({ x, value: event.value }); held = event.value;
  }
  if (held !== undefined) plot.push({ x: 1000, value: held });
  return { visible, plot, heldAtStart };
}
