import { describe, it, expect } from 'vitest';
import { noteValue, controlValue, pitchBendValue, automationPointValue, initialFields } from '../../src/renderer/variant-event-input';

describe('MidiNote draft input', () => {
  const valid = { startTick: '0', durationTicks: '240', pitch: '60', velocity: '0.8', releaseVelocity: '0.5', channel: '0', probability: '1' };
  const invalid = {
    startTick: ['-1', '1.5', '1e3', '9007199254740992', '', ' 1 ', '9007199254740991'],
    durationTicks: ['-1', '0', '1.5', '1e3', '9007199254740992', '', 'Infinity'],
    pitch: ['-1', '128', '1.5', '', 'Infinity'],
    channel: ['-1', '16', '1.5', ''],
    velocity: ['-0.1', '1.1', '', 'Infinity', '1e-1'],
    releaseVelocity: ['-0.1', '1.1', '', 'NaN'],
    probability: ['-0.1', '1.1', '', 'NaN'],
  };
  it('accepts a complete draft', () => expect(noteValue(valid)).toBeDefined());
  for (const [field, values] of Object.entries(invalid)) {
    it.each(values)('rejects ' + field + ' = %j', value => {
      expect(noteValue({ ...valid, [field]: value })).toBeUndefined();
    });
  }
});

describe('MidiControl draft input', () => {
  const valid = { tick: '0', controller: '7', value: '0.8', channel: '0' };
  const invalid = {
    tick: ['-1', '1.5', '9007199254740992'],
    controller: ['128', '1.5', ''],
    value: ['1.00001', '1e-3', '', '1e-1', '-.1', ' .25 '],
    channel: ['16', '0.5'],
  };
  it('accepts a complete draft', () => expect(controlValue(valid)).toBeDefined());
  for (const [field, values] of Object.entries(invalid)) {
    it.each(values)('rejects ' + field + ' = %j', value => {
      expect(controlValue({ ...valid, [field]: value })).toBeUndefined();
    });
  }
});

describe('MidiPitchBend draft input', () => {
  const valid = { tick: '0', value: '0', channel: '0' };
  const invalid = {
    tick: ['-1', '1.5', '9007199254740992'],
    value: ['1.00001', '-1.00001', '-', '--.5', ' -.5', '1e-3', '', '1e-1', '1.01', '-1.01', ' .25 ', 'Infinity'],
    channel: ['16', '0.5', ''],
  };
  it('accepts a complete draft', () => expect(pitchBendValue(valid)).toBeDefined());
  for (const [field, values] of Object.entries(invalid)) {
    it.each(values)('rejects ' + field + ' = %j', value => {
      expect(pitchBendValue({ ...valid, [field]: value })).toBeUndefined();
    });
  }
});

describe('AutomationPoint draft input', () => {
  const valid = { tick: '1920', value: '0.5', curve: 'linear', tension: '' };
  const invalid = {
    tick: ['1.5', '-1', '9007199254740992'],
    value: ['1e-1', '9'.repeat(310), '', 'Infinity'],
    tension: ['1.01', '-1.01', ' .25 ', '1e-1'],
  };
  it('accepts a complete draft', () => expect(automationPointValue(valid)).toBeDefined());
  for (const [field, values] of Object.entries(invalid)) {
    it.each(values)('rejects ' + field + ' = %j', value => {
      expect(automationPointValue({ ...valid, [field]: value })).toBeUndefined();
    });
  }
});

it('retains the stored zone level when only the time changes', () => {
  const original = { tick: 0, value: 0.123456789, curve: 'linear' as const, tension: -0.25 };
  const fields = { ...initialFields(original, true), tick: '1920' };
  expect(automationPointValue(fields, original, true)).toEqual({ ...original, tick: 1920 });
  expect(automationPointValue({ ...fields, value: '999' }, undefined, true)).toBeUndefined();
});
