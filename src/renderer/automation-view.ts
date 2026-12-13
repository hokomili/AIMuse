import type { AutomationLane, AutomationPoint } from '@aimuse/core';
import { interpolateAutomation, orderedAutomationPoints } from '../../packages/core/src/automation';
import { boundMidiEventWindow, centerMidiEventWindow, type MidiEventWindow } from './midi-event-view';

export type AutomationWindow = MidiEventWindow;
export const boundAutomationWindow = boundMidiEventWindow;
export const centerAutomationWindow = centerMidiEventWindow;
const MAX = Number.MAX_SAFE_INTEGER;

export function automationExtent(ppq: number, clips: Array<{ startTick: number; durationTicks: number }>, points: AutomationPoint[]): number {
  const bar = ppq * 4;
  const end = points.reduce((end, point) => Math.max(end, Math.min(MAX, point.tick + ppq)), clips.reduce((end, clip) => Math.max(end, Math.min(MAX, clip.startTick + clip.durationTicks)), bar * 4));
  return Math.min(MAX, Math.ceil(end / bar) * bar);
}

export function zoomAutomationWindow(extent: number, view: AutomationWindow, factor: number, ppq: number, selectedTick?: number): AutomationWindow {
  const center = selectedTick !== undefined && selectedTick >= view.startTick && selectedTick <= view.startTick + view.durationTicks ? selectedTick : view.startTick + view.durationTicks / 2;
  return centerAutomationWindow(extent, Math.max(Math.min(Math.max(1, Math.round(ppq / 4)), extent), Math.min(extent, Math.round(view.durationTicks * factor))), center);
}

/** Clip each original segment; never invent automation before its first point. */
export function automationWindowPlot(lane: AutomationLane, view: AutomationWindow): Array<{ tick: number; value: number }> {
  const points = orderedAutomationPoints(lane); const end = view.startTick + view.durationTicks;
  const plot: Array<{ tick: number; value: number }> = [];
  for (let i = 0; i < points.length; i++) {
    const point = points[i]; const next = points[i + 1];
    if (point.tick > end) break;
    const start = Math.max(view.startTick, point.tick); const stop = Math.min(end, next?.tick ?? end);
    if (stop < start) continue;
    const at = (tick: number) => next && next.tick > point.tick ? interpolateAutomation(point, next, tick) : point.value;
    plot.push({ tick: start, value: at(start) });
    if (point.curve === 'bezier' && stop > start) for (let step = 1; step < 24; step++) { const tick = start + (stop - start) * step / 24; plot.push({ tick, value: at(tick) }); }
    if (stop > start) plot.push({ tick: stop, value: at(stop) });
  }
  return plot;
}

export function moveAutomationPoint(point: AutomationPoint, ticks: number, value: number, endTick = MAX, startTick = 0): AutomationPoint {
  if (!Number.isSafeInteger(point.tick) || !Number.isSafeInteger(ticks) || !Number.isSafeInteger(startTick) || !Number.isSafeInteger(endTick) || startTick < 0 || endTick < startTick || point.tick < startTick || point.tick > endTick || !Number.isFinite(value)) throw new Error('Automation movement requires exact ticks within the time range.');
  return { ...point, tick: point.tick + Math.max(startTick - point.tick, Math.min(endTick - point.tick, ticks)), value: Math.max(0, Math.min(1, point.value + value)) };
}
