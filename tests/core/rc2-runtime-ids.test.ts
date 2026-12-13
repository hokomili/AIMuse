import { afterEach, expect, it, vi } from 'vitest';
import { createId } from '../../packages/core/src/ids';

afterEach(() => vi.unstubAllGlobals());

it('keeps prefixed UUIDv4 IDs on the supported Node runtime', () => {
  const first = createId('note'), second = createId('note');
  expect(first).toMatch(/^note_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
  expect(second).not.toBe(first);
});

it('uses the active browser-style cryptographic UUID method without changing its value', () => {
  const value = '12345678-1234-4234-9234-123456789abc';
  const randomUUID = vi.fn(function (this: { randomUUID: unknown }) { expect(this.randomUUID).toBe(randomUUID); return value; });
  vi.stubGlobal('crypto', { randomUUID });
  expect(createId('clip')).toBe(`clip_${value}`);
  expect(randomUUID).toHaveBeenCalledExactlyOnceWith();
});

it('refuses unavailable cryptographic UUID support instead of substituting weaker IDs', () => {
  vi.stubGlobal('crypto', undefined);
  expect(() => createId('tx')).toThrow('Cryptographic UUID generation is unavailable in this runtime.');
  vi.stubGlobal('crypto', {});
  expect(() => createId('tx')).toThrow('Cryptographic UUID generation is unavailable in this runtime.');
});
