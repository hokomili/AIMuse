import { expect } from 'vitest';
import { HumanVariantRequestSchema } from '../../src/common/human-variants';

// Inspect the complete key diagnostic. A generic rejection would let one
// forbidden field hide another that had accidentally become accepted.
export function withRejectedKeys(request: object, extras: Record<string, unknown>) {
  const forged = { ...request, ...extras };
  expect(HumanVariantRequestSchema.safeParse(request).success).toBe(true);
  const result = HumanVariantRequestSchema.safeParse(forged);
  expect(result.error?.issues).toEqual([
    expect.objectContaining({ code: 'unrecognized_keys', path: [], keys: Object.keys(extras) }),
  ]);
  return forged;
}
