import type { AutomationLane, AutomationPoint, ProjectOperation } from '@aimuse/core';
import type { AutomationPointValues } from './automation-edits';

export function selectedAutomationPoints(lane: AutomationLane, ids: string[]): AutomationPoint[] {
  if (ids.length > 512) throw new Error('Select at most 512 automation points for one edit.');
  if (!ids.length || new Set(ids).size !== ids.length || ids.some(id => !lane.points[id])) throw new Error('Select existing automation points before editing.');
  const selected = new Set(ids);
  const points = lane.pointOrder.filter(id => selected.has(id)).map(id => lane.points[id]);
  if (points.length !== ids.length) throw new Error('The automation selection has an invalid point order.');
  return points;
}

/** A common bounded delta preserves the shape even when only the anchor is visible. */
export function moveAutomationPoints(points: AutomationPoint[], ticks: number, value: number, anchor?: { id: string; startTick: number; endTick: number }): AutomationPoint[] {
  if (!points.length || !Number.isSafeInteger(ticks) || !Number.isFinite(value)) throw new Error('Automation movement requires exact ticks and a finite value.');
  let minTick = -Number.MAX_SAFE_INTEGER; let maxTick = Number.MAX_SAFE_INTEGER; let minValue = -1; let maxValue = 1;
  for (const point of points) {
    if (!Number.isSafeInteger(point.tick) || point.tick < 0 || !Number.isFinite(point.value) || point.value < 0 || point.value > 1) throw new Error('Invalid automation point in selection.');
    minTick = Math.max(minTick, -point.tick); maxTick = Math.min(maxTick, Number.MAX_SAFE_INTEGER - point.tick);
    minValue = Math.max(minValue, -point.value); maxValue = Math.min(maxValue, 1 - point.value);
  }
  if (anchor) {
    const point = points.find(point => point.id === anchor.id);
    if (!point || !Number.isSafeInteger(anchor.startTick) || !Number.isSafeInteger(anchor.endTick) || anchor.startTick < 0 || anchor.endTick < anchor.startTick || point.tick < anchor.startTick || point.tick > anchor.endTick) throw new Error('The focused automation point is outside the time range.');
    minTick = Math.max(minTick, anchor.startTick - point.tick); maxTick = Math.min(maxTick, anchor.endTick - point.tick);
  }
  const dt = Math.max(minTick, Math.min(maxTick, ticks)); const dv = Math.max(minValue, Math.min(maxValue, value));
  return points.map(point => ({ ...point, tick: point.tick + dt, value: Math.max(0, Math.min(1, point.value + dv)) }));
}

export function automationPointsUpsert(lane: AutomationLane, updated: AutomationPoint[]): ProjectOperation[] {
  selectedAutomationPoints(lane, updated.map(point => point.id));
  const selected = new Set(updated.map(point => point.id));
  const occupied = new Set(Object.values(lane.points).filter(point => !selected.has(point.id)).map(point => point.tick));
  for (const point of updated) {
    if (!Number.isSafeInteger(point.tick) || point.tick < 0 || !Number.isFinite(point.value) || point.value < 0 || point.value > 1) throw new Error('Automation points require an exact nonnegative tick and a value from 0 to 1.');
    if (occupied.has(point.tick)) throw new Error('A point already exists at this tick. Select it to change its value.');
    occupied.add(point.tick);
  }
  const changed = updated.filter(point => { const original = lane.points[point.id]; return point.tick !== original.tick || point.value !== original.value || point.curve !== original.curve || point.tension !== original.tension; });
  const forward = changed.some(point => point.tick > lane.points[point.id].tick);
  changed.sort((a, b) => forward ? b.tick - a.tick : a.tick - b.tick);
  return changed.map((point, index) => ({ kind: 'automation.point.upsert', laneId: lane.id, point: { ...point }, expectedRevision: lane.revision + index }));
}

export function automationPointsEdit(lane: AutomationLane, ids: string[], focusedId: string, changes: Partial<AutomationPointValues>): ProjectOperation[] {
  const points = selectedAutomationPoints(lane, ids); const focused = points.find(point => point.id === focusedId);
  if (!focused) throw new Error('The focused automation point is no longer selected.');
  const moved = moveAutomationPoints(points, changes.tick === undefined ? 0 : changes.tick - focused.tick, changes.value === undefined ? 0 : changes.value - focused.value);
  return automationPointsUpsert(lane, moved.map(point => ({ ...point, ...(changes.curve === undefined ? {} : { curve: changes.curve }), ...(changes.tension === undefined ? {} : { tension: changes.tension }) })));
}

export function automationPointsDelete(lane: AutomationLane, ids: string[]): ProjectOperation[] {
  return selectedAutomationPoints(lane, ids).map((point, index) => ({ kind: 'automation.point.delete', laneId: lane.id, pointId: point.id, expectedRevision: lane.revision + index }));
}
