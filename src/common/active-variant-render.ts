import { z } from 'zod';
import { AIMuseProjectSchema, ActiveVariantRenderSubjectSchema } from '@aimuse/core';
import { HumanVariantProjectFrameSchema } from './human-variants';
import { VariantComparisonCaptureSchema } from './variant-comparison';

export const ActiveVariantRenderRequestSchema = z.object({
  expectedProject: HumanVariantProjectFrameSchema,
  expectedVariant: AIMuseProjectSchema.shape.variants.valueType.extend({ status: z.literal('active') }).strict(),
  expectedComparison: VariantComparisonCaptureSchema,
}).strict();
export type ActiveVariantRenderRequest = z.infer<typeof ActiveVariantRenderRequestSchema>;
export const ActiveVariantRenderResponseSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), kind: z.literal('active-variant-render-job'), jobId: z.string().min(1).max(240) }).strict(),
  z.object({ ok: z.literal(false), code: z.enum(['invalid', 'conflict', 'unavailable']), message: z.string().min(1).max(1000) }).strict(),
]);
export type ActiveVariantRenderResponse = z.infer<typeof ActiveVariantRenderResponseSchema>;

/** Describes effects even after a terminal Cancel; it grants no recovery or retry authority. */
export const ActiveVariantRenderEffectsSchema = z.object({
  action: z.literal('render-active-variant'),
  subject: ActiveVariantRenderSubjectSchema,
  output: z.enum(['not-started', 'may-be-partial', 'rendered-unverified', 'completed-retained']),
  registration: z.enum(['not-started', 'refused', 'failed', 'committed', 'uncertain']),
  assetId: z.string().min(1).max(240).optional(),
  resource: z.string().min(1).max(1000).optional(),
  warnings: z.array(z.string()),
  diagnostics: z.array(z.object({ stage: z.enum(['preparation', 'render', 'output-validation', 'registration', 'settlement']), message: z.string() }).strict()),
  reason: z.string().max(1000).optional(),
}).strict();
export type ActiveVariantRenderEffects = z.infer<typeof ActiveVariantRenderEffectsSchema>;
