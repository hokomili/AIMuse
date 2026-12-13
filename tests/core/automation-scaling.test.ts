import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, validateTransaction } from '@aimuse/core';
import { automationReader, normalizeTrackAutomationValue } from '../../packages/core/src/automation';
import { entity, makeTrackAutomation, transaction } from '../../src/renderer/editor-helpers';
import { automationPointsEdit } from '../../src/renderer/automation-groups';
import { captureAutomationScale, scaleAutomationPoints, type AutomationScaleDraft } from '../../src/renderer/automation-scaling';

function fixture(parameter: 'gainDb' | 'pan' = 'gainDb') {
  const empty = createProject('song', 'Scale automation'); const added = makeTrackAutomation(empty, empty.trackOrder[0], parameter);
  const points = [120, 360, 1080].map((tick, index) => ({ ...entity('automation-point'), tick, value: normalizeTrackAutomationValue(parameter, (parameter === 'gainDb' ? [-48, -24, -6] : [-0.8, 0.2, 0.9])[index]), curve: (['bezier', 'hold', 'linear'] as const)[index], ...(index === 0 ? { tension: 0.75 } : {}) }));
  added.points = Object.fromEntries(points.map(point => [point.id, point])); added.pointOrder = points.map(point => point.id);
  const project = applyProjectTransaction(empty, transaction(empty, 'Add lane', [{ kind: 'automation.lane.add', lane: added }])).project;
  const lane = project.automationLanes[added.id]; const ids = lane.pointOrder.slice(0, 2); const source = captureAutomationScale(lane, ids);
  const draft: AutomationScaleDraft = { startTick: '120', timeScale: '1', valueScale: '1', valueCenter: '0' };
  return { project, lane, ids, source, draft };
}

describe('selected automation scaling', () => {
  it('scales timing and native dB values while preserving identity, curve interpolation and atomic history', () => {
    const { project, lane, ids, source, draft } = fixture();
    const scaled = scaleAutomationPoints(source, { ...draft, startTick: '240', timeScale: '2', valueScale: '0.5' });
    const result = applyProjectTransaction(project, validateTransaction(transaction(project, 'Scale automation points', scaled.operations)));
    const changed = result.project.automationLanes[lane.id]; expect(changed.pointOrder).toEqual(lane.pointOrder);
    for (const [i, id] of ids.entries()) {
      expect(changed.points[id]).toMatchObject({ tick: [240, 720][i], value: expect.closeTo(normalizeTrackAutomationValue('gainDb', [-24, -12][i])), curve: lane.points[id].curve, createdAt: lane.points[id].createdAt, createdBy: lane.points[id].createdBy });
      expect(changed.points[id].tension).toBe(lane.points[id].tension);
    }
    expect(changed.points[lane.pointOrder[2]]).toEqual(lane.points[lane.pointOrder[2]]);
    const originalRead = automationReader(lane); const changedRead = automationReader(changed);
    for (const tick of [120, 150, 240, 359]) expect(changedRead(240 + (tick - 120) * 2)).toBeCloseTo((originalRead(tick)! - 60 / 72) * 0.5 + 60 / 72, 12);
    const undone = applyHistoryPatches(result.project, result.inversePatches, result.transaction.actor, 'Undo scaling', 'undo', result.patches);
    for (const id of ids) expect(undone.automationLanes[lane.id].points[id]).toMatchObject({ tick: lane.points[id].tick, value: lane.points[id].value, curve: lane.points[id].curve });
    const redone = applyHistoryPatches(undone, result.patches, result.transaction.actor, 'Redo scaling', 'redo', result.inversePatches);
    for (const id of ids) expect(redone.automationLanes[lane.id].points[id]).toMatchObject({ tick: changed.points[id].tick, value: changed.points[id].value });
  });
  it('inverts pan around center, flattens around a chosen native value and retains exact identity values', () => {
    const { source, draft } = fixture('pan');
    expect(scaleAutomationPoints(source, { ...draft, valueScale: '-1' }).points.map(point => point.value)).toEqual([0.9, 0.4]);
    expect(scaleAutomationPoints(source, { ...draft, valueScale: '0', valueCenter: '-0.25' }).points.map(point => point.value)).toEqual([0.375, 0.375]);
    const identity = scaleAutomationPoints(source, draft); expect(identity.operations).toEqual([]);
    for (const point of identity.points) expect(point).toEqual(source.lane.points[point.id]);
  });
  it('rounds relative timing once before the exact destination addition and allows selected old destinations', () => {
    const { source, draft } = fixture(); const scaled = scaleAutomationPoints(source, { ...draft, startTick: '360', timeScale: '0.5020833333333333' });
    expect(scaled.points.map(point => point.tick)).toEqual([360, 481]);
    const end = scaleAutomationPoints(source, { ...draft, startTick: String(Number.MAX_SAFE_INTEGER - 240) });
    expect(end.points.map(point => point.tick)).toEqual([Number.MAX_SAFE_INTEGER - 240, Number.MAX_SAFE_INTEGER]);
    expect(end.points.every(point => Number.isSafeInteger(point.tick))).toBe(true);
  });
  it('rejects collapsed selected ticks, occupied unselected ticks and unsafe timing without mutation', () => {
    const { project, source, draft } = fixture(); const before = structuredClone(project);
    expect(() => scaleAutomationPoints(source, { ...draft, timeScale: '0.001' })).toThrow(/same tick/);
    expect(() => scaleAutomationPoints(source, { ...draft, startTick: '840' })).toThrow(/already exists/);
    expect(() => scaleAutomationPoints(source, { ...draft, startTick: String(Number.MAX_SAFE_INTEGER) })).toThrow(/tick range/);
    expect(() => scaleAutomationPoints(source, { ...draft, timeScale: '1e308' })).toThrow(/tick range/);
    expect(project).toEqual(before);
  });
  it('rejects invalid raw parameters and out-of-range values instead of clamping them independently', () => {
    const { source, draft } = fixture();
    for (const startTick of ['', ' ', '-1', '1.25', '9007199254740992', 'Infinity']) expect(() => scaleAutomationPoints(source, { ...draft, startTick })).toThrow();
    for (const timeScale of ['', '0', '-1', 'NaN', 'Infinity']) expect(() => scaleAutomationPoints(source, { ...draft, timeScale })).toThrow();
    for (const valueScale of ['', 'NaN', 'Infinity', '2', '-1']) expect(() => scaleAutomationPoints(source, { ...draft, valueScale })).toThrow();
    for (const valueCenter of ['', '-61', '13', 'NaN']) expect(() => scaleAutomationPoints(source, { ...draft, valueCenter })).toThrow();
    const pan = fixture('pan'); expect(() => scaleAutomationPoints(pan.source, { ...pan.draft, valueCenter: '1.01' })).toThrow(/center/);
    expect(() => scaleAutomationPoints(pan.source, { ...pan.draft, valueScale: '2' })).toThrow(/Scaled values/);
  });
  it('captures detached points, rejects stale transactions and requires explicit recapture of current values', () => {
    const { project, lane, ids, source, draft } = fixture(); const change = { ...draft, valueScale: '0.5' }; const stale = scaleAutomationPoints(source, change);
    const edited = applyProjectTransaction(project, transaction(project, 'External edit', automationPointsEdit(lane, [ids[0]], ids[0], { value: 0.5 }))).project;
    const before = structuredClone(edited); expect(() => applyProjectTransaction(edited, transaction(edited, 'Stale scaling', stale.operations))).toThrow(); expect(edited).toEqual(before);
    const current = captureAutomationScale(edited.automationLanes[lane.id], ids); const retry = scaleAutomationPoints(current, change);
    expect(retry.points[0].value).toBeCloseTo(2 / 3); expect(stale.points[0].value).toBeCloseTo(0.5); expect(source.lane.points[ids[0]]).toEqual(lane.points[ids[0]]);
    const mutable = structuredClone(lane); const detached = captureAutomationScale(mutable, ids); mutable.points[ids[0]].value = 0.75; expect(detached.lane.points[ids[0]].value).not.toBe(0.75);
  });
  it('never recreates removed points and rejects invalid, overlapping or oversized selections', () => {
    const { lane, ids } = fixture();
    for (const selected of [[], ['missing'], [ids[0], ids[0]]]) expect(() => captureAutomationScale(lane, selected)).toThrow();
    const removed = structuredClone(lane); delete removed.points[ids[0]]; removed.pointOrder = removed.pointOrder.filter(id => id !== ids[0]); expect(() => captureAutomationScale(removed, ids)).toThrow(/existing/);
    const tied = structuredClone(lane); tied.points[ids[1]].tick = tied.points[ids[0]].tick; expect(() => captureAutomationScale(tied, ids)).toThrow(/share a tick/);
    const points = Array.from({ length: 513 }, (_, index) => ({ ...lane.points[ids[0]], id: `point_${index}`, tick: index }));
    const many = { ...lane, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id) };
    expect(() => captureAutomationScale(many, many.pointOrder)).toThrow(/at most 512/);
    const source = captureAutomationScale(many, many.pointOrder.slice(0, 512)); expect(scaleAutomationPoints(source, { startTick: '1000', timeScale: '2', valueScale: '1', valueCenter: '0' }).operations).toHaveLength(512);
  });
});
