import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, validateTransaction } from '@aimuse/core';
import { entity, makeTrackAutomation, transaction } from '../../src/renderer/editor-helpers';
import { automationPointsEdit } from '../../src/renderer/automation-groups';
import { performAutomationCut, prepareAutomationCut } from '../../src/renderer/automation-cut';

function fixture() {
  const empty = createProject('song', 'Cut automation'); const added = makeTrackAutomation(empty, empty.trackOrder[0], 'gainDb');
  const points = [480, 1440, 2400].map((tick, index) => ({ ...entity('automation-point'), tick, value: [0.2, 0.5, 0.8][index], curve: (['hold', 'bezier', 'linear'] as const)[index], ...(index === 1 ? { tension: -0.5 } : {}) }));
  added.points = Object.fromEntries(points.map(point => [point.id, point])); added.pointOrder = points.map(point => point.id);
  const project = applyProjectTransaction(empty, transaction(empty, 'Add lane', [{ kind: 'automation.lane.add', lane: added }])).project;
  const lane = project.automationLanes[added.id]; return { project, lane, ids: lane.pointOrder.slice(0, 2) };
}

describe('automation Cut ordering and partial outcomes', () => {
  it('copies musical values first, then deletes exactly the captured group with canonical undo/redo', async () => {
    const { project, lane, ids } = fixture(); const plan = prepareAutomationCut(project, lane, ids); const order: string[] = [];
    let applied: ReturnType<typeof applyProjectTransaction> | undefined;
    const result = await performAutomationCut(plan, {
      write: async phrase => { order.push('copy'); expect(applied).toBeUndefined(); expect(phrase.points).toEqual([{ tick: 0, value: 0.2, curve: 'hold' }, { tick: 960, value: 0.5, curve: 'bezier', tension: -0.5 }]); return { ok: true }; },
      mayDelete: () => true,
      apply: async (edit, options) => { order.push('delete'); expect(options).toEqual({ preserveRevisions: true }); applied = applyProjectTransaction(project, validateTransaction(edit)); return true; },
    });
    expect(result).toEqual({ status: 'cut' }); expect(order).toEqual(['copy', 'delete']);
    const after = applied!; expect(after.project.automationLanes[lane.id].pointOrder).toEqual([lane.pointOrder[2]]); expect(after.project.automationLanes[lane.id].points[lane.pointOrder[2]]).toEqual(lane.points[lane.pointOrder[2]]);
    const undo = applyHistoryPatches(after.project, after.inversePatches, plan.edit.actor, 'Undo Cut', 'undo', after.patches);
    expect(undo.automationLanes[lane.id].pointOrder).toEqual(lane.pointOrder);
    for (const id of lane.pointOrder) expect(undo.automationLanes[lane.id].points[id]).toMatchObject({ id, tick: lane.points[id].tick, value: lane.points[id].value, curve: lane.points[id].curve, createdAt: lane.points[id].createdAt, createdBy: lane.points[id].createdBy });
    const redo = applyHistoryPatches(undo, after.patches, plan.edit.actor, 'Redo Cut', 'redo', after.inversePatches); expect(redo.automationLanes[lane.id].pointOrder).toEqual([lane.pointOrder[2]]);
  });
  it.each(['declined', 'throw'] as const)('does not request deletion after %s clipboard failure', async mode => {
    const { project, lane, ids } = fixture(); let deletes = 0;
    const result = await performAutomationCut(prepareAutomationCut(project, lane, ids), { write: async () => { if (mode === 'throw') throw Error('Copy unavailable'); return { ok: false, error: 'Copy unavailable' }; }, mayDelete: () => true, apply: async () => { deletes++; return true; } });
    expect(result).toEqual({ status: 'copy-failed', error: 'Copy unavailable' }); expect(deletes).toBe(0); expect(lane.pointOrder).toHaveLength(3);
  });
  it('waits for successful copy completion before deciding whether deletion is still allowed', async () => {
    const { project, lane, ids } = fixture(); let finish!: (result: { ok: true }) => void; let checks = 0; let deletes = 0; let current = true;
    const result = performAutomationCut(prepareAutomationCut(project, lane, ids), { write: () => new Promise(resolve => { finish = resolve; }), mayDelete: () => { checks++; return current; }, apply: async () => { deletes++; return true; } });
    await Promise.resolve(); expect(checks).toBe(0); expect(deletes).toBe(0); current = false; finish({ ok: true });
    expect(await result).toEqual({ status: 'copied', reason: 'cancelled' }); expect(checks).toBe(1); expect(deletes).toBe(0);
  });
  it('keeps copied values and newer source data when the captured lane revision is stale', async () => {
    const { project, lane, ids } = fixture(); let current = project; let copied: unknown;
    const result = await performAutomationCut(prepareAutomationCut(project, lane, ids), {
      write: async phrase => { copied = phrase; current = applyProjectTransaction(current, transaction(current, 'Concurrent change', automationPointsEdit(lane, [ids[0]], ids[0], { value: 0.9 }))).project; return { ok: true }; },
      mayDelete: () => true,
      apply: async edit => { try { current = applyProjectTransaction(current, edit).project; return true; } catch { return false; } },
    });
    expect(result).toEqual({ status: 'copied', reason: 'rejected' }); expect(copied).toMatchObject({ points: [{ value: 0.2 }, { value: 0.5 }] }); expect(current.automationLanes[lane.id].pointOrder).toEqual(lane.pointOrder); expect(current.automationLanes[lane.id].points[ids[0]].value).toBeCloseTo(0.9, 14);
  });
  it('rejects a later invalid delete revision without a partial canonical deletion', async () => {
    const { project, lane, ids } = fixture(); const before = structuredClone(project); const plan = prepareAutomationCut(project, lane, ids); const last = plan.edit.operations[1]; if (last.kind !== 'automation.point.delete') throw Error('Expected delete'); last.expectedRevision!++;
    const result = await performAutomationCut(plan, { write: async () => ({ ok: true }), mayDelete: () => true, apply: async edit => { try { applyProjectTransaction(project, edit); return true; } catch { return false; } } });
    expect(result).toEqual({ status: 'copied', reason: 'rejected' }); expect(project).toEqual(before);
  });
  it.each([false, true])('does not infer canonical state or retry after an exception (committed first: %s)', async committed => {
    const { project, lane, ids } = fixture(); let current = project; let attempts = 0;
    const result = await performAutomationCut(prepareAutomationCut(project, lane, ids), { write: async () => ({ ok: true }), mayDelete: () => true, apply: async edit => { attempts++; if (committed) current = applyProjectTransaction(current, edit).project; throw Error('Response unavailable'); } });
    expect(result).toEqual({ status: 'copied', reason: 'failed', error: 'Response unavailable' }); expect(attempts).toBe(1); expect(current.automationLanes[lane.id].pointOrder).toHaveLength(committed ? 1 : 3);
  });
  it('validates the complete source before copying and captures detached IDs/values', () => {
    const { project, lane, ids } = fixture(); const mutable = structuredClone(lane); const chosen = [...ids]; const plan = prepareAutomationCut(project, mutable, chosen); mutable.points[ids[0]].value = 0.9; chosen.pop();
    expect(plan.ids).toEqual(ids); expect(plan.phrase.points[0].value).toBe(0.2); expect(plan.edit.operations).toHaveLength(2);
    for (const invalid of [[], ['missing'], [ids[0], ids[0]]]) expect(() => prepareAutomationCut(project, lane, invalid)).toThrow();
    const points = Array.from({ length: 513 }, (_, index) => ({ ...lane.points[ids[0]], id: `cut_point_${index}`, tick: index })); const many = { ...lane, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id) };
    expect(() => prepareAutomationCut(project, many, many.pointOrder)).toThrow(/at most 512/); expect(prepareAutomationCut(project, many, many.pointOrder.slice(0, 512)).edit.operations).toHaveLength(512);
  });
});
