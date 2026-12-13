import { describe, expect, it } from 'vitest';
import { HUMAN_ACTOR, applyHistoryPatches, applyProjectTransaction, createProject, validateProjectIntegrity, validateTransaction, type ProjectOperation } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';

const content = (value: unknown) => JSON.parse(JSON.stringify(value, (key, item) => ['revision', 'updatedAt', 'updatedBy'].includes(key) ? undefined : item));

function fixture() {
  const initial = createProject('song'); const trackId = initial.trackOrder[0]; const destinationId = initial.trackOrder[1];
  const a = makeBuiltinDevice(trackId, 'utility'); const b = makeBuiltinDevice(trackId, 'eq'); const c = makeBuiltinDevice(trackId, 'delay'); const other = makeBuiltinDevice(destinationId, 'utility');
  const project = applyProjectTransaction(initial, transaction(initial, 'Seed chains', [a, b, c, other].map(device => ({ kind: 'device.add', device })))).project;
  return { project, trackId, destinationId, a, b, c, other };
}

describe('captured device destination order', () => {
  it('rejects a stale same-chain index when a different device moved, rolling back preceding edits', () => {
    const h = fixture(); const captured = [...h.project.tracks[h.trackId].deviceIds];
    const project = applyProjectTransaction(h.project, transaction(h.project, 'Peer move', [{ kind: 'device.move', deviceId: h.c.id, trackId: h.trackId, index: 0, expectedRevision: 0 }])).project; const before = structuredClone(project); expect(project.devices[h.b.id].revision).toBe(0); expect(project.tracks[h.trackId].revision).toBe(0);
    const tx = transaction(project, 'Stale index', [{ kind: 'project.rename', name: 'Rollback' }, { kind: 'device.move', deviceId: h.b.id, trackId: h.trackId, index: 0, expectedRevision: 0, expectedDestinationOrder: captured }]);
    expect(() => applyProjectTransaction(project, validateTransaction(tx))).toThrow('Device destination order changed'); expect(project).toEqual(before);
    const current = applyProjectTransaction(project, transaction(project, 'Fresh move', [{ ...tx.operations[1], expectedDestinationOrder: [...project.tracks[h.trackId].deviceIds] } as ProjectOperation])).project; expect(current.tracks[h.trackId].deviceIds).toEqual([h.b.id, h.c.id, h.a.id]); validateProjectIntegrity(current);
  });
  it('rejects changed destination membership for a cross-track move and preserves inverse history', () => {
    const h = fixture(); const extra = makeBuiltinDevice(h.destinationId, 'eq'); const project = applyProjectTransaction(h.project, transaction(h.project, 'Peer add', [{ kind: 'device.add', device: extra }])).project; const before = structuredClone(project);
    const move: ProjectOperation = { kind: 'device.move', deviceId: h.b.id, trackId: h.destinationId, index: 1, expectedRevision: 0, expectedDestinationOrder: [h.other.id] };
    expect(() => applyProjectTransaction(project, transaction(project, 'Stale destination', [move]))).toThrow('Device destination order changed'); expect(project).toEqual(before);
    const result = applyProjectTransaction(project, transaction(project, 'Fresh destination', [{ ...move, expectedDestinationOrder: [h.other.id, extra.id] }])); expect(result.project.tracks[h.trackId].deviceIds).toEqual([h.a.id, h.c.id]); expect(result.project.tracks[h.destinationId]).toEqual({ ...project.tracks[h.destinationId], deviceIds: [h.other.id, h.b.id, extra.id] }); expect(result.project.devices[h.b.id]).toMatchObject({ trackId: h.destinationId, revision: 1 }); validateProjectIntegrity(result.project);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo move', 'undo'); expect(content(undone.tracks)).toEqual(content(project.tracks)); expect(content(undone.devices)).toEqual(content(project.devices)); validateProjectIntegrity(undone);
  });
  it('rejects stale instrument creation atomically without bypassing the existing instrument', () => {
    const initial = createProject('song'); const trackId = initial.trackOrder[0]; const original = makeBuiltinDevice(trackId, 'subtractive-synth'); const proposed = makeBuiltinDevice(trackId, 'soundfont'); const effect = makeBuiltinDevice(trackId, 'utility');
    const project = applyProjectTransaction(initial, transaction(initial, 'Peer effect', [{ kind: 'device.add', device: original }, { kind: 'device.add', device: effect }])).project; const before = structuredClone(project);
    const tx = transaction(project, 'Replace stale chain', [{ kind: 'device.update', deviceId: original.id, changes: { bypassed: true }, expectedRevision: 0 }, { kind: 'device.add', device: proposed, index: 0, expectedDestinationOrder: [original.id] }]);
    expect(() => applyProjectTransaction(project, tx)).toThrow('Device destination order changed'); expect(project).toEqual(before); expect(project.devices[proposed.id]).toBeUndefined(); expect(project.devices[original.id].bypassed).toBe(false);
  });
  it('reads the chain sequentially before removal and restores guarded compound additions and moves', () => {
    const h = fixture(); const added = makeBuiltinDevice(h.trackId, 'reverb'); const order = [...h.project.tracks[h.trackId].deviceIds]; const add: ProjectOperation = { kind: 'device.add', device: added, index: 1, expectedDestinationOrder: order }; const move: ProjectOperation = { kind: 'device.move', deviceId: h.c.id, trackId: h.trackId, index: 0, expectedRevision: 0, expectedDestinationOrder: order }; const before = structuredClone(h.project);
    expect(() => applyProjectTransaction(h.project, transaction(h.project, 'Stale second read', [add, move]))).toThrow('Device destination order changed'); expect(h.project).toEqual(before);
    const result = applyProjectTransaction(h.project, validateTransaction(transaction(h.project, 'Current second read', [add, { ...move, expectedDestinationOrder: [h.a.id, added.id, h.b.id, h.c.id] }]))); expect(result.project.tracks[h.trackId].deviceIds).toEqual([h.c.id, h.a.id, added.id, h.b.id]); validateProjectIntegrity(result.project);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo compound', 'undo'); expect(content(undone.tracks)).toEqual(content(h.project.tracks)); expect(content(undone.devices)).toEqual(content(h.project.devices)); validateProjectIntegrity(undone);
  });
  it('accepts unchanged chain reads after independent metadata edits and keeps unguarded authoring available', () => {
    const h = fixture(); const project = applyProjectTransaction(h.project, transaction(h.project, 'Peer mix and parameter', [{ kind: 'track.update', trackId: h.trackId, changes: { pan: 0.5 }, expectedRevision: 0 }, { kind: 'device.parameter.set', deviceId: h.a.id, parameterId: 'gain', value: -6, expectedRevision: 0 }])).project; const added = makeBuiltinDevice(h.trackId, 'reverb');
    const result = applyProjectTransaction(project, transaction(project, 'Same chain', [{ kind: 'device.add', device: added, expectedDestinationOrder: [...h.project.tracks[h.trackId].deviceIds] }])); expect(result.project.tracks[h.trackId].deviceIds.at(-1)).toBe(added.id); expect(result.project.devices[h.a.id]).toEqual(project.devices[h.a.id]);
    expect(applyProjectTransaction(result.project, transaction(result.project, 'Explicit unguarded move', [{ kind: 'device.move', deviceId: added.id, trackId: h.trackId, index: 0 }])).project.tracks[h.trackId].deviceIds[0]).toBe(added.id);
  });
  it.each(['device.add', 'device.move'] as const)('requires bounded unique IDs in schemas and direct reducers for %s', kind => {
    const h = fixture(); const device = makeBuiltinDevice(h.trackId, 'reverb');
    for (const value of [null, 'order', [1], [''], ['x'.repeat(241)], [h.a.id, h.a.id], Array.from({ length: 100_001 }, (_, index) => 'id-' + index)]) {
      const operation = (kind === 'device.add' ? { kind, device, expectedDestinationOrder: value } : { kind, deviceId: h.b.id, trackId: h.trackId, index: 0, expectedDestinationOrder: value }) as unknown as ProjectOperation; const tx = transaction(h.project, 'Invalid chain read', [operation]); expect(() => validateTransaction(tx)).toThrow(); expect(() => applyProjectTransaction(h.project, tx)).toThrow('Expected device destination order must');
    }
  });
});
