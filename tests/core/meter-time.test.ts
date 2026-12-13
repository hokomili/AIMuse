import { describe, expect, it } from 'vitest';
import { createMeterMap, createProject, entityBase } from '@aimuse/core';
import { barBeat } from '../../src/renderer/editor-helpers';

function fixture() {
  const project = createProject('song');
  const later = { ...entityBase('meter'), tick: 7680, numerator: 3, denominator: 4 as const };
  const partial = { ...entityBase('meter'), tick: 11520, numerator: 6, denominator: 8 as const };
  for (const event of [later, partial]) { project.timeSignatureEvents[event.id] = event; project.timeSignatureOrder.push(event.id); }
  return { project, later, partial };
}

describe('meter-aware musical time', () => {
  it('counts denominator beats and starts a new bar at exact or partial-bar changes', () => {
    const { project } = fixture(); const map = createMeterMap(project);
    expect([0, 3840, 7680, 10560, 11519, 11520, 12000, 14400].map(tick => barBeat(tick, project))).toEqual(['1.1.0', '2.1.0', '3.1.0', '4.1.0', '4.1.959', '5.1.0', '5.2.0', '6.1.0']);
    expect(map.meterAtTick(11519)).toMatchObject({ numerator: 3, denominator: 4 });
    expect(map.meterAtTick(11520)).toMatchObject({ numerator: 6, denominator: 8 });
    expect(map.barsInRange(10000, 15000).map(bar => [bar.number, bar.tick, bar.endTick])).toEqual([[3, 7680, 10560], [4, 10560, 11520], [5, 11520, 14400], [6, 14400, 17280]]);
  });
  it('uses the last explicit equal-tick event without adding a phantom bar', () => {
    const { project, partial } = fixture(); const last = { ...partial, ...entityBase('meter'), numerator: 5, denominator: 16 as const };
    project.timeSignatureEvents[last.id] = last; project.timeSignatureOrder.push(last.id);
    const map = createMeterMap(project);
    expect(map.positionAtTick(11760)).toMatchObject({ bar: 5, beat: 2, tickInBeat: 0, numerator: 5, denominator: 16 });
    expect(map.positionAtTick(12720)).toMatchObject({ bar: 6, beat: 1, tickInBeat: 0 });
  });
  it('handles the smallest meter and bounds far-away viewport generation without walking earlier bars', () => {
    const project = createProject('song'); const origin = project.timeSignatureEvents[project.timeSignatureOrder[0]]; origin.numerator = 1; origin.denominator = 32;
    const map = createMeterMap(project);
    const bars = map.barsInRange(1_200_000_000, 1_200_000_600, 3);
    expect(bars.map(bar => [bar.number, bar.tick])).toEqual([[10_000_001, 1_200_000_000], [10_000_002, 1_200_000_120], [10_000_003, 1_200_000_240]]);
    expect(map.positionAtTick(-5)).toMatchObject({ bar: 1, beat: 1, tickInBeat: 0 });
    expect(map.barsInRange(100, 90)).toEqual([]);
  });
});
