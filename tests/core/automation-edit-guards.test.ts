import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, validateTransaction, type Actor, type ProjectOperation } from '@aimuse/core';
import { entity, makeTrackAutomation, transaction } from '../../src/renderer/editor-helpers';
import { automationPointEdit, automationPointUpsert } from '../../src/renderer/automation-edits';

const creator: Actor = { id: 'automation-creator', kind: 'agent', name: 'Original composer', color: '#22d3ee' };
const editor: Actor = { id: 'automation-editor', kind: 'human', name: 'Human editor', color: '#a78bfa' };
function fixture() {
  const empty = createProject('song', 'Guard automation', creator); const added = makeTrackAutomation(empty, empty.trackOrder[0], 'gainDb');
  const edit = transaction(empty, 'Create automation', [{ kind: 'automation.lane.add', lane: added }]); edit.actor = creator;
  const project = applyProjectTransaction(empty, edit, { authenticatedActor: creator }).project;
  return { project, lane: project.automationLanes[added.id] };
}

describe('automation editor revision guards', () => {
  it('retains original point identity/creation metadata through another actor edit and undo/redo', () => {
    const { project, lane } = fixture(); const id = lane.pointOrder[0]; const original = lane.points[id];
    const edit = transaction(project, 'Edit point', [automationPointEdit(lane, id, { tick: 121, value: 0.25, curve: 'bezier', tension: 0.5 })]); edit.actor = editor;
    const result = applyProjectTransaction(project, validateTransaction(edit), { authenticatedActor: editor });
    expect(result.project.automationLanes[lane.id].points[id]).toMatchObject({ id, createdAt: original.createdAt, createdBy: creator.id, updatedBy: editor.id, tick: 121, value: 0.25, curve: 'bezier', tension: 0.5 });
    const undone = applyHistoryPatches(result.project, result.inversePatches, editor, 'Undo point', 'undo', result.patches);
    expect(undone.automationLanes[lane.id].points[id]).toMatchObject({ tick: original.tick, value: original.value, curve: original.curve, createdBy: creator.id });
    const redone = applyHistoryPatches(undone, result.patches, editor, 'Redo point', 'redo', result.inversePatches);
    expect(redone.automationLanes[lane.id].points[id]).toMatchObject({ tick: 121, value: 0.25, curve: 'bezier', tension: 0.5, createdBy: creator.id });
  });

  it('rejects captured point and lane commands atomically after another actor changes the lane', () => {
    const { project, lane } = fixture(); const id = lane.pointOrder[0];
    const changed = applyProjectTransaction(project, transaction(project, 'Concurrent change', [automationPointEdit(lane, id, { value: 0.1, curve: 'bezier', tension: 0.25 })])).project;
    const snapshot = structuredClone(changed);
    const stale: ProjectOperation[] = [automationPointEdit(lane, id, { value: 0.5 }), automationPointUpsert(lane, { ...entity('automation-point'), tick: 960, value: 0.5, curve: 'linear' }),
      { kind: 'automation.point.delete', laneId: lane.id, pointId: id, expectedRevision: lane.revision }, { kind: 'automation.lane.update', laneId: lane.id, changes: { visible: false }, expectedRevision: lane.revision }, { kind: 'automation.lane.delete', laneId: lane.id, expectedRevision: lane.revision }];
    for (const operation of stale) { expect(() => applyProjectTransaction(changed, transaction(changed, 'Stale edit', [operation]))).toThrow(); expect(changed).toEqual(snapshot); }
    const current = changed.automationLanes[lane.id]; const retry = applyProjectTransaction(changed, transaction(changed, 'Deliberate retry', [automationPointEdit(current, id, { value: 0.5 })])).project;
    expect(retry.automationLanes[lane.id].points[id]).toMatchObject({ value: 0.5, curve: 'bezier', tension: 0.25 });
  });

  it('rejects missing points, occupied ticks and unsafe timing before constructing an edit', () => {
    const { lane } = fixture(); const id = lane.pointOrder[0];
    expect(() => automationPointEdit(lane, 'missing', { value: 0.5 })).toThrow(/no longer exists/);
    expect(() => automationPointUpsert(lane, { ...lane.points[id], id: 'other' })).toThrow(/already exists/);
    for (const tick of [-1, 0.5, NaN, Number.MAX_SAFE_INTEGER + 1]) expect(() => automationPointEdit(lane, id, { tick })).toThrow(/exact/);
    expect(automationPointEdit(lane, id, { tick: Number.MAX_SAFE_INTEGER })).toMatchObject({ expectedRevision: lane.revision, point: { tick: Number.MAX_SAFE_INTEGER } });
  });
});
