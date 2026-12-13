// Text parsers and displays shared by the variant property drafts. Each replaces copies that differed only in
// their names and limits.
import { variantTempoDraftTick } from './variant-dialog-model';

/** Shows a number as stored, keeping the sign of negative zero. */
export function displayedSigned(value: number): string { return Object.is(value, -0) ? '-0' : String(value); }

/** Parses a decimal from min to max, refusing any spelling that only rounds into range. */
export function decimalWithin(min: number, max: number): (text: string) => number | undefined {
  return text => {
    if (text.length > 100 || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return undefined;
    const value = Number(text);
    if (!Number.isFinite(value) || value < min || value > max || (value === 0 && /[1-9]/.test(text.split(/[eE]/)[0]))) return undefined;
    const [mantissa, exponent = '0'] = text.replace(/^[+-]/, '').split(/[eE]/), fraction = mantissa.split('.')[1] ?? '';
    const digits = mantissa.replace('.', '').replace(/^0+/, ''), order = digits.length + Number(exponent) - fraction.length;
    const limit = text.startsWith('-') ? String(-min) : String(max);
    if (digits && order > limit.length) return undefined;
    if (digits && order === limit.length) {
      const prefix = (digits + '0'.repeat(limit.length)).slice(0, limit.length);
      if (prefix > limit || (prefix === limit && /[1-9]/.test(digits.slice(limit.length)))) return undefined;
    }
    return value;
  };
}

/** Parses whole ticks or samples written as plain digits; positive refuses zero. */
export function wholeNumber(positive: boolean): (text: string) => number | undefined {
  return text => {
    if (text.length > 100 || !/^\d+$/.test(text)) return undefined;
    const value = variantTempoDraftTick(text);
    if (!positive) return value;
    return value !== undefined && value > 0 ? value : undefined;
  };
}

/** Section energy: a decimal from 0 to 1 without a sign, refusing any spelling that only rounds into range. */
export function sectionEnergy(text: string): number | undefined {
  if (text.length > 100 || !/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return undefined;
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0 || value > 1 || (value === 0 && /[1-9]/.test(text.split(/[eE]/)[0]))) return undefined;
  const [mantissa, exponent = '0'] = text.split(/[eE]/), fraction = mantissa.split('.')[1] ?? '';
  const digits = mantissa.replace('.', '').replace(/^0+/, ''), order = digits.length + Number(exponent) - fraction.length;
  if (digits && (order > 1 || (order === 1 && (digits[0] !== '1' || /[1-9]/.test(digits.slice(1)))))) return undefined;
  return value;
}

/** Shows an optional recorded number, or Not set. */
export const optional = (value: number | undefined) => value === undefined ? 'Not set' : value;
/** A recorded text that may be absent or empty, as the original rows show it. */
export const optionalText = (value: string | undefined) => value === undefined ? 'Not set' : value === '' ? 'Empty' : value;

/** How marker types read in the variant drafts. */
export const MARKER_KIND_LABELS = { marker: 'Marker', region: 'Region', cue: 'Cue' } as const;
