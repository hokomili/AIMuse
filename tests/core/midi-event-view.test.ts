import { describe, expect, it } from 'vitest';
import { boundMidiEventWindow, centerMidiEventWindow, midiEventExtent, midiEventWindowPlot, zoomMidiEventWindow } from '../../src/renderer/midi-event-view';
import { previewMidiEventDrag } from '../../src/renderer/midi-event-gesture';

describe('MIDI event time navigation', () => {
  it('fits stored out-of-clip events and retains exact safe endpoints', () => {
    expect(midiEventExtent(15360, [{ tick: 20000, value: 0.5 }])).toBe(20001);
    const max = Number.MAX_SAFE_INTEGER;
    expect(midiEventExtent(1, [{ tick: max, value: 0.5 }])).toBe(max);
    expect(boundMidiEventWindow(max, { startTick: max, durationTicks: 960 })).toEqual({ startTick: max - 960, durationTicks: 960 });
    expect(centerMidiEventWindow(max, 960, max)).toEqual({ startTick: max - 960, durationTicks: 960 });
  });

  it('bounds local pages when extent changes and fits tiny clips', () => {
    expect(boundMidiEventWindow(15360)).toEqual({ startTick: 0, durationTicks: 15360 });
    expect(boundMidiEventWindow(1920, { startTick: 10000, durationTicks: 960 })).toEqual({ startTick: 960, durationTicks: 960 });
    expect(boundMidiEventWindow(1920, { startTick: -10, durationTicks: 4000 })).toEqual({ startTick: 0, durationTicks: 1920 });
    expect(zoomMidiEventWindow(1, { startTick: 0, durationTicks: 1 }, 0.5)).toEqual({ startTick: 0, durationTicks: 1 });
  });

  it('zooms around visible selection or page center without changing source events', () => {
    expect(zoomMidiEventWindow(15360, { startTick: 3840, durationTicks: 3840 }, 0.5, 6000)).toEqual({ startTick: 5040, durationTicks: 1920 });
    expect(zoomMidiEventWindow(15360, { startTick: 3840, durationTicks: 3840 }, 0.5, 120)).toEqual({ startTick: 4800, durationTicks: 1920 });
    expect(zoomMidiEventWindow(15360, { startTick: 5040, durationTicks: 240 }, 0.5)).toEqual({ startTick: 5040, durationTicks: 240 });
    expect(centerMidiEventWindow(15360, 960, 120)).toEqual({ startTick: 0, durationTicks: 960 });
  });

  it('carries the last prior value into a page and changes only at stored ticks', () => {
    const events = [{ id: 'later', tick: 6000, value: 0.5 }, { id: 'early', tick: 120, value: 0.25 }, { id: 'future', tick: 12000, value: 0.75 }]; const original = structuredClone(events);
    const result = midiEventWindowPlot(events, { startTick: 3840, durationTicks: 3840 });
    expect(result.heldAtStart).toBe(0.25); expect(result.visible.map(event => event.id)).toEqual(['later']);
    expect(result.plot).toEqual([{ x: 0, value: 0.25 }, { x: 562.5, value: 0.25 }, { x: 562.5, value: 0.5 }, { x: 1000, value: 0.5 }]); expect(events).toEqual(original);
    expect(midiEventWindowPlot(events, { startTick: 7680, durationTicks: 3840 }).plot).toEqual([{ x: 0, value: 0.5 }, { x: 1000, value: 0.5 }]);
  });

  it('never extrapolates future events backward or invents an instrument default', () => {
    const events = [{ tick: 6000, value: 0.5 }];
    expect(midiEventWindowPlot(events, { startTick: 0, durationTicks: 3840 })).toEqual({ heldAtStart: undefined, visible: [], plot: [] });
    expect(midiEventWindowPlot(events, { startTick: 3840, durationTicks: 3840 }).plot).toEqual([{ x: 562.5, value: 0.5 }, { x: 1000, value: 0.5 }]);
    expect(midiEventWindowPlot([], { startTick: 0, durationTicks: 960 }).plot).toEqual([]);
  });

  it('preserves insertion-order ties before and exactly on page boundaries', () => {
    const events = [{ id: 'a', tick: 120, value: 0.2 }, { id: 'b', tick: 120, value: 0.8 }, { id: 'c', tick: 960, value: 0.1 }, { id: 'd', tick: 960, value: 0.7 }, { id: 'e', tick: 1920, value: 0.6 }];
    const result = midiEventWindowPlot(events, { startTick: 960, durationTicks: 960 });
    expect(result.heldAtStart).toBe(0.8); expect(result.visible.map(event => event.id)).toEqual(['c', 'd', 'e']);
    expect(result.plot).toEqual([{ x: 0, value: 0.8 }, { x: 0, value: 0.8 }, { x: 0, value: 0.1 }, { x: 0, value: 0.1 }, { x: 0, value: 0.7 }, { x: 1000, value: 0.7 }, { x: 1000, value: 0.6 }, { x: 1000, value: 0.6 }]);
  });

  it('maps pointer deltas to a shifted visible span and clamps both edges', () => {
    const original = { tick: 1100, value: 0.5 };
    expect(previewMidiEventDrag(original, 'control', 400, 0, 800, 100, 1240, 1000)).toEqual({ tick: 1220, value: 0.5 });
    expect(previewMidiEventDrag(original, 'control', -1600, 0, 800, 100, 1240, 1000)).toEqual({ tick: 1000, value: 0.5 });
    expect(previewMidiEventDrag(original, 'control', 1600, 0, 800, 100, 1240, 1000)).toEqual({ tick: 1240, value: 0.5 });
    expect(() => previewMidiEventDrag(original, 'control', 10, 0, 800, 100, 1240, 1101)).toThrow();
  });
});
