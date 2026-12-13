import { z } from 'zod';
import type { MediaAsset } from './model';

const id = z.string().min(1).max(240);
const integer = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const timestamp = z.string().datetime({ offset: true });
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const TrackBounceScopeSchema = z.object({
  startTick: z.literal(0), contentEndTick: integer.positive(), tailTicks: integer,
  endTick: integer.positive(), frames: integer.positive(),
}).strict().superRefine((scope, context) => {
  if (!Number.isSafeInteger(scope.contentEndTick + scope.tailTicks) || scope.contentEndTick + scope.tailTicks !== scope.endTick) context.addIssue({code:'custom',message:'Bounce end must equal content end plus the explicit tail.'});
});

/** Durable observations only; hashes here are descriptive and never authorize a mutation. */
export const TrackBounceSubjectSchema = z.object({
  kind: z.literal('track-bounce'), capturedAt: timestamp,
  owner: z.object({ projectId:id, name:z.string().min(1).max(200), createdAt:timestamp, revision:integer }).strict(),
  actor: z.object({ id, name:z.string().min(1).max(500), kind:z.literal('human') }).strict(),
  source: z.object({ id, name:z.string().min(1).max(500), kind:z.enum(['audio','instrument']), createdAt:timestamp, createdBy:id, revision:integer }).strict(),
  mainSha256: hash, tempoSha256: hash, clipsSha256: hash,
  tap: z.literal('source-stem-after-inserts-and-fader-before-master'),
  settings: z.object({
    sampleRate:z.union([z.literal(44100),z.literal(48000),z.literal(96000)]), channelLayout:z.literal('stereo'), ppq:z.literal(960),
    recordBitDepth:z.union([z.literal(24),z.literal(32)]), countInBars:z.number().int().min(0).max(8),
    metronomeEnabled:z.boolean(), defaultCrossfadeTicks:integer, masterLufsTarget:z.number().finite().min(-36).max(-5),
  }).strict(),
  masterTrackId:id, scope:TrackBounceScopeSchema,
}).strict();
export type TrackBounceSubject = z.infer<typeof TrackBounceSubjectSchema>;

export const TrackBounceOriginSchema = z.object({
  version:z.literal(1), subject:TrackBounceSubjectSchema,
  output:z.object({ sampleRate:integer.positive(), channels:z.literal(2), frames:integer.positive(), encoding:z.literal('float32-wav') }).strict(),
  inputValidation:z.literal('recorded-identities-and-source-bindings'),
}).strict().superRefine((value,context)=>{
  if(value.output.sampleRate!==value.subject.settings.sampleRate || value.output.frames!==value.subject.scope.frames) context.addIssue({code:'custom',message:'Bounce output must match its captured timing and settings.'});
});
export type TrackBounceOrigin = z.infer<typeof TrackBounceOriginSchema>;
export function validTrackBounceOrigin(asset:MediaAsset):boolean {
  if(asset.trackBounceOrigin===undefined)return true;
  const result=TrackBounceOriginSchema.safeParse(asset.trackBounceOrigin);
  return result.success && asset.renderOrigin===undefined && asset.kind==='audio' && asset.source==='render' && asset.mimeType==='audio/wav'
    && asset.createdBy===result.data.subject.actor.id && asset.sampleRate===result.data.output.sampleRate
    && asset.channels===result.data.output.channels && asset.durationSamples===result.data.output.frames;
}
