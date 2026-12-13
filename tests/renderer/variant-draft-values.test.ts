import { describe, expect, it } from 'vitest';
import { decimalWithin, displayedSigned, sectionEnergy, wholeNumber } from '../../src/renderer/variant-draft-values';

// Check each shared spelling rule once. Other ranges need their own
// endpoints and just-outside values, including rounded decimals.
describe('variant draft number parsers', () => {
  it.each([['-120', -120], ['+24', 24], ['0', 0], ['-0', -0], ['-0.1234567890123456', -0.1234567890123456], ['5e-324', Number.MIN_VALUE], ['-1.2000e+1', -12], ['0.' + '0'.repeat(97) + '1', 1e-98]] as const)('decimalWithin(-120, 24) reads %j as %s exactly', (text, value) => { expect(Object.is(decimalWithin(-120, 24)(text), value)).toBe(true); });
  it.each(['', '   ', ' 0 ', '--1', '+', '1dB', 'NaN', 'Infinity', '-Infinity', '1e309', '-1e309', '25', '-121', '0x10', '0b1', '1_0', '1e-999', '-1e-999', '24.000000000000000000001', '-120.000000000000000000001'])('decimalWithin(-120, 24) refuses %j', text => { expect(decimalWithin(-120, 24)(text)).toBeUndefined(); });
  it.each([['-1', -1], ['+1', 1]] as const)('decimalWithin(-1, 1) reads %j as %s exactly', (text, value) => { expect(Object.is(decimalWithin(-1, 1)(text), value)).toBe(true); });
  it.each(['2', '-2', '1.000000000000000000001', '-1.000000000000000000001'])('decimalWithin(-1, 1) refuses %j', text => { expect(decimalWithin(-1, 1)(text)).toBeUndefined(); });
  it.each([['0', 0], ['1', 1], ['9601', 9601], ['9007199254740991', Number.MAX_SAFE_INTEGER], ['9007199254740990', Number.MAX_SAFE_INTEGER - 1], ['1099511627776', 2 ** 40], ['000000000000001', 1], ['0'.repeat(99) + '1', 1]] as const)('wholeNumber(false) reads %j as %s exactly', (text, value) => { expect(Object.is(wholeNumber(false)(text), value)).toBe(true); });
  it.each(['0', '1', '00002048', '9007199254740991', '0'.repeat(90) + '17'])('wholeNumber(false) reads the spelling %j as its number', text => { expect(wholeNumber(false)(text)).toBe(Number(text)); });
  it.each(['', '   ', ' 0 ', '--1', '+', '+1', '-0', '-1', '1ticks', 'NaN', 'Infinity', '-Infinity', '1e3', '1.0', '.5', '0x10', '0b1', '1_0', '9007199254740992', '99999999999999999999999', '１', '1e-999', ' ', ' 2048', '2048 ', '0.5', '9007199254740993'])('wholeNumber(false) refuses %j', text => { expect(wholeNumber(false)(text)).toBeUndefined(); });
  it.each([['1', 1], ['9007199254740991', Number.MAX_SAFE_INTEGER]] as const)('wholeNumber(true) reads %j as %s exactly', (text, value) => { expect(Object.is(wholeNumber(true)(text), value)).toBe(true); });
  it.each(['00002250'])('wholeNumber(true) reads the spelling %j as its number', text => { expect(wholeNumber(true)(text)).toBe(Number(text)); });
  it.each(['0', '-1', ' 2048', '2048 ', '0.5', '9007199254740993'])('wholeNumber(true) refuses %j', text => { expect(wholeNumber(true)(text)).toBeUndefined(); });
  it.each([['-48', -48], ['+48', 48], ['.12500', 0.125], ['-.12500', -0.125]] as const)('decimalWithin(-48, 48) reads %j as %s exactly', (text, value) => { expect(Object.is(decimalWithin(-48, 48)(text), value)).toBe(true); });
  it.each(['-.125', '-1.25e-1', '-0.125000'])('decimalWithin(-48, 48) reads the spelling %j as its number', text => { expect(decimalWithin(-48, 48)(text)).toBe(Number(text)); });
  it.each(['1semitone', '49', '-49', '48.000000000000000000001', '-48.000000000000000000001'])('decimalWithin(-48, 48) refuses %j', text => { expect(decimalWithin(-48, 48)(text)).toBeUndefined(); });
  it.each([['0', 0], ['1', 1], ['.5', 0.5], ['0.75', 0.75], ['7.5e-1', 0.75], ['1e-1', 0.1], ['0.9876543210987654', 0.9876543210987654], ['0.1234567890123456', 0.1234567890123456], ['5e-324', Number.MIN_VALUE]] as const)('sectionEnergy reads %j as %s exactly', (text, value) => { expect(sectionEnergy(text)).toBe(value); });
  it.each(['', ' ', '\t0.5', '0.5 ', '+0.5', '-0', '-0.1', '1.01', 'NaN', 'Infinity', '1e309', '1e-999', '0x0', '0.5tail', '.', '1e', '1e-', '1.000000000000000000000001', '10.000000000000000000001e-1', '0.' + '1'.repeat(101)])('sectionEnergy refuses %j', text => { expect(sectionEnergy(text)).toBeUndefined(); });
  it.each([[0, '0'], [-0, '-0'], [-120, '-120'], [Number.MIN_VALUE, '5e-324']] as const)('shows %s as %j', (value, shown) => { expect(displayedSigned(value)).toBe(shown); });
  it.each([['decimalWithin(-120, 24)', decimalWithin(-120, 24)], ['decimalWithin(-1, 1)', decimalWithin(-1, 1)], ['decimalWithin(-48, 48)', decimalWithin(-48, 48)], ['wholeNumber(false)', wholeNumber(false)], ['wholeNumber(true)', wholeNumber(true)], ['sectionEnergy', sectionEnergy]] as const)('%s reads a 100-character spelling and refuses a 101-character one', (name, parse) => {
    expect(parse('0'.repeat(99) + '1')).toBe(1); expect(parse('0'.repeat(100) + '1')).toBeUndefined();
  });
});
