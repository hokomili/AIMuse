import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, validateTransaction } from '@aimuse/core';
import { entity, makeTrackAutomation, transaction } from '../../src/renderer/editor-helpers';
import { automationPointsDelete, automationPointsEdit, automationPointsUpsert, moveAutomationPoints, selectedAutomationPoints } from '../../src/renderer/automation-groups';

function fixture() {
  const empty = createProject('song', 'Group automation'); const added = makeTrackAutomation(empty, empty.trackOrder[0], 'gainDb');
  const points = [120, 360, 1080].map((tick, index) => ({ ...entity('automation-point'), tick, value: [0.1, 0.6, 0.9][index], curve: (['hold', 'bezier', 'linear'] as const)[index], ...(index === 1 ? { tension: 0.75 } : {}) }));
  added.points = Object.fromEntries(points.map(point => [point.id, point])); added.pointOrder = points.map(point => point.id);
  const project = applyProjectTransaction(empty, transaction(empty, 'Add lane', [{ kind: 'automation.lane.add', lane: added }])).project;
  const lane = project.automationLanes[added.id]; return { project, lane, points: lane.pointOrder.map(id => lane.points[id]), ids: lane.pointOrder };
}

describe('automation group authoring', () => {
  it('moves into another selected point’s old tick atomically, retaining curves, creators and undo/redo', () => {
    const { project, lane, points, ids } = fixture(); const selected = points.slice(0, 2);
    const operations = automationPointsUpsert(lane, moveAutomationPoints(selected, 240, 0.1));
    expect(operations).toMatchObject([{ expectedRevision: 0, point: { id: ids[1], tick: 600, curve: 'bezier', tension: 0.75 } }, { expectedRevision: 1, point: { id: ids[0], tick: 360, curve: 'hold' } }]);
    const result = applyProjectTransaction(project, validateTransaction(transaction(project, 'Move group', operations)));
    const moved = result.project.automationLanes[lane.id]; expect(moved.revision).toBe(2);
    for (const original of selected) expect(moved.points[original.id]).toMatchObject({ id: original.id, tick: original.tick + 240, value: original.value + 0.1, curve: original.curve, createdAt: original.createdAt, createdBy: original.createdBy });
    expect(moved.points[ids[2]]).toEqual(points[2]);
    const undone = applyHistoryPatches(result.project, result.inversePatches, result.transaction.actor, 'Undo group', 'undo', result.patches);
    for (const original of points) expect(undone.automationLanes[lane.id].points[original.id]).toMatchObject({ tick: original.tick, value: original.value, curve: original.curve });
    const redone = applyHistoryPatches(undone, result.patches, result.transaction.actor, 'Redo group', 'redo', result.inversePatches);
    expect(redone.automationLanes[lane.id].points[ids[1]]).toMatchObject({ tick: 600, curve: 'bezier', tension: 0.75 });
  });
  it('bounds one shared time/value delta at every selected endpoint, including offscreen points', () => {
    const { points } = fixture(); const moved = moveAutomationPoints(points, -240, 0.5);
    expect(moved.map(point => point.tick)).toEqual([0, 240, 960]); expect(moved.map(point => point.value)).toEqual([0.19999999999999998, 0.7, 1]);
    const pointer = moveAutomationPoints(points, 960, -0.5, { id: points[1].id, startTick: 240, endTick: 720 });
    expect(pointer.map(point => point.tick)).toEqual([480, 720, 1440]); expect(pointer.map(point => point.value)).toEqual([0, 0.5, 0.8]);
    const nearEnd = [{ ...points[0], tick: Number.MAX_SAFE_INTEGER - 240 }, { ...points[1], tick: Number.MAX_SAFE_INTEGER }];
    expect(moveAutomationPoints(nearEnd, 240, 0).map(point => point.tick)).toEqual(nearEnd.map(point => point.tick));
  });
  it('rejects an occupied unselected destination without changing the project', () => {
    const { project, lane, points } = fixture(); const before = structuredClone(project);
    expect(() => automationPointsUpsert(lane, moveAutomationPoints(points.slice(0, 2), 720, 0))).toThrow(/already exists/);
    expect(project).toEqual(before);
  });
  it('rejects stale multi-point edits/deletion with no partial changes and supports explicit retry', () => {
    const { project, lane, ids } = fixture(); const staleEdit = automationPointsEdit(lane, ids.slice(0, 2), ids[0], { tick: 360 }); const staleDelete = automationPointsDelete(lane, ids.slice(0, 2));
    const changed = applyProjectTransaction(project, transaction(project, 'External', automationPointsEdit(lane, [ids[2]], ids[2], { value: 0.95 }))).project; const before = structuredClone(changed);
    for (const operations of [staleEdit, staleDelete]) { expect(() => applyProjectTransaction(changed, transaction(changed, 'Stale group', operations))).toThrow(); expect(changed).toEqual(before); }
    const current = changed.automationLanes[lane.id]; const retry = applyProjectTransaction(changed, transaction(changed, 'Retry', automationPointsEdit(current, ids.slice(0, 2), ids[0], { tick: 360 }))).project;
    expect(retry.automationLanes[lane.id].points[ids[0]].tick).toBe(360); expect(retry.automationLanes[lane.id].points[ids[2]].value).toBe(0.95);
  });
  it('deletes precisely the captured selection in one reversible transaction', () => {
    const { project, lane, ids } = fixture(); const operations = automationPointsDelete(lane, [ids[2], ids[0]]);
    expect(operations).toMatchObject([{ pointId: ids[0], expectedRevision: 0 }, { pointId: ids[2], expectedRevision: 1 }]);
    const result = applyProjectTransaction(project, transaction(project, 'Delete group', operations)); expect(result.project.automationLanes[lane.id].pointOrder).toEqual([ids[1]]);
    const undone = applyHistoryPatches(result.project, result.inversePatches, result.transaction.actor, 'Undo delete', 'undo', result.patches);
    expect(undone.automationLanes[lane.id].pointOrder).toEqual(ids); for (const id of ids) expect(undone.automationLanes[lane.id].points[id]).toMatchObject({ createdAt: lane.points[id].createdAt, createdBy: lane.points[id].createdBy });
  });
  it('edits group timing/value relative to the focused point and deliberately applies curves to all', () => {
    const { lane, ids } = fixture(); const operations = automationPointsEdit(lane, ids.slice(0, 2), ids[1], { tick: 121, value: 0.5, curve: 'bezier', tension: -0.5 });
    expect(operations).toMatchObject([{ point: { id: ids[0], tick: 0, value: expect.closeTo(0), curve: 'bezier', tension: -0.5 } }, { point: { id: ids[1], tick: 240, value: 0.5, curve: 'bezier', tension: -0.5 } }]);
    expect(automationPointsEdit(lane, ids.slice(0, 2), ids[0], { tick: 120, value: 0.1 })).toEqual([]);
  });
  it('rejects oversized selections without truncation and validates their canonical point order', () => {
    const { lane, points } = fixture(); const many = Array.from({ length: 513 }, (_, index) => ({ ...points[0], id: `point_${index}`, tick: index }));
    const large = { ...lane, points: Object.fromEntries(many.map(point => [point.id, point])), pointOrder: many.map(point => point.id) };
    expect(() => automationPointsDelete(large, large.pointOrder)).toThrow(/at most 512/);
    expect(() => automationPointsUpsert(large, many)).toThrow(/at most 512/);
    expect(automationPointsDelete(large, large.pointOrder.slice(0, 512))).toHaveLength(512);
    expect(() => selectedAutomationPoints({ ...lane, pointOrder: [] }, [points[0].id])).toThrow(/invalid point order/);
  });
  it('rejects invalid selection/timing and duplicate targets before building edits', () => {
    const { lane, ids, points } = fixture();
    for (const selection of [[], [ids[0], ids[0]], ['missing']]) expect(() => selectedAutomationPoints(lane, selection)).toThrow(/existing/);
    expect(() => automationPointsEdit(lane, ids.slice(0, 2), ids[2], { tick: 240 })).toThrow(/no longer selected/);
    expect(() => moveAutomationPoints(points, 0.5, 0)).toThrow(/exact/); expect(() => moveAutomationPoints(points, 0, NaN)).toThrow(/finite/);
    expect(() => automationPointsUpsert(lane, [{ ...points[0], tick: 720 }, { ...points[1], tick: 720 }])).toThrow(/already exists/);
    expect(() => moveAutomationPoints(points, 240, 0, { id: ids[0], startTick: 480, endTick: 960 })).toThrow(/outside/);
  });
});
