import { describe, expect, it } from 'vitest';
import { HUMAN_ACTOR, applyHistoryPatches, applyProjectTransaction, createId, createProject, entityBase, nowIso, validateProject, validateTransaction, type ProjectOperation, type SfxDeliverable } from '@aimuse/core';

describe('SFX paired loop clearing through the existing wire contract', () => {
  it('preserves explicit undefined keys through validation, clears both bounds and retains exact undo data', () => {
    const project = createProject('sfx'); const item: SfxDeliverable = { ...entityBase('sfx'), name: 'Loop', startTick: 0, endTick: 1920, variantCount: 3, tags: ['loop'], seamlessLoop: true, loopStartSample: 240, loopEndSample: 480, tailMilliseconds: 200, variation: { seed: 7, pitchRangeSemitones: 1, gainRangeDb: 1.5, timingRangeMilliseconds: 12 }, targetLufs: -16, namingTemplate: '{name}_{index}', exportFormat: 'wav' };
    project.sfxDeliverables[item.id] = item; validateProject(project); const before = structuredClone(project);
    const edit = validateTransaction({ id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Use full loop range', createdAt: nowIso(), operations: [{ kind: 'sfx-deliverable.update', deliverableId: item.id, changes: { loopStartSample: undefined, loopEndSample: undefined }, expectedRevision: item.revision }] });
    const operation = edit.operations[0] as Extract<ProjectOperation, { kind: 'sfx-deliverable.update' }>;
    expect(Object.keys(operation.changes).sort()).toEqual(['loopEndSample', 'loopStartSample']);
    const result = applyProjectTransaction(project, edit, { authenticatedActor: HUMAN_ACTOR }); const current = result.project.sfxDeliverables[item.id];
    expect(current.loopStartSample).toBeUndefined(); expect(current.loopEndSample).toBeUndefined(); expect(current).toMatchObject({ seamlessLoop: true, tailMilliseconds: 200, variation: item.variation, updatedBy: HUMAN_ACTOR.id });
    const saved = validateProject(JSON.parse(JSON.stringify(result.project))); expect(Object.hasOwn(saved.sfxDeliverables[item.id], 'loopStartSample')).toBe(false); expect(Object.hasOwn(saved.sfxDeliverables[item.id], 'loopEndSample')).toBe(false);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo full loop range', 'undo'); expect(undone.sfxDeliverables[item.id]).toMatchObject({ loopStartSample: 240, loopEndSample: 480, seamlessLoop: true }); expect(project).toEqual(before);
  });
});
