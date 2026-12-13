import { expect } from 'vitest';
import { HumanVariantRequestSchema } from '../../src/common/human-variants';

// Zod returns all unrecognized keys on the strict root object. Check the
// complete issue so one rejected key cannot mask another that slipped through.
export function withRejectedAuthority(packet: object, extras: Record<string, unknown>) {
  const injected = { ...packet, ...extras };
  const parsed = HumanVariantRequestSchema.safeParse(injected);
  if (parsed.success) throw new Error('Unexpected authority accepted');
  expect(parsed.error.issues).toMatchObject([
    { code: 'unrecognized_keys', path: [], keys: Object.keys(extras) },
  ]);
  return injected;
}
