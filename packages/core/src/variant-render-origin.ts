import { z } from 'zod';
import type { MediaAsset } from './model';

const id = z.string().min(1).max(240);
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const timestamp = z.string().datetime({ offset: true });
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const projectName = z.string().min(1).max(200);
const actor = z.object({ id, name: z.string().min(1).max(500), kind: z.literal('human') }).strict();
const settings = z.object({
  sampleRate: z.union([z.literal(44_100), z.literal(48_000), z.literal(96_000)]),
  channelLayout: z.enum(['mono', 'stereo']), ppq: z.literal(960),
  recordBitDepth: z.union([z.literal(24), z.literal(32)]), countInBars: z.number().int().min(0).max(8),
  metronomeEnabled: z.boolean(), defaultCrossfadeTicks: revision, masterLufsTarget: z.number().finite().min(-36).max(-5),
}).strict();

/** Captured observations only. No field authorizes an edit, replay or file access. */
export const ActiveVariantRenderSubjectSchema = z.object({
  kind: z.literal('active-variant-render'),
  capturedAt: timestamp,
  owner: z.object({ projectId: id, name: projectName, createdAt: timestamp, revision }).strict(),
  actor,
  variant: z.object({ id, name: z.string().min(1).max(500), createdAt: timestamp, revision, status: z.literal('active') }).strict(),
  snapshot: z.object({ assetId: id, sha256: hash, byteLength: revision, source: z.enum(['recorded-variant', 'base-fallback']), baseCheckpointId: id }).strict(),
  proposal: z.object({ projectId: id, name: projectName, createdAt: timestamp, updatedAt: timestamp, revision }).strict(),
  settings,
}).strict();
export type ActiveVariantRenderSubject = z.infer<typeof ActiveVariantRenderSubjectSchema>;

export const ActiveVariantRenderOriginSchema = z.object({
  version: z.literal(1),
  subject: ActiveVariantRenderSubjectSchema,
  scope: z.object({
    kind: z.literal('complete-proposal-mix'), startTick: z.literal(0), requestedEnd: z.literal('renderer-default'),
    renderedEndTick: z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER),
  }).strict(),
  output: z.object({
    sampleRate: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    channels: z.number().int().min(1).max(64), frames: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    encoding: z.literal('float32-wav'),
  }).strict(),
  inputValidation: z.literal('recorded-identities-and-source-bindings'),
}).strict().superRefine((value, context) => {
  if (value.subject.owner.projectId !== value.subject.proposal.projectId || value.subject.owner.createdAt !== value.subject.proposal.createdAt) context.addIssue({ code: 'custom', message: 'The recorded proposal must belong to its captured owner.' });
  if (value.output.sampleRate !== value.subject.settings.sampleRate) context.addIssue({ code: 'custom', message: 'The recorded output rate must match the captured proposal settings.' });
});
export type ActiveVariantRenderOrigin = z.infer<typeof ActiveVariantRenderOriginSchema>;

/** Old assets remain unchanged; saved/embedded copies retain the same descriptive origin. */
export function validActiveVariantRenderOrigin(asset: MediaAsset): boolean {
  if (asset.renderOrigin === undefined) return true;
  const result = ActiveVariantRenderOriginSchema.safeParse(asset.renderOrigin);
  return result.success && asset.kind === 'audition' && asset.mimeType === 'audio/wav' && asset.source === 'render'
    && asset.createdBy === result.data.subject.actor.id
    && asset.sampleRate === result.data.output.sampleRate && asset.channels === result.data.output.channels
    && asset.durationSamples === result.data.output.frames;
}
