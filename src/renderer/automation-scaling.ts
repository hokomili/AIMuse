import type { AutomationLane, AutomationPoint } from '@aimuse/core';
import { automationNormalizedValue, type AutomationValueRange } from './automation-parameter';
import { captureAutomationPhrase } from './automation-duplication';
import { automationPointsUpsert } from './automation-groups';

export interface AutomationScaleDraft { startTick: string; timeScale: string; valueScale: string; valueCenter: string }
export interface AutomationScaleSource { lane: AutomationLane; ids: string[]; startTick: number; endTick: number; range: AutomationValueRange }

export function captureAutomationScale(lane: AutomationLane, ids: string[], range?: AutomationValueRange): AutomationScaleSource {
  const bounds = range ?? (lane.target.kind === 'track' ? lane.target.parameter === 'gainDb' ? { min: -60, max: 12, unit: 'dB' } : { min: -1, max: 1, unit: 'pan' } : undefined);
  if (!bounds || !Number.isFinite(bounds.min) || !Number.isFinite(bounds.max) || bounds.min > bounds.max) throw new Error('Select an available automation parameter to scale.');
  const phrase = captureAutomationPhrase(lane, ids);
  return { lane: structuredClone(lane), ids: [...ids], startTick: phrase.startTick, endTick: phrase.endTick, range: { min: bounds.min, max: bounds.max, unit: bounds.unit } };
}

function number(text: string, label: string): number {
  const value = Number(text);
  if (!text.trim() || !Number.isFinite(value)) throw new Error(`${label} must be a finite number.`);
  return value;
}

/** Transform existing identities; callers must explicitly recapture after a revision conflict. */
export function scaleAutomationPoints(source: AutomationScaleSource, draft: AutomationScaleDraft) {
  const { lane, ids, startTick } = source;
  const checked = captureAutomationPhrase(lane, ids);
  if (checked.startTick !== startTick || checked.endTick !== source.endTick || !source.range || !Number.isFinite(source.range.min) || !Number.isFinite(source.range.max) || source.range.min > source.range.max) throw new Error('The captured automation selection is inconsistent.');
  const start = number(draft.startTick, 'Start tick');
  if (!Number.isSafeInteger(start) || start < 0) throw new Error('Start tick must be an exact nonnegative whole number.');
  const time = number(draft.timeScale, 'Time multiplier');
  if (time <= 0) throw new Error('Time multiplier must be greater than zero.');
  const scale = number(draft.valueScale, 'Value multiplier'); const center = number(draft.valueCenter, 'Value center');
  const { min, max, unit } = source.range;
  if (center < min || center > max) throw new Error(`Value center must be from ${min} to ${max} ${unit}.`);
  const origin = automationNormalizedValue(source.range, center);
  const points: AutomationPoint[] = ids.map(id => {
    const point = lane.points[id]; const distance = (point.tick - startTick) * time;
    if (!Number.isFinite(distance) || distance > Number.MAX_SAFE_INTEGER) throw new Error('Scaled timing exceeds the supported tick range.');
    const offset = Math.round(distance);
    if (offset > Number.MAX_SAFE_INTEGER - start) throw new Error('Scaled timing exceeds the supported tick range.');
    const value = scale === 1 || min === max ? point.value : origin + (point.value - origin) * scale;
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error(`Scaled values must stay from ${min} to ${max} ${unit}. Reduce the multiplier or change the center.`);
    return { ...point, tick: start + offset, value };
  });
  // Identity scaling must not add history or encounter unrelated stored overlaps.
  if (points.every(point => point.tick === lane.points[point.id].tick && point.value === lane.points[point.id].value)) return { points, operations: [] };
  if (new Set(points.map(point => point.tick)).size !== points.length) throw new Error('Time scaling puts selected points on the same tick. Increase the time multiplier.');
  return { points, operations: automationPointsUpsert(lane, points) };
}
