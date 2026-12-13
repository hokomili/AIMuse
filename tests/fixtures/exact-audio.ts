import { expect } from 'vitest';

// Compare every byte, including float sign bits, without building an
// assertion object per sample or printing multi-megabyte buffers.
export function expectSameBytes(actual: Uint8Array | Float32Array, expected: Uint8Array | Float32Array) {
  expect(actual.constructor).toBe(expected.constructor);
  expect(actual.byteLength).toBe(expected.byteLength);
  const left = Buffer.from(actual.buffer, actual.byteOffset, actual.byteLength);
  const right = Buffer.from(expected.buffer, expected.byteOffset, expected.byteLength);
  if (left.equals(right)) return;
  const offset = left.findIndex((value, i) => value !== right[i]);
  throw new Error('Audio mismatch at byte ' + offset + ' (expected ' + right[offset] + ', got ' + left[offset] + ')');
}

export function expectSamePcm(actual: Float32Array[], expected: Float32Array[]) {
  expect(Array.isArray(actual) && Array.isArray(expected)).toBe(true);
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) expectSameBytes(actual[i], expected[i]);
}
