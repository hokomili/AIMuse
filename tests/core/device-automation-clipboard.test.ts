import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, validateTransaction, type Device } from '@aimuse/core';
import { entity, makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
import { automationClipboardFromSelection, automationClipboardTarget, automationPhraseFromClipboard, duplicateAutomationPhrase } from '../../src/renderer/automation-duplication';
import { automationNativeValue, automationParameter, guardAutomationDevice, makeDeviceAutomation } from '../../src/renderer/automation-parameter';
import { performAutomationCut, prepareAutomationCut } from '../../src/renderer/automation-cut';
import { parseAutomationClipboard, serializeAutomationClipboard } from '../../src/common/automation-clipboard';

function fixture(kind: NonNullable<Device['builtinKind']> = 'utility', parameterId = 'gain', bounds?: { min: number; max: number; value: number }, values = [0.5, 2 / 3]) {
  const empty = createProject('song', 'Device clipboard'); const added = makeBuiltinDevice(empty.trackOrder[0], kind);
  if (bounds) Object.assign(added.parameters[parameterId], bounds, { defaultValue: bounds.value });
  let project = applyProjectTransaction(empty, transaction(empty, 'Add device', [{ kind: 'device.add', device: added }])).project;
  const lane = makeDeviceAutomation(project, added.trackId, { kind: 'device', deviceId: added.id, parameterId });
  const points = values.map((value, i) => ({ ...entity('point'), tick: 123 + i * 654, value, curve: (['bezier', 'hold', 'linear'] as const)[i % 3], ...(i % 3 === 0 ? { tension: -0.75 } : {}) }));
  lane.points = Object.fromEntries(points.map(point => [point.id, point])); lane.pointOrder = points.map(point => point.id);
  project = applyProjectTransaction(project, transaction(project, 'Add lane', [{ kind: 'automation.lane.add', lane }])).project;
  return { project, lane: project.automationLanes[lane.id], device: project.devices[added.id] };
}
function copied(source: ReturnType<typeof fixture>) { return automationClipboardFromSelection(source.lane, source.lane.pointOrder, source.project); }

describe('device automation clipboard transfer', () => {
  it('transfers native gain values across projects/device types with fresh attribution, curve settings and atomic history', () => {
    const source = fixture(); const before = structuredClone(source.project); const text = serializeAutomationClipboard(copied(source));
    for (const id of [source.project.id, source.device.id, source.lane.id, ...source.lane.pointOrder]) expect(text).not.toContain(id);
    const target = fixture('sampler'); const parameter = automationParameter(target.project, target.lane.trackId, target.lane.target)!;
    const phrase = automationPhraseFromClipboard(parseAutomationClipboard(text), automationClipboardTarget(target.project, target.lane));
    expect(phrase.points.map(point => point.value)).toEqual([0.6, 0.8]); expect(phrase.points.map(point => automationNativeValue(parameter, point.value))).toEqual([-12, 0]);
    const inserted = duplicateAutomationPhrase(target.lane, phrase, '6001'); const edit = guardAutomationDevice(transaction(target.project, 'Paste', inserted.operations), parameter);
    const after = applyProjectTransaction(target.project, validateTransaction(edit)); const lane = after.project.automationLanes[target.lane.id];
    expect(lane.pointOrder).toHaveLength(4); expect(after.project.devices[target.device.id]).toEqual(target.device);
    inserted.points.forEach((point, i) => { expect(source.lane.points[point.id]).toBeUndefined(); expect(lane.points[point.id]).toMatchObject({ tick: 6001 + i * 654, value: [0.6, 0.8][i], curve: phrase.points[i].curve, createdBy: edit.actor.id }); });
    expect(lane.points[inserted.points[0].id].tension).toBe(-0.75); expect(source.project).toEqual(before);
    const undo = applyHistoryPatches(after.project, after.inversePatches, edit.actor, 'Undo paste', 'undo', after.patches); expect(undo.automationLanes[target.lane.id].pointOrder).toEqual(target.lane.pointOrder);
    const redo = applyHistoryPatches(undo, after.patches, edit.actor, 'Redo paste', 'redo', after.inversePatches); expect(redo.automationLanes[target.lane.id].pointOrder).toEqual(lane.pointOrder);
  });

  it('preserves exact normalized values for equal ranges and detaches captured metadata/points', () => {
    const source = fixture('delay', 'time', undefined, [0.123456789123, 1]); const payload = copied(source);
    const phrase = automationPhraseFromClipboard(payload, automationClipboardTarget(source.project, source.lane));
    expect(phrase.points.map(point => point.value)).toEqual([0.123456789123, 1]);
    if (payload.version !== 2) throw Error('Expected device phrase'); payload.parameter.min = 1; payload.points[0].value = 0;
    expect(phrase.points[0].value).toBe(0.123456789123); expect(source.device.parameters.time.min).toBe(0.001);
  });

  it('converts narrowed descriptors and fixed fractional values without rounding or clamping', () => {
    const source = fixture('utility', 'gain', { min: -12, max: 0, value: -6 }, [0, 0.25, 1]); const target = fixture();
    const phrase = automationPhraseFromClipboard(copied(source), automationClipboardTarget(target.project, target.lane));
    expect(phrase.points.map(point => -48 + point.value * 72)).toEqual([-12, -9, 0]);
    const fixed = fixture('utility', 'gain', { min: -0.1234567, max: -0.1234567, value: -0.1234567 }, [0, 1]);
    const toFixed = automationPhraseFromClipboard(copied(fixed), { deviceKind: 'soundfont', parameterId: 'gain', min: -0.1234567, max: -0.1234567 }); expect(toFixed.points.map(point => point.value)).toEqual([0, 1]);
    const fromFixed = automationPhraseFromClipboard(copied(fixed), automationClipboardTarget(target.project, target.lane));
    for (const point of fromFixed.points) expect(-48 + point.value * 72).toBeCloseTo(-0.1234567, 12);
    const zero = fixture('utility', 'gain', undefined, [2 / 3, 2 / 3]); expect(automationPhraseFromClipboard(copied(zero), { deviceKind: 'sampler', parameterId: 'gain', min: 0, max: 0 }).points.map(point => point.value)).toEqual([0, 0]);
  });

  it('rejects the whole phrase if any native point exceeds the destination range or the parameter differs', () => {
    const source = fixture('utility', 'gain', undefined, [0.5, 1]); const target = fixture('sampler'); const before = structuredClone(target.project);
    expect(() => automationPhraseFromClipboard(copied(source), automationClipboardTarget(target.project, target.lane))).toThrow(/exceed.*range/);
    expect(() => automationPhraseFromClipboard(copied(source), { deviceKind: 'saturator', parameterId: 'drive', min: 0, max: 36 })).toThrow(/same parameter/);
    expect(() => automationPhraseFromClipboard(copied(source), 'gainDb')).toThrow(/matching device/);
    expect(() => automationPhraseFromClipboard({ format: 'aimuse-automation', version: 1, ppq: 960, parameter: 'gainDb', points: [{ tick: 0, value: 0.5, curve: 'hold' }] }, automationClipboardTarget(target.project, target.lane))).toThrow(/volume lane/);
    expect(target.project).toEqual(before);
  });

  it.each([['sampler', 'subtractive-synth', 'attack'], ['compressor', 'limiter', 'release'], ['reverb', 'subtractive-synth', 'decay'], ['delay', 'chorus', 'mix']] as const)('transfers %s to %s %s controls in their native units', (from, to, id) => {
    const source = fixture(from, id, undefined, [0, 0.01]); const target = fixture(to, id); const descriptor = source.device.parameters[id];
    const points = automationPhraseFromClipboard(copied(source), automationClipboardTarget(target.project, target.lane)).points;
    const parameter = automationParameter(target.project, target.lane.trackId, target.lane.target)!;
    for (let i = 0; i < points.length; i++) expect(automationNativeValue(parameter, points[i].value)).toBeCloseTo(descriptor.min + [0, 0.01][i] * (descriptor.max - descriptor.min), 12);
  });

  it('rejects missing, disabled, unsupported, foreign and uninserted device controls before copy', () => {
    const source = fixture();
    for (const change of ['missing', 'disabled', 'unsupported', 'foreign', 'uninserted']) {
      const project = structuredClone(source.project);
      if (change === 'missing') delete project.devices[source.device.id];
      if (change === 'disabled') project.devices[source.device.id].parameters.gain.automatable = false;
      if (change === 'unsupported') project.devices[source.device.id].parameters.gain.max = 999;
      if (change === 'foreign') project.devices[source.device.id].trackId = project.trackOrder[1];
      if (change === 'uninserted') project.tracks[source.device.trackId].deviceIds = [];
      expect(() => automationClipboardFromSelection(source.lane, source.lane.pointOrder, project)).toThrow(/unavailable/);
    }
  });

  it('copies before Cut, carries the captured device revision and restores exact source IDs on undo', async () => {
    const source = fixture(); const plan = prepareAutomationCut(source.project, source.lane, source.lane.pointOrder); const order: string[] = [];
    let after!: ReturnType<typeof applyProjectTransaction>;
    const result = await performAutomationCut(plan, { write: async phrase => { order.push('copy'); expect(phrase.version).toBe(2); expect(after).toBeUndefined(); return { ok: true }; }, mayDelete: () => true, apply: async edit => { order.push('delete'); for (const op of edit.operations) expect(op).toHaveProperty('expectedDeviceRevision', source.device.revision); after = applyProjectTransaction(source.project, validateTransaction(edit)); return true; } });
    expect(result).toEqual({ status: 'cut' }); expect(order).toEqual(['copy', 'delete']); expect(after.project.automationLanes[source.lane.id].pointOrder).toEqual([]);
    const undo = applyHistoryPatches(after.project, after.inversePatches, plan.edit.actor, 'Undo Cut', 'undo', after.patches); expect(undo.automationLanes[source.lane.id].pointOrder).toEqual(source.lane.pointOrder);
    for (const id of source.lane.pointOrder) {
      const original = source.lane.points[id];
      expect(undo.automationLanes[source.lane.id].points[id]).toMatchObject({ ...original, revision: expect.any(Number), updatedAt: expect.any(String) }); expect(undo.automationLanes[source.lane.id].points[id].revision).toBeGreaterThan(original.revision);
    }
  });

  it('rejects stale device Cut after the asynchronous copy without partial deletion or retry', async () => {
    const source = fixture(); const plan = prepareAutomationCut(source.project, source.lane, source.lane.pointOrder); let current = source.project; let attempts = 0;
    const result = await performAutomationCut(plan, { write: async () => { current = applyProjectTransaction(current, transaction(current, 'Change device while copying', [{ kind: 'device.parameter.set', deviceId: source.device.id, parameterId: 'gain', value: -3, expectedRevision: source.device.revision }])).project; return { ok: true }; }, mayDelete: () => true, apply: async edit => { attempts++; current = applyProjectTransaction(current, edit).project; return true; } });
    expect(result).toMatchObject({ status: 'copied', reason: 'failed' }); expect(attempts).toBe(1); expect(current.automationLanes[source.lane.id]).toEqual(source.lane); expect(current.devices[source.device.id].parameters.gain.value).toBe(-3);
  });

  it('rejects a captured Paste after device changes while retaining every target point', () => {
    const source = fixture(); const target = fixture('sampler'); const parameter = automationParameter(target.project, target.lane.trackId, target.lane.target)!;
    const phrase = automationPhraseFromClipboard(copied(source), automationClipboardTarget(target.project, target.lane)); const inserted = duplicateAutomationPhrase(target.lane, phrase, '5000');
    const edit = guardAutomationDevice(transaction(target.project, 'Paste', inserted.operations), parameter);
    const changed = applyProjectTransaction(target.project, transaction(target.project, 'Change target', [{ kind: 'device.update', deviceId: target.device.id, changes: { bypassed: true }, expectedRevision: target.device.revision }])).project;
    const before = structuredClone(changed); expect(() => applyProjectTransaction(changed, validateTransaction(edit))).toThrow(/device changed/); expect(changed).toEqual(before);
  });
});
