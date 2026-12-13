import { describe, expect, it } from 'vitest';
import { assertVerifiedWavPcmCapacity, MAX_VERIFIED_WAV_FILE_BYTES, MAX_VERIFIED_WAV_PCM_BYTES, renderWavSourceByteLimit } from '../../src/main/wav-source-capacity';

const LIMIT = 268_435_456;
describe('verified WAV capacity arithmetic', () => {
  it('keeps independent inclusive file and Float32 ceilings', () => {
    expect(MAX_VERIFIED_WAV_FILE_BYTES).toBe(LIMIT); expect(MAX_VERIFIED_WAV_PCM_BYTES).toBe(LIMIT);
    for (const length of [0, 1, LIMIT, Number.MAX_SAFE_INTEGER]) expect(renderWavSourceByteLimit(undefined, length)).toBe(LIMIT);
  });
  it('preserves smaller valid byte overrides and caps larger ones', () => {
    for (const value of [1, LIMIT - 1, LIMIT, LIMIT + 1, Number.MAX_SAFE_INTEGER]) expect(renderWavSourceByteLimit(value, 1)).toBe(Math.min(value, LIMIT));
  });
  it('validates an original override before clamping', () => {
    for (const value of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) expect(() => renderWavSourceByteLimit(value, 1)).toThrow(/byte limit.*positive safe integer/i);
  });
  it('retains recorded-length validation when the original override was omitted', () => {
    for (const value of [undefined, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) expect(() => renderWavSourceByteLimit(undefined, value)).toThrow(/recorded byte length.*nonnegative safe integer/i);
    // An explicit valid cap retains the bounded reader's existing size-identity path.
    expect(renderWavSourceByteLimit(16, undefined)).toBe(16);
  });
  it.each([1, 2, 3, 64])('bounds the summed Float32 payload for %i channels without allocating it', channels => {
    const frames = Math.floor(LIMIT / (channels * 4));
    expect(() => assertVerifiedWavPcmCapacity({ channels, frames })).not.toThrow();
    expect(() => assertVerifiedWavPcmCapacity({ channels, frames: frames + 1 }, 'Large take.wav')).toThrow(/Large take\.wav: WAV decoded Float32 audio.*256 MiB/i);
  });
  it('handles empty input and refuses invalid or enormous geometry without multiplication overflow', () => {
    expect(() => assertVerifiedWavPcmCapacity({ channels: 2, frames: 0 })).not.toThrow();
    for (const dimensions of [{ channels: 0, frames: 1 }, { channels: 1.5, frames: 1 }, { channels: Infinity, frames: 1 }, { channels: 1, frames: -1 }, { channels: 1, frames: 1.5 }, { channels: 1, frames: Infinity }, { channels: 1, frames: Number.MAX_SAFE_INTEGER + 1 }]) expect(() => assertVerifiedWavPcmCapacity(dimensions)).toThrow(/invalid PCM dimensions/i);
    expect(() => assertVerifiedWavPcmCapacity({ channels: Number.MAX_SAFE_INTEGER, frames: Number.MAX_SAFE_INTEGER })).toThrow(/decoded Float32 audio.*256 MiB/i);
  });
});
