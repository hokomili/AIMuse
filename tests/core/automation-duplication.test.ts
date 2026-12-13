import { describe, expect, it, vi } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, HUMAN_ACTOR, validateTransaction, type Actor } from '@aimuse/core';
import { automationReader } from '../../packages/core/src/automation';
import { entity, makeTrackAutomation, transaction } from '../../src/renderer/editor-helpers';
import { automationPointEdit } from '../../src/renderer/automation-edits';
import { AutomationDuplicationConflict, captureAutomationPhrase, duplicateAutomationPhrase } from '../../src/renderer/automation-duplication';

const creator: Actor = { id: 'original-composer', kind: 'agent', name: 'Composer', color: '#22d3ee' };
function fixture() {
  const empty = createProject('song', 'Repeat automation', creator); const added = makeTrackAutomation(empty, empty.trackOrder[0], 'gainDb');
  const points = [120, 480, 960].map((tick, index) => ({ ...entity('automation-point'), tick, value: [0.1, 0.5, 0.9][index], curve: (['hold', 'bezier', 'linear'] as const)[index], ...(index === 1 ? { tension: 0.5 } : {}) }));
  added.points = Object.fromEntries(points.map(point => [point.id, point])); added.pointOrder = points.map(point => point.id);
  const add = transaction(empty, 'Authored phrase', [{ kind: 'automation.lane.add', lane: added }]); add.actor = creator;
  const project = structuredClone(applyProjectTransaction(empty, add, { authenticatedActor: creator }).project);
  const lane = project.automationLanes[added.id]; return { project, lane, ids: lane.pointOrder };
}

describe('automation phrase duplication', () => {
  it('captures detached musical values and makes fresh unsnapped points with sequential lane revisions', () => {
    const { lane, ids } = fixture(); const phrase = captureAutomationPhrase(lane, ids); const original = structuredClone(phrase);
    lane.points[ids[0]].value = 0.7; const copied = duplicateAutomationPhrase(lane, phrase, '2001');
    expect(phrase).toEqual(original); expect(phrase).toMatchObject({ startTick: 120, endTick: 960 }); expect(Object.keys(phrase.points[0]).sort()).toEqual(['curve', 'tick', 'value']);
    expect(copied.points.map(point => point.tick)).toEqual([2001, 2361, 2841]); expect(copied.points[0].value).toBe(0.1); expect(copied.points[1]).toMatchObject({ curve: 'bezier', tension: 0.5 });
    expect(new Set([...ids, ...copied.points.map(point => point.id)]).size).toBe(6); expect(copied.operations.map(operation => operation.expectedRevision)).toEqual([0, 1, 2]);
  });
  it('duplicates with canonical attribution, identical internal curves and reversible atomic history', () => {
    const { project, lane, ids } = fixture(); const phrase = captureAutomationPhrase(lane, ids); const copied = duplicateAutomationPhrase(lane, phrase, '2001');
    const result = applyProjectTransaction(project, validateTransaction(transaction(project, 'Duplicate automation points', copied.operations)));
    const after = result.project.automationLanes[lane.id]; for (const id of ids) expect(after.points[id]).toEqual(lane.points[id]);
    for (const point of copied.points) expect(after.points[point.id]).toMatchObject({ ...point, createdAt: after.updatedAt, updatedAt: after.updatedAt, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id, revision: 0 });
    const source = automationReader(lane); const target = automationReader(after); for (const tick of [120, 180, 479, 480, 600, 800, 960]) expect(target(2001 + tick - 120)).toBeCloseTo(source(tick)!, 12);
    let current = result.project; for (let cycle = 0; cycle < 2; cycle++) {
      current = applyHistoryPatches(current, result.inversePatches, HUMAN_ACTOR, 'Undo duplicate', 'undo', result.patches); expect(current.automationLanes[lane.id].pointOrder).toEqual(ids);
      current = applyHistoryPatches(current, result.patches, HUMAN_ACTOR, 'Redo duplicate', 'redo', result.inversePatches); expect(current.automationLanes[lane.id].pointOrder).toEqual(after.pointOrder);
      for (const point of copied.points) expect(current.automationLanes[lane.id].points[point.id]).toMatchObject({ tick: point.tick, value: point.value, curve: point.curve, createdBy: HUMAN_ACTOR.id });
    }
    expect(result.project.clips).toEqual(project.clips); expect(result.project.settings).toEqual(project.settings);
  });
  it('rejects initial and later revision conflicts without partial copies', () => {
    for (const conflict of ['initial', 'later'] as const) {
      const { project, lane, ids } = fixture(); const copied = duplicateAutomationPhrase(lane, captureAutomationPhrase(lane, ids), '2001');
      if (conflict === 'initial') lane.revision++; else copied.operations[1].expectedRevision = lane.revision;
      const before = structuredClone(project); expect(() => applyProjectTransaction(project, transaction(project, 'Rejected duplicate', copied.operations))).toThrow(); expect(project).toEqual(before);
    }
  });
  it('rejects any occupied destination before allocating identities or constructing a partial edit', () => {
    const { lane, ids } = fixture(); const phrase = captureAutomationPhrase(lane, ids.slice(0, 2)); const random = vi.spyOn(crypto, 'randomUUID');
    try { expect(() => duplicateAutomationPhrase(lane, phrase, '120')).toThrow(AutomationDuplicationConflict); expect(() => duplicateAutomationPhrase(lane, phrase, '600')).toThrow(/destination tick 960/); expect(random).not.toHaveBeenCalled(); }
    finally { random.mockRestore(); }
  });
  it('rejects invalid starts and admits exact safe endpoints without snapping or clamping', () => {
    const { lane, ids } = fixture(); const phrase = captureAutomationPhrase(lane, ids); const span = phrase.endTick - phrase.startTick;
    for (const text of ['', ' ', '-1', '1.5', 'NaN', 'Infinity', String(Number.MAX_SAFE_INTEGER - span + 1)]) expect(() => duplicateAutomationPhrase(lane, phrase, text)).toThrow(/Start tick/);
    expect(duplicateAutomationPhrase(lane, phrase, String(Number.MAX_SAFE_INTEGER - span)).points.at(-1)!.tick).toBe(Number.MAX_SAFE_INTEGER);
    expect(duplicateAutomationPhrase(lane, phrase, '0').points.map(point => point.tick)).toEqual([0, 360, 840]);
  });
  it('rejects malformed, tied and oversized sources while admitting all 512 selected points', () => {
    const { lane, ids } = fixture(); for (const selected of [[], ['missing'], [ids[0], ids[0]]]) expect(() => captureAutomationPhrase(lane, selected)).toThrow();
    lane.points[ids[1]].tick = lane.points[ids[0]].tick; expect(() => captureAutomationPhrase(lane, ids)).toThrow(/share a tick/); lane.points[ids[1]].tick = 480;
    lane.points[ids[1]].tension = NaN; expect(() => captureAutomationPhrase(lane, ids)).toThrow(/invalid/);
    const many = Array.from({ length: 513 }, (_, index) => ({ ...entity('automation-point'), tick: index, value: 0.5, curve: 'linear' as const }));
    lane.points = Object.fromEntries(many.map(point => [point.id, point])); lane.pointOrder = many.map(point => point.id); expect(() => captureAutomationPhrase(lane, lane.pointOrder)).toThrow(/512/);
    const copied = duplicateAutomationPhrase(lane, captureAutomationPhrase(lane, lane.pointOrder.slice(0, 512)), '1024'); expect(validateTransaction(transaction(createProject('song'), 'Large phrase', copied.operations)).operations).toHaveLength(512);
    const phrase = captureAutomationPhrase(lane, lane.pointOrder.slice(0, 2)); expect(() => duplicateAutomationPhrase(lane, { ...phrase, endTick: 240 }, '1024')).toThrow(/inconsistent/);
  });
  it('prevents both existing and newly generated identity collisions from becoming upserts', () => {
    const { lane, ids } = fixture(); const phrase = captureAutomationPhrase(lane, ids); const random = vi.spyOn(crypto, 'randomUUID');
    try { random.mockReturnValue(ids[0].slice('automation-point_'.length) as ReturnType<typeof crypto.randomUUID>); expect(() => duplicateAutomationPhrase(lane, phrase, '2001')).toThrow(/unique/); random.mockReturnValue('00000000-0000-4000-8000-000000000000'); expect(() => duplicateAutomationPhrase(lane, phrase, '2001')).toThrow(/unique/); }
    finally { random.mockRestore(); }
  });
  it('retries against a current lane while retaining captured phrase values and preserving changed originals', () => {
    const { project, lane, ids } = fixture(); const phrase = captureAutomationPhrase(lane, ids);
    const changed = applyProjectTransaction(project, transaction(project, 'External change', [automationPointEdit(lane, ids[0], { value: 0.3 })])).project;
    const current = changed.automationLanes[lane.id]; const copies = duplicateAutomationPhrase(current, phrase, '2001'); const result = applyProjectTransaction(changed, transaction(changed, 'Explicit retry', copies.operations));
    expect(result.project.automationLanes[lane.id].points[ids[0]].value).toBe(0.3); expect(result.project.automationLanes[lane.id].points[copies.points[0].id].value).toBe(0.1); expect(copies.operations[0].expectedRevision).toBe(current.revision);
  });
});
