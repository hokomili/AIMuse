import { z } from 'zod';

/** A helper-reported service callback snapshot; not an OS CPU or hardware-underrun meter. */
export const AudioCallbackTelemetrySchema = z.object({
  version: z.literal(1),
  cpuLoad: z.number().finite().nonnegative(),
  deadlineOverruns: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
}).strict();
export type AudioCallbackTelemetry = z.infer<typeof AudioCallbackTelemetrySchema>;
