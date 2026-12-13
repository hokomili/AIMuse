import { describe, expect, it } from 'vitest';
import { HUMAN_ACTOR, applyHistoryPatches, applyProjectTransaction, createProject, createTrack, validateProjectIntegrity, validateTransaction, type ProjectOperation } from '@aimuse/core';
import { transaction } from '../../src/renderer/editor-helpers';

function fixture() {
  const initial = createProject('song'); const folder = createTrack('folder', 'Band', '#abc'); const empty = createTrack('folder', 'Empty', '#abc'); const a = createTrack('audio', 'A', '#abc'); const b = createTrack('aux', 'B', '#abc');
  const project = applyProjectTransaction(initial, transaction(initial, 'Hierarchy fixture', [
    { kind: 'track.add', track: folder }, { kind: 'track.add', track: empty },
    { kind: 'track.add', track: a, parentId: folder.id }, { kind: 'track.add', track: b, parentId: folder.id },
  ])).project;
  return { project, folder, empty, a, b };
}

describe('captured track destination order', () => {
  it('rejects stale sibling order even when source and parent revisions are unchanged, then accepts a fresh retry', () => {
    const { project, folder, a, b } = fixture(); const order = [...project.tracks[folder.id].childTrackIds];
    const changed = applyProjectTransaction(project, transaction(project, 'Peer reorder', [{ kind: 'track.move', trackId: b.id, parentId: folder.id, index: 0, expectedRevision: 0 }])).project;
    expect(changed.tracks[a.id].revision).toBe(0); expect(changed.tracks[folder.id].revision).toBe(0); const before = structuredClone(changed);
    const move: ProjectOperation = { kind: 'track.move', trackId: a.id, parentId: folder.id, index: 0, expectedRevision: 0, expectedDestinationOrder: order };
    expect(() => applyProjectTransaction(changed, transaction(changed, 'Stale siblings', [{ kind: 'project.rename', name: 'Rollback' }, move]))).toThrow('Track destination order changed'); expect(changed).toEqual(before);
    const result = applyProjectTransaction(changed, validateTransaction(transaction(changed, 'Fresh siblings', [{ ...move, expectedDestinationOrder: [...changed.tracks[folder.id].childTrackIds] }])));
    expect(result.project.tracks[folder.id].childTrackIds).toEqual([a.id, b.id]); expect(result.project.tracks[a.id].revision).toBe(1); expect(result.project.tracks[b.id]).toEqual(changed.tracks[b.id]);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo siblings', 'undo'); expect(undone.tracks[folder.id].childTrackIds).toEqual([b.id, a.id]); validateProjectIntegrity(undone);
  });
  it('guards root destinations atomically while keeping deliberately unguarded moves available', () => {
    const { project, folder, a } = fixture(); const extra = createTrack('audio', 'Extra', '#abc'); const changed = applyProjectTransaction(project, transaction(project, 'Peer root', [{ kind: 'track.add', track: extra, index: 0 }])).project; const before = structuredClone(changed);
    const move: ProjectOperation = { kind: 'track.move', trackId: a.id, index: project.trackOrder.length, expectedRevision: 0, expectedDestinationOrder: [...project.trackOrder] };
    expect(() => applyProjectTransaction(changed, validateTransaction(transaction(changed, 'Stale root', [move])))).toThrow('Track destination order changed'); expect(changed).toEqual(before);
    const unguarded = { ...move }; delete unguarded.expectedDestinationOrder; const result = applyProjectTransaction(changed, transaction(changed, 'Explicit root move', [unguarded])).project;
    expect(result.tracks[a.id].parentId).toBeUndefined(); expect(result.tracks[folder.id].childTrackIds).not.toContain(a.id); expect(result.trackOrder).toContain(a.id); validateProjectIntegrity(result);
  });
  it('accepts an empty folder destination without altering child content, routes or folder metadata', () => {
    const { project, empty, a } = fixture(); const original = structuredClone(project.tracks[a.id]);
    const result = applyProjectTransaction(project, validateTransaction(transaction(project, 'Move into empty folder', [{ kind: 'track.move', trackId: a.id, parentId: empty.id, index: 0, expectedRevision: 0, expectedDestinationOrder: [] }]))).project;
    expect(result.tracks[empty.id]).toEqual({ ...project.tracks[empty.id], childTrackIds: [a.id] }); expect(result.tracks[a.id]).toMatchObject({ ...original, parentId: empty.id, revision: 1, updatedAt: result.tracks[a.id].updatedAt }); validateProjectIntegrity(result);
  });
  it('compares membership rather than unrelated destination metadata', () => {
    const { project, folder, a, b } = fixture(); const changed = applyProjectTransaction(project, transaction(project, 'Peer folder name', [{ kind: 'track.update', trackId: folder.id, changes: { name: 'Renamed', collapsed: true }, expectedRevision: 0 }])).project;
    const result = applyProjectTransaction(changed, transaction(changed, 'Reorder in renamed folder', [{ kind: 'track.move', trackId: a.id, parentId: folder.id, index: 1, expectedRevision: 0, expectedDestinationOrder: [a.id, b.id] }])).project;
    expect(result.tracks[folder.id]).toEqual({ ...changed.tracks[folder.id], childTrackIds: [b.id, a.id] }); expect(result.trackOrder).toEqual(changed.trackOrder);
  });
  it('checks each destination against preceding operations and rolls back an inconsistent compound edit', () => {
    const { project, folder, a, b } = fixture(); const first: ProjectOperation = { kind: 'track.move', trackId: a.id, parentId: folder.id, index: 1, expectedRevision: 0, expectedDestinationOrder: [a.id, b.id] }; const second: ProjectOperation = { kind: 'track.move', trackId: b.id, parentId: folder.id, index: 1, expectedRevision: 0, expectedDestinationOrder: [a.id, b.id] }; const before = structuredClone(project);
    expect(() => applyProjectTransaction(project, transaction(project, 'Inconsistent compound move', [first, second]))).toThrow('Track destination order changed'); expect(project).toEqual(before);
    const result = applyProjectTransaction(project, transaction(project, 'Consistent compound move', [first, { ...second, expectedDestinationOrder: [b.id, a.id] }])).project; expect(result.tracks[folder.id].childTrackIds).toEqual([a.id, b.id]); expect(result.tracks[a.id].revision).toBe(1); expect(result.tracks[b.id].revision).toBe(1);
  });
  it('requires a bounded unique list of valid IDs in wire schemas and direct reducers', () => {
    const { project, folder, a } = fixture();
    for (const value of [null, 'order', [1], [''], ['x'.repeat(241)], [a.id, a.id], Array.from({ length: 100_001 }, (_, index) => 'id-' + index)]) {
      const move = { kind: 'track.move', trackId: a.id, parentId: folder.id, index: 0, expectedDestinationOrder: value } as unknown as ProjectOperation; const tx = transaction(project, 'Invalid order', [move]);
      expect(() => validateTransaction(tx)).toThrow(); expect(() => applyProjectTransaction(project, tx)).toThrow('Expected track destination order must');
    }
  });
});
