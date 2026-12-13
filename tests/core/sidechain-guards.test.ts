import { describe, expect, it } from 'vitest';
import { HUMAN_ACTOR, applyHistoryPatches, applyProjectTransaction, createProject, createTrack, entityBase, validateTransaction } from '@aimuse/core';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';

function fixture() {
  const project = createProject('song'); const device = makeBuiltinDevice(project.trackOrder[0], 'compressor'); project.devices[device.id] = device; project.tracks[device.trackId].deviceIds.push(device.id);
  const source = createTrack('audio', 'Key', '#abc'); project.tracks[source.id] = source; project.trackOrder.push(source.id);
  const route = { ...entityBase('sidechain'), sourceTrackId: source.id, destinationDeviceId: device.id, busIndex: 0, enabled: true }; project.sidechains[route.id] = route; return { project, device, source, route };
}

describe('canonical sidechain read and entity guards', () => {
  it('rejects a guarded upsert of a deleted route without recreating it or committing other operations', () => {
    const { project, route } = fixture(); const removed = applyProjectTransaction(project, transaction(project, 'Remove key', [{ kind: 'sidechain.delete', routeId: route.id, expectedRevision: 0 }])).project; const before = structuredClone(removed);
    expect(() => applyProjectTransaction(removed, validateTransaction(transaction(removed, 'Stale key', [{ kind: 'project.rename', name: 'Rollback' }, { kind: 'sidechain.upsert', route, expectedRevision: 0 }])))).toThrow('Sidechain no longer exists'); expect(removed).toEqual(before);
    expect(applyProjectTransaction(removed, transaction(removed, 'Deliberately add key', [{ kind: 'sidechain.upsert', route }])).project.sidechains[route.id]).toMatchObject({ revision: 0 });
  });
  it.each(['device', 'source', 'delete'] as const)('rejects a stale %s read atomically', kind => {
    const { project, device, source, route } = fixture();
    const changed = applyProjectTransaction(project, transaction(project, 'Peer edit', [kind === 'source' ? { kind: 'track.update', trackId: source.id, changes: { gainDb: -9 }, expectedRevision: 0 } : { kind: 'device.update', deviceId: device.id, changes: { bypassed: true }, expectedRevision: 0 }])).project;
    const before = structuredClone(changed);
    const op = kind === 'delete' ? { kind: 'sidechain.delete' as const, routeId: route.id, expectedRevision: 0, expectedDeviceRevision: 0 } : { kind: 'sidechain.upsert' as const, route: { ...route, enabled: false }, expectedRevision: 0, expectedDeviceRevision: 0, expectedSourceTrackRevision: 0 };
    expect(() => applyProjectTransaction(changed, validateTransaction(transaction(changed, 'Stale key', [{ kind: 'project.rename', name: 'Rollback' }, op])))).toThrow(kind === 'source' ? 'Sidechain source track changed' : 'Sidechain device changed'); expect(changed).toEqual(before);
  });
  it('validates reads without touching their revisions and preserves unsupported route metadata and inverse history', () => {
    const { project, device, source, route } = fixture(); const stored = { ...route, busIndex: 3 };
    project.sidechains[route.id] = stored;
    const committed = applyProjectTransaction(project, validateTransaction(transaction(project, 'Disable stored key', [{ kind: 'sidechain.upsert', route: { ...stored, enabled: false }, expectedRevision: 0, expectedDeviceRevision: 0, expectedSourceTrackRevision: 0 }])));
    expect(committed.project.sidechains[route.id]).toMatchObject({ busIndex: 3, enabled: false, revision: 1, createdAt: route.createdAt }); expect(committed.project.devices[device.id]).toEqual(device); expect(committed.project.tracks[source.id]).toEqual(source);
    const undone = applyHistoryPatches(committed.project, committed.inversePatches, HUMAN_ACTOR, 'Undo key', 'undo'); expect(undone.sidechains[route.id]).toMatchObject({ busIndex: 3, enabled: true });
    const removed = applyProjectTransaction(committed.project, validateTransaction(transaction(committed.project, 'Remove key', [{ kind: 'sidechain.delete', routeId: route.id, expectedRevision: 1, expectedDeviceRevision: 0 }]))); expect(removed.project.sidechains[route.id]).toBeUndefined();
  });
  it.each(['expectedDeviceRevision', 'expectedSourceTrackRevision'] as const)('requires safe nonnegative %s in schemas and direct reducers', field => {
    const { project, route } = fixture();
    for (const value of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      const tx = transaction(project, 'Invalid read', [{ kind: 'sidechain.upsert', route, [field]: value }]);
      expect(() => validateTransaction(tx)).toThrow(); expect(() => applyProjectTransaction(project, tx)).toThrow('nonnegative safe integer');
    }
    const deletion = transaction(project, 'Invalid delete read', [{ kind: 'sidechain.delete', routeId: route.id, expectedDeviceRevision: -1 }]); expect(() => validateTransaction(deletion)).toThrow(); expect(() => applyProjectTransaction(project, deletion)).toThrow('nonnegative safe integer');
  });
  it('guards current destination ownership and rejects stale route revisions independently of read guards', () => {
    const { project, device, route } = fixture(); project.tracks[device.trackId].deviceIds = [];
    expect(() => applyProjectTransaction(project, transaction(project, 'Moved device', [{ kind: 'sidechain.upsert', route, expectedDeviceRevision: 0 }]))).toThrow('no longer belongs');
    project.tracks[device.trackId].deviceIds.push(device.id); project.sidechains[route.id].revision = 1;
    expect(() => applyProjectTransaction(project, transaction(project, 'Stale route', [{ kind: 'sidechain.upsert', route, expectedRevision: 0, expectedDeviceRevision: 0, expectedSourceTrackRevision: 0 }]))).toThrow('Sidechain changed');
  });
});
