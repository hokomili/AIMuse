import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, validateTransaction, type AutomationLane, type ProjectOperation } from '@aimuse/core';
import { entity, makeBuiltinDevice, makeTrackAutomation, transaction } from '../../src/renderer/editor-helpers';

function fixture() {
  const empty = createProject('song', 'Device revision guard'); const device = makeBuiltinDevice(empty.trackOrder[0], 'utility');
  const project = applyProjectTransaction(empty, transaction(empty, 'Add Utility', [{ kind: 'device.add', device }])).project;
  const point = { ...entity('point'), tick: 0, value: 0.5, curve: 'linear' as const };
  const lane: AutomationLane = { ...entity('lane'), trackId: device.trackId, target: { kind: 'device', deviceId: device.id, parameterId: 'gain' }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true };
  return { project, device: project.devices[device.id], lane, point };
}
function withLane() {
  const source = fixture(); const project = applyProjectTransaction(source.project, transaction(source.project, 'Add lane', [{ kind: 'automation.lane.add', lane: source.lane, expectedDeviceRevision: source.device.revision }])).project;
  return { ...source, project, lane: project.automationLanes[source.lane.id] };
}

describe('automation device revision preconditions', () => {
  it('guards lane creation and point batches without changing the device or its history', () => {
    const { project, lane, device, point } = withLane(); const other = { ...entity('point'), tick: 960, value: 0.75, curve: 'hold' as const };
    const edit = transaction(project, 'Edit guarded points', [
      { kind: 'automation.point.upsert', laneId: lane.id, point: { ...point, value: 0.25 }, expectedRevision: lane.revision, expectedDeviceRevision: device.revision },
      { kind: 'automation.point.upsert', laneId: lane.id, point: other, expectedRevision: lane.revision + 1, expectedDeviceRevision: device.revision },
    ]);
    const result = applyProjectTransaction(project, validateTransaction(edit)); expect(result.project.devices[device.id]).toEqual(device); expect(result.project.automationLanes[lane.id].points[point.id].value).toBe(0.25);
    expect(result.patches.some(patch => patch.path[0] === 'devices')).toBe(false);
    const undo = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo points', 'undo', result.patches); expect(undo.devices[device.id]).toEqual(device); expect(undo.automationLanes[lane.id].points[point.id].value).toBe(0.5);
    const redo = applyHistoryPatches(undo, result.patches, edit.actor, 'Redo points', 'redo', result.inversePatches); expect(redo.devices[device.id]).toEqual(device); expect(redo.automationLanes[lane.id].pointOrder).toContain(other.id);
  });

  it('keeps per-point history and stable ties across insert, delete and reinsert in a single lane', () => {
    const { project, lane, device, point } = withLane();
    const other = { ...entity('point'), tick: 0, value: 0.75, curve: 'hold' as const };
    const edit = transaction(project, 'Replace selected points', [
      { kind: 'automation.point.upsert', laneId: lane.id, point: other, expectedRevision: lane.revision, expectedDeviceRevision: device.revision },
      { kind: 'automation.point.delete', laneId: lane.id, pointId: point.id, expectedRevision: lane.revision + 1 },
      { kind: 'automation.point.upsert', laneId: lane.id, point: { ...point, value: 0.4 }, expectedRevision: lane.revision + 2 },
    ]);
    const result = applyProjectTransaction(project, edit);
    const changed = result.project.automationLanes[lane.id];
    expect(changed.pointOrder).toEqual([other.id, point.id]);
    expect(Object.keys(changed.points)).toEqual([other.id, point.id]);
    expect(changed.revision).toBe(lane.revision + 3);
    expect(result.patches.filter(p => p.path[0] === 'automationLanes').every(p => p.path.length >= 3)).toBe(true);
    expect(result.patches.some(p => p.path[2] === 'points' && p.path[3] === other.id)).toBe(true);
    const rollback = applyHistoryPatches(result.project, result.inversePatches, edit.actor, 'Undo', 'undo', result.patches);
    expect(rollback.automationLanes[lane.id].pointOrder).toEqual([point.id]);
    expect(rollback.automationLanes[lane.id].points[point.id].value).toBe(0.5);
    expect(lane.pointOrder).toEqual([point.id]);
  });

  it('rejects a stale second edit at the original index without applying the first', () => {
    const { project, lane, point } = withLane();
    const before = structuredClone(project);
    const edit = transaction(project, 'Stale edit', [
      { kind: 'automation.point.upsert', laneId: lane.id, point: { ...point, value: 0.2 }, expectedRevision: lane.revision },
      { kind: 'automation.point.delete', laneId: lane.id, pointId: point.id, expectedRevision: lane.revision },
    ]);
    expect(() => applyProjectTransaction(project, edit)).toThrow(expect.objectContaining({
      conflict: expect.objectContaining({ operationIndex: 1, actualRevision: lane.revision + 1 }),
    }));
    expect(project).toEqual(before);
  });

  it.each(['automation.lane.add', 'automation.point.upsert', 'automation.point.delete'] as const)('rejects %s after the captured device changes, preserving the full project', kind => {
    const source = kind === 'automation.lane.add' ? fixture() : withLane(); const { project, device, lane, point } = source;
    const changed = applyProjectTransaction(project, transaction(project, 'Concurrent device edit', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'gain', value: -3, expectedRevision: device.revision }])).project;
    const operation: ProjectOperation = kind === 'automation.lane.add' ? { kind, lane, expectedDeviceRevision: device.revision } : kind === 'automation.point.upsert' ? { kind, laneId: lane.id, point: { ...point, value: 0.75 }, expectedRevision: lane.revision, expectedDeviceRevision: device.revision } : { kind, laneId: lane.id, pointId: point.id, expectedRevision: lane.revision, expectedDeviceRevision: device.revision };
    const before = structuredClone(changed); expect(() => applyProjectTransaction(changed, validateTransaction(transaction(changed, 'Stale automation', [{ kind: 'project.rename', name: 'Should roll back' }, operation])))).toThrow('Automation device changed'); expect(changed).toEqual(before);
    const retried = { ...operation, expectedDeviceRevision: changed.devices[device.id].revision }; const after = applyProjectTransaction(changed, transaction(changed, 'Fresh automation', [retried])).project; expect(after.devices[device.id]).toEqual(changed.devices[device.id]);
  });

  it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '0', null])('rejects malformed device guard %s in schemas and direct reducers', revision => {
    const { project, lane } = fixture(); const edit = transaction(project, 'Invalid guard', [{ kind: 'automation.lane.add', lane, expectedDeviceRevision: revision as number }]);
    expect(() => validateTransaction(edit)).toThrow(); expect(() => applyProjectTransaction(project, edit)).toThrow(/device revision/);
  });

  it('requires a device lane and a present same-track inserted device when a guard is supplied', () => {
    const { project, lane, device } = fixture(); const trackLane = makeTrackAutomation(project, device.trackId, 'gainDb');
    expect(() => applyProjectTransaction(project, transaction(project, 'Bad target', [{ kind: 'automation.lane.add', lane: trackLane, expectedDeviceRevision: 0 }]))).toThrow('requires a device automation lane');
    for (const issue of ['missing', 'foreign', 'unlisted']) {
      const changed = structuredClone(project); if (issue === 'missing') delete changed.devices[device.id]; else if (issue === 'foreign') changed.devices[device.id].trackId = project.trackOrder[1]; else changed.tracks[device.trackId].deviceIds = [];
      expect(() => applyProjectTransaction(changed, transaction(changed, 'Missing owner', [{ kind: 'automation.lane.add', lane, expectedDeviceRevision: 0 }]))).toThrow();
    }
  });

  it('keeps omitted guards compatible and checks each guard against its operation position', () => {
    const { project, lane, device, point } = withLane();
    const change: ProjectOperation = { kind: 'device.parameter.set', deviceId: device.id, parameterId: 'gain', value: -3, expectedRevision: device.revision };
    const write: ProjectOperation = { kind: 'automation.point.upsert', laneId: lane.id, point: { ...point, value: 0.75 }, expectedRevision: lane.revision, expectedDeviceRevision: device.revision };
    expect(() => applyProjectTransaction(project, transaction(project, 'Changed earlier in batch', [change, write]))).toThrow('Automation device changed');
    const after = applyProjectTransaction(project, transaction(project, 'Explicit new revision', [change, { ...write, expectedDeviceRevision: device.revision + 1 }])).project; expect(after.automationLanes[lane.id].points[point.id].value).toBe(0.75);
    const legacy = { ...write }; delete legacy.expectedDeviceRevision; expect(() => applyProjectTransaction(project, transaction(project, 'Legacy unguarded', [change, legacy]))).not.toThrow();
  });
});
