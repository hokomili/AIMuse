import { describe, expect, it } from 'vitest';
import { previewMidiEventsDrag } from '../../src/renderer/midi-event-gesture';
import { snapTickDelta } from '../../src/renderer/time-grid';
import { SNAP_OPTIONS } from '../../src/renderer/editor-helpers';

const original = [{ id: 'a', tick: 123, value: 0.25 }, { id: 'b', tick: 777, value: 0.75 }, { id: 'c', tick: 1400, value: 0.5 }];
describe('MIDI event musical-grid movement', () => {
  it.each(['control', 'bend'] as const)('moves an off-grid %s group by a shared triplet step without quantizing its members', kind => {
    const moved = previewMidiEventsDrag(original, kind, 'a', 370 / 1920 * 800, 0, 800, 100, 1920, 0, 320);
    expect(moved.map(event => event.tick)).toEqual([443, 1097, 1720]);
    expect(moved.map(event => event.value)).toEqual(original.map(event => event.value));
    expect(original.map(event => event.tick)).toEqual([123, 777, 1400]);
  });

  it('shortens the snapped delta at the group or page boundary without changing intervals', () => {
    expect(previewMidiEventsDrag(original, 'control', 'a', -800, 0, 800, 100, 1920, 0, 320).map(event => event.tick)).toEqual([0, 654, 1277]);
    const shifted = original.map(event => ({ ...event, tick: event.tick + 1000 }));
    expect(previewMidiEventsDrag(shifted, 'control', 'a', 800, 0, 800, 100, 2000, 1000, 960).map(event => event.tick)).toEqual([2000, 2654, 3277]);
  });

  it('retains the pointer threshold and vertical-only timing while Off gives exact whole ticks', () => {
    expect(previewMidiEventsDrag(original, 'control', 'a', 2, 2, 800, 100, 1920, 0, 320)).toEqual(original);
    const vertical = previewMidiEventsDrag(original, 'control', 'a', 0, -10, 800, 100, 1920, 0, 320);
    expect(vertical.map(event => event.tick)).toEqual([123, 777, 1400]); expect(vertical[0].value).toBeCloseTo(0.35, 15);
    expect(previewMidiEventsDrag(original, 'control', 'a', 12, 0, 800, 100, 1920, 0, 1).map(event => event.tick)).toEqual([152, 806, 1429]);
    const noTimeMove = previewMidiEventsDrag(original, 'control', 'a', 12, 0, 800, 100, 1920, 0, 320); expect(noTimeMove).toEqual(original);
  });

  it('keeps every offered step safe at extreme deltas and a near-maximum page', () => {
    const max = Number.MAX_SAFE_INTEGER; const group = [{ id: 'a', tick: max - 100, value: 0.25 }, { id: 'b', tick: max - 3, value: 0.75 }];
    for (const [snap] of SNAP_OPTIONS) {
      const moved = previewMidiEventsDrag(group, 'control', 'a', 800, 0, 800, 100, max, max - 500, snap);
      expect(moved.map(event => event.tick)).toEqual([max - 97, max]);
      for (const ticks of [-Number.MAX_VALUE, Number.MAX_VALUE, max, -max, 0]) expect(Number.isSafeInteger(snapTickDelta(ticks, snap))).toBe(true);
    }
    expect(snapTickDelta(159, 320)).toBe(0); expect(snapTickDelta(160, 320)).toBe(320); expect(snapTickDelta(-161, 320)).toBe(-320);
  });

  it('rejects invalid grids even for a below-threshold pointer movement', () => {
    for (const snap of [0, -1, 0.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) expect(() => previewMidiEventsDrag(original, 'control', 'a', 0, 0, 800, 100, 1920, 0, snap)).toThrow();
    for (const delta of [Infinity, -Infinity, NaN]) expect(() => snapTickDelta(delta, 320)).toThrow();
  });
});
