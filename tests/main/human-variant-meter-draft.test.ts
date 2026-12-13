import { describe, expect, it } from 'vitest';
import * as model from '../../src/renderer/variant-dialog-model';

const parsers = model as typeof model & {
  variantMeterDraftNumerator(text: string): number | undefined;
  variantMeterDraftDenominator(text: string): 1 | 2 | 4 | 8 | 16 | 32 | undefined;
};

describe('explicit bounded human variant meter draft text', () => {
  it.each([['1', 1], ['32', 32], ['7', 7], [' 11 ', 11], ['0009', 9]] as const)('accepts whole numerator text %s exactly as %s', (text, value) => {
    expect(parsers.variantMeterDraftNumerator).toBeTypeOf('function');
    expect(parsers.variantMeterDraftNumerator(text)).toBe(value);
  });
  it.each(['', ' ', '0', '33', '1.5', '1e1', '0x8', '+7', '-7', 'NaN', 'Infinity', '1_0'])('withholds invalid numerator text %s without normalization or clamping', text => {
    expect(parsers.variantMeterDraftNumerator).toBeTypeOf('function');
    expect(parsers.variantMeterDraftNumerator(text)).toBeUndefined();
  });
  it.each([['1', 1], ['2', 2], ['4', 4], ['8', 8], ['16', 16], ['32', 32]] as const)('accepts exact supported denominator select text %s as %s', (text, value) => {
    expect(parsers.variantMeterDraftDenominator).toBeTypeOf('function');
    expect(parsers.variantMeterDraftDenominator(text)).toBe(value);
  });
  it.each(['', '3', '64', '08', '8.0', '8e0', ' 8 '])('withholds unsupported denominator select text %s instead of guessing', text => {
    expect(parsers.variantMeterDraftDenominator).toBeTypeOf('function');
    expect(parsers.variantMeterDraftDenominator(text)).toBeUndefined();
  });
});
