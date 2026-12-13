import { z } from 'zod';
import { MasterPeakLimiterSettingsSchema, MasterPeakLimiterReportSchema } from './master-peak-limiter';

export const MAX_RETAINED_EXPORT_REPORTS = 128;
export const MAX_RETAINED_EXPORT_REPORT_BYTES = 1_048_576;
export const MAX_RETAINED_EXPORT_LIBRARY_BYTES = 8_388_608;
const safe = z.number().int().nonnegative().safe();
const id = z.string().min(1).max(240);
const text = z.string().max(MAX_RETAINED_EXPORT_REPORT_BYTES);
const timestamp = z.string().datetime({ offset: true });
const measurement = z.object({ method: z.literal('ITU-R BS.1770-5 mono/stereo'), integratedLufs: z.number().finite().nullable(), samplePeak: z.number().finite().nonnegative(), shortBlockPadded: z.boolean() }).strict();
export const LoudnessNormalizationReportSchema = z.object({
  targetLufs: z.number().finite(), input: measurement, normalized: measurement, output: measurement,
  limiter: MasterPeakLimiterReportSchema.optional(),
  appliedGainDb: z.number().finite(), peakLimited: z.boolean(), samplePeakCeiling: z.number().finite().nonnegative(),
  clippedSamples: safe, masterGainDb: z.number().finite(), masterPan: z.number().finite(), masterMuted: z.boolean(),
  masterAutomation: z.array(z.enum(['gainDb', 'pan'])).max(2),
}).strict();
const marker = z.object({
  id, revision: safe, createdAt: timestamp, updatedAt: timestamp, createdBy: id, updatedBy: id,
  tick: safe, endTick: safe.optional(), name: z.string().min(1).max(200), color: z.string().max(40), kind: z.enum(['marker', 'region', 'cue']),
}).strict();
const cueMetadata = z.object({
  projectId: id, revision: safe, startTick: safe, endTick: safe, sampleRate: z.number().int().positive().safe(), durationSamples: safe.max(0xffff_ffff),
  cuePoints: z.array(z.object({ cueId: z.number().int().nonnegative().max(0xffff_ffff), marker, frame: safe, label: text.optional(), labelOmission: text.optional() }).strict()).max(1000),
  cueOmissions: z.array(z.object({ marker, reason: text, frame: safe.optional() }).strict()).max(1000),
  warnings: z.array(text).max(10_000),
}).strict().superRefine((value, context) => {
  if (value.endTick <= value.startTick || value.cuePoints.length + value.cueOmissions.length > 1000) context.addIssue({ code: 'custom', message: 'The complete recorded cue range/count is unsupported.' });
});
export const RetainedExportReportSchema = z.object({
  executionId: id, exportKind: z.enum(['master', 'stems', 'midi', 'dawproject', 'sfx-batch', 'pack']), format: z.enum(['wav', 'flac', 'mp3']).optional(),
  projectId: id, source: z.object({ name: z.string().min(1).max(200), revision: safe }).strict().optional(),
  owner: z.object({ id, name: z.string().min(1).max(200), kind: z.enum(['human', 'agent', 'system']) }).strict(),
  status: z.enum(['completed', 'failed', 'cancelled']), createdAt: timestamp, updatedAt: timestamp, message: text,
  requestedLocation: text, destination: text.optional(), warnings: z.array(text).max(10_000).optional(), fallbackReport: text.optional(),
  loudness: LoudnessNormalizationReportSchema.optional(), cueMetadata: cueMetadata.optional(), masterPeakLimiter: MasterPeakLimiterSettingsSchema.optional(),
  partial: z.object({ output: z.enum(['unchanged', 'may-be-partial', 'retained']), project: z.enum(['unchanged', 'save-may-have-completed']) }).strict().optional(),
  error: z.object({ code: z.string().min(1).max(1000), message: text, retryable: z.boolean() }).strict().optional(),
}).strict().superRefine((value, context) => {
  if (value.masterPeakLimiter !== undefined && (value.exportKind !== 'master' || (value.format ?? 'wav') !== 'wav' || value.owner.kind !== 'human')) context.addIssue({ code: 'custom', message: 'Recorded master limiter settings require a human master WAV attempt.' });
  if (value.loudness?.limiter && (!value.masterPeakLimiter?.enabled || value.masterPeakLimiter.ceilingDbtp !== value.loudness.limiter.settings.ceilingDbtp)) context.addIssue({ code: 'custom', message: 'The limiter result must retain its captured enabled settings.' });
  if (value.loudness?.limiter && JSON.stringify(value.loudness.output) !== JSON.stringify(value.loudness.limiter.outputLoudness)) context.addIssue({ code: 'custom', message: 'The limiter result must describe the same actual encoded output loudness.' });
  if (new TextEncoder().encode(JSON.stringify(value)).length > MAX_RETAINED_EXPORT_REPORT_BYTES) context.addIssue({ code: 'custom', message: 'The complete export report exceeds its storage limit; no diagnostic values were truncated.' });
});
export type RetainedExportReport = z.infer<typeof RetainedExportReportSchema>;
export const RetainedExportReportEntrySchema = z.object({ id, keptAt: timestamp, report: RetainedExportReportSchema }).strict();
export type RetainedExportReportEntry = z.infer<typeof RetainedExportReportEntrySchema>;
export const RetainedExportReportLibrarySchema = z.object({
  format: z.literal('aimuse-export-reports'), version: z.literal(1), revision: safe,
  entries: z.array(RetainedExportReportEntrySchema).max(MAX_RETAINED_EXPORT_REPORTS),
}).strict().superRefine((value, context) => {
  if (new Set(value.entries.map(entry => entry.id)).size !== value.entries.length || new Set(value.entries.map(entry => entry.report.executionId)).size !== value.entries.length) context.addIssue({ code: 'custom', message: 'Retained record and execution identities must be unique.' });
});
export type RetainedExportReportLibraryDocument = z.infer<typeof RetainedExportReportLibrarySchema>;
const expected = { expectedCapture: z.string().regex(/^[a-f0-9]{64}$/) };
export const RetainedExportReportRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('read') }).strict(),
  z.object({ action: z.literal('keep'), ...expected, jobId: id }).strict(),
  z.object({ action: z.literal('delete'), ...expected, id }).strict(),
]);
export type RetainedExportReportRequest = z.infer<typeof RetainedExportReportRequestSchema>;
export type RetainedExportReportResponse =
  | { ok: true; library: RetainedExportReportLibraryDocument; capture: string; changed: boolean; entryId?: string }
  | { ok: false; code: 'invalid' | 'conflict' | 'capacity' | 'not-ready' | 'unavailable' | 'unconfirmed'; message: string };

function boundedArrays(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  const report = value as { warnings?: unknown; cueMetadata?: { cuePoints?: unknown; cueOmissions?: unknown; warnings?: unknown } };
  for (const array of [report.warnings, report.cueMetadata?.warnings]) if (Array.isArray(array) && array.length > 10_000) throw new Error('The complete warning count exceeds the report limit.');
  for (const array of [report.cueMetadata?.cuePoints, report.cueMetadata?.cueOmissions]) if (Array.isArray(array) && array.length > 1000) throw new Error('The complete cue count exceeds the report limit.');
}
export function validateRetainedExportReport(value: unknown): RetainedExportReport { boundedArrays(value); return RetainedExportReportSchema.parse(value); }
export function validateRetainedExportReportLibrary(value: unknown): RetainedExportReportLibraryDocument {
  const entries = value && typeof value === 'object' ? (value as { entries?: unknown }).entries : undefined;
  if (Array.isArray(entries)) {
    if (entries.length > MAX_RETAINED_EXPORT_REPORTS) throw new Error('The retained report library is full.');
    for (const entry of entries) if (entry && typeof entry === 'object') boundedArrays((entry as { report?: unknown }).report);
  }
  return RetainedExportReportLibrarySchema.parse(value);
}
export function parseRetainedExportReportRequest(value: unknown): RetainedExportReportRequest { return RetainedExportReportRequestSchema.parse(value); }
export function emptyRetainedExportReportLibrary(): RetainedExportReportLibraryDocument { return { format: 'aimuse-export-reports', version: 1, revision: 0, entries: [] }; }
