import { z } from 'zod';

/** Observation read guard only; it does not grant project, file or actor authority. */
export const VariantComparisonCaptureSchema = z.object({
  version: z.literal(1),
  projectId: z.string().min(1).max(240),
  projectRevision: z.number().int().nonnegative(),
  variantId: z.string().min(1).max(240),
  variantRevision: z.number().int().nonnegative(),
  stateSha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

export type VariantComparisonCapture = z.infer<typeof VariantComparisonCaptureSchema>;
