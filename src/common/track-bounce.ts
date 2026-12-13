import { z } from 'zod';
import { AIMuseProjectSchema, TrackBounceSubjectSchema } from '@aimuse/core';
import { HumanVariantProjectFrameSchema } from './human-variants';

const observation = {
  expectedProject:HumanVariantProjectFrameSchema,
  expectedMainSha256:z.string().regex(/^[a-f0-9]{64}$/),
  expectedTrack:AIMuseProjectSchema.shape.tracks.valueType,
  tailTicks:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
};
export const TrackBounceCaptureSchema=z.object({version:z.literal(1),stateSha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export type TrackBounceCapture=z.infer<typeof TrackBounceCaptureSchema>;
export const TrackBounceRequestSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('review'),...observation}).strict(),
  z.object({action:z.literal('bounce'),...observation,expectedCapture:TrackBounceCaptureSchema}).strict(),
]);
export type TrackBounceRequest=z.infer<typeof TrackBounceRequestSchema>;
export const TrackBounceResponseSchema=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('ready'),capture:TrackBounceCaptureSchema,subject:TrackBounceSubjectSchema}).strict(),
  z.object({kind:z.literal('job'),jobId:z.string().min(1).max(240)}).strict(),
  z.object({kind:z.literal('refused'),code:z.enum(['invalid','conflict','unavailable']),message:z.string().min(1).max(1000)}).strict(),
]);
export type TrackBounceResponse=z.infer<typeof TrackBounceResponseSchema>;

/** Late effects remain visible even when cancellation has already made a job terminal. */
export const TrackBounceEffectsSchema=z.object({
  action:z.literal('track-bounce'),subject:TrackBounceSubjectSchema,
  output:z.enum(['not-started','may-be-partial','rendered-unverified','completed-retained']),
  installation:z.enum(['not-started','refused','failed','committed','uncertain']),
  assetId:z.string().min(1).max(240).optional(),trackId:z.string().min(1).max(240).optional(),clipId:z.string().min(1).max(240).optional(),
  resource:z.string().min(1).max(1000).optional(),
  warnings:z.array(z.string()),
  diagnostics:z.array(z.object({stage:z.enum(['preparation','render','output-validation','installation','settlement']),message:z.string()}).strict()),
  reason:z.string().max(1000).optional(),
}).strict();
export type TrackBounceEffects=z.infer<typeof TrackBounceEffectsSchema>;
