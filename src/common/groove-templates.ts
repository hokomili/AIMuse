import { z } from 'zod';
import { MidiGrooveInputSchema } from '@aimuse/core';

export const MAX_GROOVE_TEMPLATES = 128;
export const MAX_GROOVE_TEMPLATE_NAME = 200;
export const MAX_GROOVE_TEMPLATE_BYTES = 1_048_576;
const revision = z.number().int().nonnegative().safe();
const id = z.string().min(1).max(240);
const name = z.string().min(1).max(MAX_GROOVE_TEMPLATE_NAME).refine(value => value === value.trim(), 'Enter a nonempty template name without outer whitespace.');
export const GrooveTemplateSettingsSchema = z.object({
  gridTicks: MidiGrooveInputSchema.shape.gridTicks,
  grooveOffsetsTicks: MidiGrooveInputSchema.shape.grooveOffsetsTicks,
  strength: MidiGrooveInputSchema.shape.strength,
}).strict().superRefine((value, context) => {
  if (!MidiGrooveInputSchema.safeParse({ ...value, scope: 'all' }).success) context.addIssue({ code: 'custom', message: 'The complete Groove pattern must have a safe canonical cycle.' });
});
export type GrooveTemplateSettings = z.infer<typeof GrooveTemplateSettingsSchema>;
export const GrooveTemplateEntrySchema = z.object({ id, revision, name, settings: GrooveTemplateSettingsSchema }).strict();
export type GrooveTemplateEntry = z.infer<typeof GrooveTemplateEntrySchema>;
export const GrooveTemplateLibrarySchema = z.object({
  format: z.literal('aimuse-groove-templates'), version: z.literal(1), revision,
  entries: z.array(GrooveTemplateEntrySchema).max(MAX_GROOVE_TEMPLATES),
}).strict().superRefine((value, context) => {
  if (new Set(value.entries.map(entry => entry.id)).size !== value.entries.length) context.addIssue({ code: 'custom', message: 'Template identities must be unique.' });
  if (new Set(value.entries.map(entry => entry.name)).size !== value.entries.length) context.addIssue({ code: 'custom', message: 'Template names must be unique.' });
});
export type GrooveTemplateLibraryDocument = z.infer<typeof GrooveTemplateLibrarySchema>;
const expected = { expectedCapture: z.string().regex(/^[a-f0-9]{64}$/) };
const target = { ...expected, id, expectedRevision: revision };
export const GrooveTemplateRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('read') }).strict(),
  z.object({ action: z.literal('save-as'), ...expected, name, settings: GrooveTemplateSettingsSchema }).strict(),
  z.object({ action: z.literal('replace'), ...target, settings: GrooveTemplateSettingsSchema }).strict(),
  z.object({ action: z.literal('rename'), ...target, name }).strict(),
  z.object({ action: z.literal('delete'), ...target }).strict(),
]);
export type GrooveTemplateRequest = z.infer<typeof GrooveTemplateRequestSchema>;
export type GrooveTemplateResponse =
  | { ok: true; library: GrooveTemplateLibraryDocument; capture: string; changed: boolean; entryId?: string; warning?: string }
  | { ok: false; code: 'invalid' | 'conflict' | 'capacity' | 'unavailable'; message: string };

function boundedSettings(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  const offsets = (value as { grooveOffsetsTicks?: unknown }).grooveOffsetsTicks;
  if (Array.isArray(offsets) && offsets.length > 64) throw new Error('A Groove template has at most 64 timing offsets.');
}
export function parseGrooveTemplateRequest(value: unknown): GrooveTemplateRequest {
  if (value && typeof value === 'object') boundedSettings((value as { settings?: unknown }).settings);
  return GrooveTemplateRequestSchema.parse(value);
}
export function validateGrooveTemplateLibrary(value: unknown): GrooveTemplateLibraryDocument {
  const entries = value && typeof value === 'object' ? (value as { entries?: unknown }).entries : undefined;
  if (Array.isArray(entries)) {
    if (entries.length > MAX_GROOVE_TEMPLATES) throw new Error('The Groove template library is full.');
    for (const entry of entries) if (entry && typeof entry === 'object') boundedSettings((entry as { settings?: unknown }).settings);
  }
  return GrooveTemplateLibrarySchema.parse(value);
}
export function emptyGrooveTemplateLibrary(): GrooveTemplateLibraryDocument { return { format: 'aimuse-groove-templates', version: 1, revision: 0, entries: [] }; }
