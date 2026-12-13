import type { AIMuseProject, AutomationLane, AutomationPoint, ProjectOperation } from '@aimuse/core';
import { entity } from './editor-helpers';
import { validateAutomationClipboard, validateDeviceClipboardParameter, type AutomationClipboard } from '../common/automation-clipboard';
import { DEVICE_AUTOMATION_CONTROLS } from '../common/device-automation-parameters';
import { automationParameter } from './automation-parameter';
import { selectedAutomationPoints } from './automation-groups';
import type { AutomationPointValues } from './automation-edits';

export interface AutomationPhrase { points: AutomationPointValues[]; startTick: number; endTick: number }
export class AutomationDuplicationConflict extends Error {}

function bounds(points: AutomationPointValues[]) {
  if (!points.length || points.length > 512) throw new Error('Select from 1 to 512 automation points.');
  let startTick = Number.MAX_SAFE_INTEGER; let endTick = 0; const ticks = new Set<number>();
  for (const point of points) {
    if (!Number.isSafeInteger(point.tick) || point.tick < 0 || !Number.isFinite(point.value) || point.value < 0 || point.value > 1 || !['hold', 'linear', 'bezier'].includes(point.curve) || point.tension !== undefined && (!Number.isFinite(point.tension) || point.tension < -1 || point.tension > 1)) throw new Error('The selected automation points contain invalid timing, values or curves.');
    if (ticks.has(point.tick)) throw new Error('Selected points share a tick. Separate them before editing.');
    ticks.add(point.tick); startTick = Math.min(startTick, point.tick); endTick = Math.max(endTick, point.tick);
  }
  return { startTick, endTick };
}

/** Detached musical values only; a copy never inherits source identity/attribution. */
export function captureAutomationPhrase(lane: AutomationLane, ids: string[]): AutomationPhrase {
  const points = selectedAutomationPoints(lane, ids).map(({ tick, value, curve, tension }) => ({ tick, value, curve, ...(tension === undefined ? {} : { tension }) }));
  return { points, ...bounds(points) };
}

export function automationClipboardTarget(project: AIMuseProject | undefined, lane: AutomationLane): AutomationClipboard['parameter'] {
  if (lane.target.kind === 'track') return lane.target.parameter;
  const parameter = project && automationParameter(project, lane.trackId, lane.target);
  if (!parameter) throw new Error('This device parameter is unavailable for automation clipboard transfer.');
  return validateDeviceClipboardParameter({ deviceKind: project!.devices[lane.target.deviceId].builtinKind, parameterId: lane.target.parameterId, min: parameter.min, max: parameter.max });
}

export function automationClipboardFromSelection(lane: AutomationLane, ids: string[], project?: AIMuseProject): AutomationClipboard {
  const parameter = automationClipboardTarget(project, lane);
  const phrase = captureAutomationPhrase(lane, ids);
  return validateAutomationClipboard({ format: 'aimuse-automation', version: typeof parameter === 'string' ? 1 : 2, ppq: 960, parameter, points: phrase.points.map(point => ({ ...point, tick: point.tick - phrase.startTick })) });
}

export function automationPhraseFromClipboard(value: unknown, parameter: AutomationClipboard['parameter']): AutomationPhrase {
  const phrase = validateAutomationClipboard(value);
  let points = phrase.points;
  if (phrase.version === 1) {
    if (phrase.parameter !== parameter) throw new Error(`Copied ${phrase.parameter === 'gainDb' ? 'volume' : 'pan'} automation can only be pasted into a ${phrase.parameter === 'gainDb' ? 'volume' : 'pan'} lane.`);
  } else {
    if (typeof parameter === 'string') throw new Error('Copied device automation requires a matching device parameter.');
    const source = phrase.parameter; const target = validateDeviceClipboardParameter(parameter);
    if (source.parameterId !== target.parameterId || DEVICE_AUTOMATION_CONTROLS[source.parameterId].unit !== DEVICE_AUTOMATION_CONTROLS[target.parameterId].unit) throw new Error('Copied device automation requires the same parameter and units.');
    if (source.min !== target.min || source.max !== target.max) points = points.map(point => {
      const native = point.value === 1 ? source.max : source.min + point.value * (source.max - source.min);
      if (native < target.min || native > target.max) throw new Error(`Copied values exceed the destination range (${target.min}–${target.max} ${DEVICE_AUTOMATION_CONTROLS[target.parameterId].unit}). No points were pasted.`);
      return { ...point, value: target.min === target.max ? 0 : (native - target.min) / (target.max - target.min) };
    });
  }
  return { points, startTick: 0, endTick: Math.max(...points.map(point => point.tick)) };
}

export function duplicateAutomationPhrase(lane: AutomationLane, phrase: AutomationPhrase, destination: string) {
  const span = bounds(phrase.points);
  if (span.startTick !== phrase.startTick || span.endTick !== phrase.endTick) throw new Error('The captured automation phrase has inconsistent timing.');
  const tick = Number(destination); const maximum = Number.MAX_SAFE_INTEGER - (span.endTick - span.startTick);
  if (!destination.trim() || !Number.isSafeInteger(tick) || tick < 0 || tick > maximum) throw new Error(`Start tick must be a whole number from 0 to ${maximum}.`);
  const occupied = new Set(Object.values(lane.points).map(point => point.tick));
  const positioned = phrase.points.map(point => {
    const next = tick + (point.tick - span.startTick);
    if (occupied.has(next)) throw new AutomationDuplicationConflict(`A point already exists at destination tick ${next}. Choose another start tick.`);
    occupied.add(next); return { ...point, tick: next };
  });
  const ids = new Set(Object.keys(lane.points));
  const points: AutomationPoint[] = positioned.map(point => {
    const created = { ...entity('automation-point'), ...point };
    if (ids.has(created.id)) throw new AutomationDuplicationConflict('Could not create a unique automation point. Try again.');
    ids.add(created.id); return created;
  });
  const operations: Array<Extract<ProjectOperation, { kind: 'automation.point.upsert' }>> = points.map((point, index) => ({ kind: 'automation.point.upsert', laneId: lane.id, point, expectedRevision: lane.revision + index }));
  return { points, operations };
}
