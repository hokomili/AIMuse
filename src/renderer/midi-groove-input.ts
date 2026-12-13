import { MidiGrooveInputSchema, type AIMuseProject, type MidiClip, type MidiGrooveInput } from '@aimuse/core';
import type { GrooveTemplateSettings } from '../common/groove-templates';

export type Capture = { projectId: string; projectCreatedAt: string; clip: MidiClip; scope: MidiGrooveInput['scope']; noteIds: string[] };
export const emptyFields = { grid: '', offsets: '', strength: '' };
function sameRecordedValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const left = Object.keys(a), right = Object.keys(b);
  return left.length === right.length && left.every(key => Object.hasOwn(b, key) && sameRecordedValue((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}
export function authoredSettings(fields: typeof emptyFields): GrooveTemplateSettings {
  const integer = (value: string) => /^[+-]?\d+$/.test(value.trim()) && Number.isSafeInteger(Number(value));
  if (!integer(fields.grid) || Number(fields.grid) < 1) throw new Error('Enter a positive safe integer for Grid ticks.');
  const offsets = fields.offsets.split(',').map(value => value.trim());
  if (offsets.length < 2 || offsets.length > 64 || offsets.some(value => !integer(value))) throw new Error('Enter 2–64 signed safe integer offsets, separated by commas.');
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(fields.strength.trim()) || !Number.isFinite(Number(fields.strength)) || Number(fields.strength) < 0 || Number(fields.strength) > 1) throw new Error('Enter Strength from 0 to 1.');
  const input = { scope: 'all' as const, gridTicks: Number(fields.grid), grooveOffsetsTicks: offsets.map(Number), strength: Number(fields.strength) };
  const parsed = MidiGrooveInputSchema.safeParse(input);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'The Groove settings are unavailable.');
  return { gridTicks: parsed.data.gridTicks, grooveOffsetsTicks: parsed.data.grooveOffsetsTicks, strength: parsed.data.strength };
}
export function authoredInput(capture: Capture, fields: typeof emptyFields): MidiGrooveInput {
  const parsed = MidiGrooveInputSchema.safeParse({ scope: capture.scope, ...(capture.scope === 'selected' ? { noteIds: capture.noteIds } : {}), ...authoredSettings(fields) });
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'The Groove settings are unavailable.');
  return parsed.data;
}

export function staleGrooveCapture(capture: Capture | undefined, project: AIMuseProject, clip: MidiClip, selectedNoteIds: string[]) {
  return Boolean(capture && (capture.projectId !== project.id || capture.projectCreatedAt !== project.createdAt
    || !sameRecordedValue(capture.clip, clip)
    || (capture.scope === 'selected' && !sameRecordedValue(capture.noteIds, selectedNoteIds))));
}
