import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, validateTransaction } from '@aimuse/core';
import { entity, makeTrackAutomation, transaction } from '../../src/renderer/editor-helpers';
import { automationClipboardFromSelection, automationPhraseFromClipboard, duplicateAutomationPhrase } from '../../src/renderer/automation-duplication';
import { parseAutomationClipboard, serializeAutomationClipboard } from '../../src/common/automation-clipboard';

function fixture(parameter: 'gainDb' | 'pan' = 'gainDb') {
  const empty = createProject('song', 'Clipboard automation'); const added = makeTrackAutomation(empty, empty.trackOrder[0], parameter);
  const points = [123, 777].map((tick, index) => ({ ...entity('automation-point'), tick, value: [0.2, 0.8][index], curve: (['hold', 'bezier'] as const)[index], ...(index ? { tension: -0.75 } : {}) }));
  added.points = Object.fromEntries(points.map(point => [point.id, point])); added.pointOrder = points.map(point => point.id);
  const project = applyProjectTransaction(empty, transaction(empty, 'Add lane', [{ kind: 'automation.lane.add', lane: added }])).project;
  return { project, lane: project.automationLanes[added.id] };
}

describe('automation phrase transfer', () => {
  it.each(['gainDb', 'pan'] as const)('copies %s to a different project with relative musical values, fresh attribution and atomic undo/redo', parameter => {
    const source = fixture(parameter); const sourceBefore = structuredClone(source.project); const text = serializeAutomationClipboard(automationClipboardFromSelection(source.lane, source.lane.pointOrder));
    for (const identity of [source.project.id, source.lane.id, ...source.lane.pointOrder]) expect(text).not.toContain(identity);
    const phrase = automationPhraseFromClipboard(parseAutomationClipboard(text), parameter); expect(phrase.points.map(point => point.tick)).toEqual([0, 654]);
    const target = fixture(parameter); const copied = duplicateAutomationPhrase(target.lane, phrase, '6001'); const edit = transaction(target.project, 'Paste automation points', copied.operations); edit.actor = { id: 'clipboard-recipient', kind: 'human', name: 'Recipient', color: '#123456' };
    const result = applyProjectTransaction(target.project, validateTransaction(edit)); const pasted = result.project.automationLanes[target.lane.id];
    expect(pasted.pointOrder).toHaveLength(4); for (const [index, point] of copied.points.entries()) {
      expect(pasted.points[point.id]).toMatchObject({ tick: [6001, 6655][index], value: [0.2, 0.8][index], curve: phrase.points[index].curve, createdBy: 'clipboard-recipient' });
      expect(source.lane.points[point.id]).toBeUndefined(); expect(target.lane.points[point.id]).toBeUndefined();
    }
    for (const id of target.lane.pointOrder) expect(pasted.points[id]).toEqual(target.lane.points[id]); expect(source.project).toEqual(sourceBefore);
    const undo = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo paste', 'undo', result.patches); expect(undo.automationLanes[target.lane.id].pointOrder).toEqual(target.lane.pointOrder);
    const redo = applyHistoryPatches(undo, result.patches, edit.actor, 'Redo paste', 'redo', result.inversePatches); for (const point of copied.points) expect(redo.automationLanes[target.lane.id].points[point.id]).toMatchObject({ tick: point.tick, value: point.value, curve: point.curve });
  });
  it('rejects cross-parameter pastes and malformed clipboard data before insertion', () => {
    const { lane } = fixture(); const copied = automationClipboardFromSelection(lane, lane.pointOrder);
    expect(() => automationPhraseFromClipboard(copied, 'pan')).toThrow(/only be pasted into a volume lane/);
    expect(() => automationPhraseFromClipboard({ ...copied, points: [{ ...copied.points[0], id: 'secret' }] }, 'gainDb')).toThrow();
    expect(() => automationClipboardFromSelection({ ...lane, target: { kind: 'device', deviceId: 'device', parameterId: 'mix' } }, lane.pointOrder)).toThrow(/unavailable/);
  });
  it('inserts into an empty lane and retains exact safe end ticks while rejecting overflow/collisions', () => {
    const { lane } = fixture(); const phrase = automationPhraseFromClipboard(automationClipboardFromSelection(lane, lane.pointOrder), 'gainDb');
    const empty = { ...lane, points: {}, pointOrder: [] }; const end = duplicateAutomationPhrase(empty, phrase, String(Number.MAX_SAFE_INTEGER - 654)); expect(end.points[1].tick).toBe(Number.MAX_SAFE_INTEGER);
    expect(() => duplicateAutomationPhrase(empty, phrase, String(Number.MAX_SAFE_INTEGER - 653))).toThrow(/Start tick/);
    expect(() => duplicateAutomationPhrase(lane, phrase, '123')).toThrow(/destination tick/);
  });
  it('preserves captured clipboard values and rejects an obsolete target revision atomically', () => {
    const { project, lane } = fixture(); const copied = automationClipboardFromSelection(lane, lane.pointOrder); const phrase = automationPhraseFromClipboard(copied, 'gainDb');
    const planned = duplicateAutomationPhrase(lane, phrase, '6001'); const newer = applyProjectTransaction(project, transaction(project, 'Bypass', [{ kind: 'automation.lane.update', laneId: lane.id, changes: { bypassed: true }, expectedRevision: lane.revision }])).project;
    const before = structuredClone(newer); expect(() => applyProjectTransaction(newer, transaction(newer, 'Stale paste', planned.operations))).toThrow(); expect(newer).toEqual(before);
    copied.points[0].value = 0.99; expect(phrase.points[0].value).toBe(0.2); const retry = duplicateAutomationPhrase(newer.automationLanes[lane.id], phrase, '6001'); expect(retry.operations[0].expectedRevision).toBe(newer.automationLanes[lane.id].revision);
  });
});
