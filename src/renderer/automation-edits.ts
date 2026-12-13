import type { AutomationLane, AutomationPoint, ProjectOperation } from '@aimuse/core';

export type AutomationPointValues = Pick<AutomationPoint, 'tick' | 'value' | 'curve' | 'tension'>;

export function automationPointUpsert(lane: AutomationLane, point: AutomationPoint): ProjectOperation {
  if (!Number.isSafeInteger(point.tick) || point.tick < 0 || !Number.isFinite(point.value) || point.value < 0 || point.value > 1) throw new Error('Automation points require an exact nonnegative tick and a value from 0 to 1.');
  if (Object.values(lane.points).some(existing => existing.id !== point.id && existing.tick === point.tick)) throw new Error('A point already exists at this tick. Select it to change its value.');
  return { kind: 'automation.point.upsert', laneId: lane.id, point: { ...point }, expectedRevision: lane.revision };
}

export function automationPointEdit(lane: AutomationLane, pointId: string, changes: Partial<AutomationPointValues>): ProjectOperation {
  const original = lane.points[pointId]; if (!original) throw new Error('The automation point no longer exists.');
  return automationPointUpsert(lane, { ...original, ...changes });
}
