import { describe, expect, it } from 'vitest';
import { HUMAN_ACTOR, applyHistoryPatches, applyProjectTransaction, createProject, createTrack, validateProjectIntegrity, validateTransaction, type ProjectOperation } from '@aimuse/core';
import { makeBuiltinDevice, makeMidiClip, transaction } from '../../src/renderer/editor-helpers';

describe('captured track creation order', () => {
  it('rejects a stale root position atomically without installing preceding edits or proposed content', () => {
    const initial = createProject('song'); const captured = [...initial.trackOrder]; const master = initial.trackOrder[1]; const track = createTrack('instrument', 'New', '#abc'); const device = makeBuiltinDevice(track.id, 'soundfont'); const clip = makeMidiClip(track.id, 0);
    const project = applyProjectTransaction(initial, transaction(initial, 'Peer root reorder', [{ kind: 'track.move', trackId: master, index: 0, expectedRevision: 0 }])).project; const before = structuredClone(project);
    const operations: ProjectOperation[] = [{ kind: 'project.rename', name: 'Rollback' }, { kind: 'track.add', track, index: 1, expectedDestinationOrder: captured }, { kind: 'device.add', device }, { kind: 'clip.add', clip }];
    expect(() => applyProjectTransaction(project, transaction(project, 'Stale compound', operations))).toThrow('Track destination order changed'); expect(project).toEqual(before); expect(project.tracks[track.id]).toBeUndefined(); expect(project.devices[device.id]).toBeUndefined(); expect(project.clips[clip.id]).toBeUndefined();
  });
  it('detects changed folder membership without relying on its revision and accepts a fresh append', () => {
    const initial = createProject('song'); const folder = createTrack('folder', 'Folder', '#abc'); const sibling = createTrack('audio', 'Peer', '#abc'); const track = createTrack('audio', 'New', '#abc');
    const project = applyProjectTransaction(initial, transaction(initial, 'Peer folder membership', [{ kind: 'track.add', track: folder }, { kind: 'track.add', track: sibling, parentId: folder.id }])).project; const before = structuredClone(project); expect(project.tracks[folder.id].revision).toBe(0);
    const add: ProjectOperation = { kind: 'track.add', track, parentId: folder.id, index: 1, expectedDestinationOrder: [] }; expect(() => applyProjectTransaction(project, validateTransaction(transaction(project, 'Stale folder add', [add])))).toThrow('Track destination order changed'); expect(project).toEqual(before);
    const current = applyProjectTransaction(project, validateTransaction(transaction(project, 'Fresh folder add', [{ ...add, expectedDestinationOrder: [sibling.id] }]))).project; expect(current.tracks[folder.id]).toEqual({ ...project.tracks[folder.id], childTrackIds: [sibling.id, track.id] }); expect(current.tracks[track.id]).toMatchObject({ parentId: folder.id, revision: 0 }); validateProjectIntegrity(current);
  });
  it('keeps a guarded instrument/device/clip transaction and its inverse history atomic', () => {
    const project = createProject('song'); const track = createTrack('instrument', 'New', '#abc'); const device = makeBuiltinDevice(track.id, 'soundfont'); const clip = makeMidiClip(track.id, 0);
    const result = applyProjectTransaction(project, validateTransaction(transaction(project, 'New compound', [{ kind: 'track.add', track, index: 1, expectedDestinationOrder: [...project.trackOrder] }, { kind: 'device.add', device }, { kind: 'clip.add', clip }]))); expect(result.project.trackOrder).toEqual([project.trackOrder[0], track.id, project.trackOrder[1]]); expect(result.project.tracks[track.id]).toMatchObject({ clipIds: [clip.id], deviceIds: [device.id] }); validateProjectIntegrity(result.project);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo compound', 'undo'); expect(undone.trackOrder).toEqual(project.trackOrder); expect(undone.tracks[track.id]).toBeUndefined(); expect(undone.devices[device.id]).toBeUndefined(); expect(undone.clips[clip.id]).toBeUndefined(); validateProjectIntegrity(undone);
  });
  it('reads each preceding destination change while preserving unguarded authoring', () => {
    const project = createProject('song'); const a = createTrack('audio', 'A', '#abc'); const b = createTrack('audio', 'B', '#abc'); const first: ProjectOperation = { kind: 'track.add', track: a, index: 1, expectedDestinationOrder: [...project.trackOrder] }; const second: ProjectOperation = { kind: 'track.add', track: b, index: 2, expectedDestinationOrder: [...project.trackOrder] }; const before = structuredClone(project);
    expect(() => applyProjectTransaction(project, transaction(project, 'Wrong second read', [first, second]))).toThrow('Track destination order changed'); expect(project).toEqual(before); const result = applyProjectTransaction(project, transaction(project, 'Fresh second read', [first, { ...second, expectedDestinationOrder: [project.trackOrder[0], a.id, project.trackOrder[1]] }])).project; expect(result.trackOrder).toEqual([project.trackOrder[0], a.id, b.id, project.trackOrder[1]]);
    const c = createTrack('audio', 'C', '#abc'); expect(applyProjectTransaction(result, transaction(result, 'Explicit unguarded add', [{ kind: 'track.add', track: c }])).project.trackOrder.at(-1)).toBe(c.id);
  });
  it('requires the same bounded unique destination ID list in schemas and direct reducers', () => {
    const project = createProject('song'); const track = createTrack('audio', 'New', '#abc');
    for (const value of [null, 'order', [1], [''], ['x'.repeat(241)], [project.trackOrder[0], project.trackOrder[0]], Array.from({ length: 100_001 }, (_, index) => 'id-' + index)]) {
      const operation = { kind: 'track.add', track, expectedDestinationOrder: value } as unknown as ProjectOperation; const tx = transaction(project, 'Invalid destination read', [operation]); expect(() => validateTransaction(tx)).toThrow(); expect(() => applyProjectTransaction(project, tx)).toThrow('Expected track destination order must');
    }
  });
});
