import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, type AutomationLane } from '@aimuse/core';
import { automationReader } from '../../packages/core/src/automation';
import { entity, makeTrackAutomation, transaction } from '../../src/renderer/editor-helpers';
import { automationPointUpsert } from '../../src/renderer/automation-edits';
import { automationExtent, automationWindowPlot, boundAutomationWindow, centerAutomationWindow, moveAutomationPoint, zoomAutomationWindow } from '../../src/renderer/automation-view';

function fixture(curve: 'linear' | 'bezier' | 'hold' = 'linear', tension = 0) {
  const project = createProject('song', 'Automation navigation'); const lane = makeTrackAutomation(project, project.trackOrder[0], 'gainDb');
  const a = { ...lane.points[lane.pointOrder[0]], tick: 960, value: 0.2, curve, tension };
  const b = { ...entity('automation-point'), tick: 4800, value: 0.8, curve: 'linear' as const };
  lane.points = { [a.id]: a, [b.id]: b }; lane.pointOrder = [a.id, b.id];
  return { project, lane, a, b };
}

describe('automation time navigation', () => {
  it('bounds full views, long arrangements, last-page focus and safe integer endpoints', () => {
    const { a } = fixture(); const max = Number.MAX_SAFE_INTEGER;
    expect(automationExtent(960, [], [])).toBe(15360);
    expect(automationExtent(960, [{ startTick: 96000, durationTicks: 3840 }], [])).toBe(99840);
    expect(automationExtent(960, [], [{ ...a, tick: max }])).toBe(max);
    expect(boundAutomationWindow(15360, { startTick: 16000, durationTicks: 960 })).toEqual({ startTick: 14400, durationTicks: 960 });
    expect(centerAutomationWindow(max, 960, max)).toEqual({ startTick: max - 960, durationTicks: 960 });
    expect(zoomAutomationWindow(15360, { startTick: 0, durationTicks: 15360 }, 0.5, 960, 0)).toEqual({ startTick: 0, durationTicks: 7680 });
    expect(zoomAutomationWindow(15360, { startTick: 0, durationTicks: 240 }, 0.5, 960)).toEqual({ startTick: 0, durationTicks: 240 });
  });
  for (const tension of [-1, 0, 1]) it(`clips Bezier tension ${tension} to the original playback curve`, () => {
    const { lane } = fixture('bezier', tension); const read = automationReader(lane);
    const plot = automationWindowPlot(lane, { startTick: 1920, durationTicks: 960 });
    expect(plot[0].tick).toBe(1920); expect(plot.at(-1)!.tick).toBe(2880);
    for (const point of plot) expect(point.value).toBeCloseTo(read(point.tick)!, 12);
    expect(plot[0].value).not.toBe(0.2); expect(plot.at(-1)!.value).not.toBe(0.8);
  });
  it('preserves hold jumps, linear boundaries and no curve before the first stored point', () => {
    const { lane } = fixture('hold');
    expect(automationWindowPlot(lane, { startTick: 0, durationTicks: 480 })).toEqual([]);
    expect(automationWindowPlot(lane, { startTick: 0, durationTicks: 1920 })).toEqual([{ tick: 960, value: 0.2 }, { tick: 1920, value: 0.2 }]);
    expect(automationWindowPlot(lane, { startTick: 3840, durationTicks: 1920 })).toEqual([{ tick: 3840, value: 0.2 }, { tick: 4800, value: 0.2 }, { tick: 4800, value: 0.8 }, { tick: 5760, value: 0.8 }]);
    expect(automationWindowPlot(lane, { startTick: 5760, durationTicks: 960 })).toEqual([{ tick: 5760, value: 0.8 }, { tick: 6720, value: 0.8 }]);
    const linear = fixture().lane; expect(automationWindowPlot(linear, { startTick: 1920, durationTicks: 1920 })).toEqual([{ tick: 1920, value: 0.35000000000000003 }, { tick: 3840, value: 0.6500000000000001 }]);
  });
  it('handles empty lanes and equal-tick ordering without dividing by zero', () => {
    const { lane, a, b } = fixture(); const tied: AutomationLane = { ...lane, points: { [a.id]: a, [b.id]: { ...b, tick: a.tick } } };
    expect(automationWindowPlot({ ...lane, points: {}, pointOrder: [] }, { startTick: 0, durationTicks: 960 })).toEqual([]);
    expect(automationWindowPlot(tied, { startTick: 1920, durationTicks: 960 })).toEqual([{ tick: 1920, value: 0.8 }, { tick: 2880, value: 0.8 }]);
  });
  it('bounds pointer deltas within the visible page and permits exact keyboard moves across it', () => {
    const { a } = fixture('bezier', 0.75); const original = { ...a, tick: 1921 };
    expect(moveAutomationPoint(original, -960, -1, 2880, 1920)).toEqual({ ...original, tick: 1920, value: 0 });
    expect(moveAutomationPoint(original, 960, 1, 2880, 1920)).toEqual({ ...original, tick: 2880, value: 1 });
    expect(moveAutomationPoint(original, -1, 0)).toEqual({ ...original, tick: 1920 });
    expect(moveAutomationPoint({ ...a, tick: Number.MAX_SAFE_INTEGER }, 240, 0).tick).toBe(Number.MAX_SAFE_INTEGER);
    expect(() => moveAutomationPoint(original, 0.1, 0)).toThrow(/exact ticks/);
  });
  it('retains curve and identity through a keyboard move, canonical undo/redo and collision rejection', () => {
    const { project: empty, lane: added } = fixture('bezier', 0.75);
    const project = applyProjectTransaction(empty, transaction(empty, 'Add', [{ kind: 'automation.lane.add', lane: added }])).project;
    const lane = project.automationLanes[added.id]; const point = lane.points[lane.pointOrder[0]];
    const moved = moveAutomationPoint(point, 1, 0.1 / 72);
    const result = applyProjectTransaction(project, transaction(project, 'Move automation point', [automationPointUpsert(lane, moved)]));
    const current = result.project.automationLanes[lane.id].points[point.id];
    expect(current).toMatchObject({ id: point.id, createdBy: point.createdBy, createdAt: point.createdAt, curve: 'bezier', tension: 0.75, tick: 961, value: moved.value });
    const undone = applyHistoryPatches(result.project, result.inversePatches, result.transaction.actor, 'Undo', 'undo', result.patches);
    expect(undone.automationLanes[lane.id].points[point.id]).toMatchObject({ tick: 960, value: 0.2, curve: 'bezier', tension: 0.75 });
    const redone = applyHistoryPatches(undone, result.patches, result.transaction.actor, 'Redo', 'redo', result.inversePatches);
    expect(redone.automationLanes[lane.id].points[point.id]).toMatchObject({ tick: 961, value: moved.value });
    expect(() => automationPointUpsert(lane, moveAutomationPoint(point, 3840, 0))).toThrow(/already exists/);
  });
});
