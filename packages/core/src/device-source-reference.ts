import { z } from 'zod';
import { isDeclaredId, isDeclaredIsoTimestamp } from './declared-values';
import type { Id } from './model';

/** Read precondition only; it grants no source mutation or file authority. */
export interface DeviceSourceReference { deviceId: Id; revision: number; createdAt: string }
export const DeviceSourceReferenceSchema = z.object({
  deviceId: z.string().min(1).max(240).refine(isDeclaredId),
  revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  createdAt: z.string().datetime().refine(isDeclaredIsoTimestamp),
}).strict();
