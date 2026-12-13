import { describe, expect, it } from 'vitest';
import { automationGridLines, automationPointerTick } from '../../src/renderer/automation-grid';
import { SNAP_OPTIONS } from '../../src/renderer/editor-helpers';

const max = Number.MAX_SAFE_INTEGER;
describe('automation snapping and visible grid', () => {
  it('snaps against project zero through offset views, triplets and ties', () => {
    const view = { startTick: 77, durationTicks: 1920 };
    expect(automationPointerTick(view, (420 - 77) / 1920, 160)).toBe(480);
    expect(automationPointerTick(view, (399 - 77) / 1920, 160)).toBe(320);
    expect(automationPointerTick(view, (400 - 77) / 1920, 160)).toBe(480);
    expect(automationPointerTick(view, 0, 240)).toBe(240);
    expect(automationPointerTick(view, 1, 240)).toBe(1920);
    expect(automationPointerTick(view, (401 - 77) / 1920, 1)).toBe(401);
  });
  it('uses only visible grid ticks and reports a coarse grid with no visible line', () => {
    expect(() => automationPointerTick({ startTick: 100, durationTicks: 240 }, 0.5, 960)).toThrow(/No snap line/);
    expect(automationPointerTick({ startTick: 100, durationTicks: 860 }, -1, 960)).toBe(960);
    expect(automationPointerTick({ startTick: 0, durationTicks: 240 }, 2, 960)).toBe(0);
  });
  it('keeps every offered snap exact at the maximum safe endpoint', () => {
    const view = { startTick: max - 1920, durationTicks: 1920 };
    for (const [snap] of SNAP_OPTIONS) for (const fraction of [0, 0.1, 0.5, 0.9, 1]) {
      const tick = automationPointerTick(view, fraction, snap);
      expect(Number.isSafeInteger(tick)).toBe(true); expect(tick).toBeGreaterThanOrEqual(view.startTick); expect(tick).toBeLessThanOrEqual(max); expect(tick % snap).toBe(0);
    }
    expect(automationPointerTick(view, 1, 1)).toBe(max);
    expect(automationPointerTick(view, 1, 240)).toBe(max - max % 240);
  });
  it('keeps grids bounded, ordered, aligned and located inside full, offset and enormous views', () => {
    for (const view of [{ startTick: 0, durationTicks: 15360 }, { startTick: 77, durationTicks: 1920 }, { startTick: max - 1920, durationTicks: 1920 }, { startTick: 0, durationTicks: max }]) for (const [snap] of SNAP_OPTIONS) {
      const lines = automationGridLines(view, snap); expect(lines.length).toBeLessThanOrEqual(65);
      if (snap === 1) { expect(lines).toEqual([]); continue; }
      for (const [index, line] of lines.entries()) {
        expect(Number.isSafeInteger(line.tick)).toBe(true); expect(line.tick % snap).toBe(0); expect(line.x).toBeGreaterThanOrEqual(0); expect(line.x).toBeLessThanOrEqual(1000);
        expect(line.x).toBe((line.tick - view.startTick) / view.durationTicks * 1000); if (index) expect(line.tick).toBeGreaterThan(lines[index - 1].tick);
      }
    }
    expect(automationGridLines({ startTick: 77, durationTicks: 960 }, 320).map(line => line.tick)).toEqual([320, 640, 960]);
    expect(automationGridLines({ startTick: 100, durationTicks: 240 }, 960)).toEqual([]);
  });
  it('rejects invalid numeric geometry before computing points or grid lines', () => {
    const valid = { startTick: 0, durationTicks: 960 };
    for (const snap of [0, -1, 0.5, Infinity, NaN, max + 1]) { expect(() => automationGridLines(valid, snap)).toThrow(); expect(() => automationPointerTick(valid, 0.5, snap)).toThrow(); }
    for (const view of [{ startTick: -1, durationTicks: 960 }, { startTick: 0.5, durationTicks: 960 }, { startTick: 0, durationTicks: 0 }, { startTick: max, durationTicks: 1 }]) { expect(() => automationGridLines(view, 240)).toThrow(); expect(() => automationPointerTick(view, 0.5, 240)).toThrow(); }
    expect(() => automationPointerTick(valid, NaN, 240)).toThrow(/finite/);
  });
});
