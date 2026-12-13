import type { AutomationPoint } from '@aimuse/core';
import { DEVICE_AUTOMATION_RANGES, type AutomatedDeviceParameter } from './device-automation-parameters';

export type AutomationClipboardPoint = Pick<AutomationPoint, 'tick' | 'value' | 'curve' | 'tension'>;
export interface DeviceAutomationClipboardParameter { deviceKind: keyof typeof DEVICE_AUTOMATION_RANGES; parameterId: AutomatedDeviceParameter; min: number; max: number }
export type AutomationClipboard = { format: 'aimuse-automation'; ppq: 960; points: AutomationClipboardPoint[] } & (
  { version: 1; parameter: 'gainDb' | 'pan' } | { version: 2; parameter: DeviceAutomationClipboardParameter }
);
export const AUTOMATION_CLIPBOARD_MAX_TEXT = 262_144;

function record(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function fields(value: Record<string, unknown>, required: string[], optional: string[] = []) {
  return required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}

export function validateDeviceClipboardParameter(value: unknown): DeviceAutomationClipboardParameter {
  if (!record(value) || !fields(value, ['deviceKind', 'parameterId', 'min', 'max']) || typeof value.deviceKind !== 'string' || !Object.hasOwn(DEVICE_AUTOMATION_RANGES, value.deviceKind)) throw new Error('Invalid AIMuse device automation clipboard parameter.');
  const deviceKind = value.deviceKind as DeviceAutomationClipboardParameter['deviceKind'];
  const ranges: Readonly<Record<string, readonly [number, number]>> = DEVICE_AUTOMATION_RANGES[deviceKind];
  if (typeof value.parameterId !== 'string' || !Object.hasOwn(ranges, value.parameterId) || typeof value.min !== 'number' || typeof value.max !== 'number' || !Number.isFinite(value.min) || !Number.isFinite(value.max) || value.min > value.max || value.min < ranges[value.parameterId][0] || value.max > ranges[value.parameterId][1]) throw new Error('Invalid AIMuse device automation clipboard range.');
  return { deviceKind, parameterId: value.parameterId as AutomatedDeviceParameter, min: value.min, max: value.max };
}

/** Only bounded, versioned musical values may cross the clipboard IPC boundary. */
export function validateAutomationClipboard(value: unknown): AutomationClipboard {
  if (!record(value) || !fields(value, ['format', 'version', 'ppq', 'parameter', 'points']) || value.format !== 'aimuse-automation' || ![1, 2].includes(value.version as number) || value.ppq !== 960 || !Array.isArray(value.points) || !value.points.length || value.points.length > 512) throw new Error('Clipboard must contain AIMuse automation (version 1 or 2, up to 512 points).');
  if (value.version === 1 && !['gainDb', 'pan'].includes(value.parameter as string)) throw new Error('Version 1 requires AIMuse volume or pan automation.');
  const deviceParameter = value.version === 2 ? validateDeviceClipboardParameter(value.parameter) : undefined;
  const ticks = new Set<number>();
  const points = value.points.map(raw => {
    if (!record(raw) || !fields(raw, ['tick', 'value', 'curve'], ['tension']) || !Number.isSafeInteger(raw.tick) || (raw.tick as number) < 0 || typeof raw.value !== 'number' || !Number.isFinite(raw.value) || raw.value < 0 || raw.value > 1 || !['hold', 'linear', 'bezier'].includes(raw.curve as string)) throw new Error('Invalid AIMuse automation clipboard point.');
    if (Object.hasOwn(raw, 'tension') && (typeof raw.tension !== 'number' || !Number.isFinite(raw.tension) || raw.tension < -1 || raw.tension > 1)) throw new Error('Invalid AIMuse automation clipboard tension.');
    const tick = raw.tick as number;
    if (ticks.has(tick)) throw new Error('AIMuse automation clipboard points must have distinct ticks.');
    ticks.add(tick);
    return { tick, value: raw.value, curve: raw.curve as AutomationPoint['curve'], ...(Object.hasOwn(raw, 'tension') ? { tension: raw.tension as number } : {}) };
  });
  if (!ticks.has(0)) throw new Error('An AIMuse automation phrase must start at relative tick zero.');
  return deviceParameter ? { format: 'aimuse-automation', version: 2, ppq: 960, parameter: deviceParameter, points } : { format: 'aimuse-automation', version: 1, ppq: 960, parameter: value.parameter as 'gainDb' | 'pan', points };
}

export function parseAutomationClipboard(text: unknown): AutomationClipboard {
  if (typeof text !== 'string' || !text.length) throw new Error('Clipboard does not contain AIMuse automation.');
  if (text.length > AUTOMATION_CLIPBOARD_MAX_TEXT) throw new Error('Clipboard text is too large for an AIMuse automation phrase.');
  let value: unknown; try { value = JSON.parse(text); } catch { throw new Error('Clipboard does not contain AIMuse automation.'); }
  return validateAutomationClipboard(value);
}

export function serializeAutomationClipboard(value: unknown): string { return JSON.stringify(validateAutomationClipboard(value)); }
