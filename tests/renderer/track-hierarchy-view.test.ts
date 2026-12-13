import { describe, expect, it } from 'vitest';
import { applyProjectTransaction, createProject, createTrack, validateProjectIntegrity } from '@aimuse/core';
import { availableTrackParents, rootTrackInsertion, trackHierarchyRows, trackHierarchyLayout } from '../../src/renderer/track-hierarchy';
import { transaction } from '../../src/renderer/editor-helpers';

function fixture() {
  const project = createProject('song'); const folder = createTrack('folder', 'Group', '#abc'); const nested = createTrack('folder', 'Nested', '#abc'); const child = createTrack('instrument', 'Child', '#abc'); const next = createTrack('aux', 'Next', '#abc');
  folder.childTrackIds = [nested.id, next.id]; nested.parentId = next.parentId = folder.id; nested.childTrackIds = [child.id]; child.parentId = nested.id;
  for (const track of [next, child, nested, folder]) project.tracks[track.id] = track; project.trackOrder.push(folder.id); validateProjectIntegrity(project); return { project, folder, nested, child, next };
}

describe('canonical hierarchy presentation', () => {
  it('captures root placement before the actual Master without sorting or changing hierarchy', () => {
    const { project } = fixture(); const before = structuredClone(project); const capture = rootTrackInsertion(project); expect(capture).toEqual({ index: 1, expectedDestinationOrder: [...project.trackOrder] }); expect(project).toEqual(before); capture.expectedDestinationOrder.reverse(); expect(project).toEqual(before);
    const master = project.trackOrder[1]; const changed = applyProjectTransaction(project, transaction(project, 'Move Master first', [{ kind: 'track.move', trackId: master, index: 0, expectedRevision: 0 }])).project; const track = createTrack('audio', 'New', '#abc'); const added = applyProjectTransaction(changed, transaction(changed, 'Add before Master', [{ kind: 'track.add', track, ...rootTrackInsertion(changed) }])).project; expect(added.trackOrder).toEqual([track.id, ...changed.trackOrder]); expect(added.tracks[master]).toEqual(changed.tracks[master]);
    const absent = structuredClone(project); absent.trackOrder = absent.trackOrder.filter(id => id !== master); delete absent.tracks[master]; expect(rootTrackInsertion(absent)).toEqual({ index: absent.trackOrder.length, expectedDestinationOrder: [...absent.trackOrder] });
  });
  it('keeps depth, root and child order while collapsing only the selected folder subtree', () => {
    const { project, folder, nested, child, next } = fixture(); const ids = () => trackHierarchyRows(project, true).map(row => [row.track.id, row.depth]); const roots = project.trackOrder.slice(0, 2).map(id => [id, 0]);
    expect(ids()).toEqual([...roots, [folder.id, 0], [nested.id, 1], [child.id, 2], [next.id, 1]]);
    nested.collapsed = true; expect(ids()).toEqual([...roots, [folder.id, 0], [nested.id, 1], [next.id, 1]]);
    folder.collapsed = true; const before = structuredClone(project); expect(ids()).toEqual([...roots, [folder.id, 0]]); const layout = trackHierarchyLayout(trackHierarchyRows(project, true), 72, 38); expect(layout).toEqual({ entries: [{ trackId: project.trackOrder[0], top: 0, height: 72 }, { trackId: project.trackOrder[1], top: 72, height: 72 }, { trackId: folder.id, top: 144, height: 38 }], height: 182 }); expect(trackHierarchyRows(project).map(row => row.track.id)).toEqual([...project.trackOrder.slice(0, 2), folder.id, nested.id, child.id, next.id]); expect(project).toEqual(before);
  });
  it('keeps compact ordinary track rows as members and bounds presentation of repeated, missing or cyclic references without repair', () => {
    const { project, folder, nested, child } = fixture(); child.collapsed = true; expect(trackHierarchyRows(project, true).some(row => row.track.id === child.id)).toBe(true);
    nested.childTrackIds.push(folder.id, 'missing'); folder.childTrackIds.push(child.id); project.trackOrder.push(folder.id);
    const before = structuredClone(project); const rows = trackHierarchyRows(project, true); expect(rows.map(row => row.track.id)).toHaveLength(Object.keys(project.tracks).length); expect(new Set(rows.map(row => row.track.id)).size).toBe(rows.length); expect(project).toEqual(before);
  });
  it('excludes self and descendant folders while allowing ancestors and collapsed folders in stored order', () => {
    const { project, folder, nested, child } = fixture(); folder.collapsed = true; const before = structuredClone(project);
    expect(availableTrackParents(project, folder)).toEqual([]); expect(availableTrackParents(project, nested).map(track => track.id)).toEqual([folder.id]); expect(availableTrackParents(project, child).map(track => track.id)).toEqual([folder.id, nested.id]); expect(availableTrackParents(project, project.tracks[project.trackOrder[1]])).toEqual([]); expect(project).toEqual(before);
    nested.childTrackIds.push(folder.id); expect(availableTrackParents(project, folder)).toEqual([]);
  });
});
