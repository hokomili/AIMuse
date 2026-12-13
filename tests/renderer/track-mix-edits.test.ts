import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, HUMAN_ACTOR, validateTransaction } from '@aimuse/core';
import { captureTrackMix, trackMixEdit } from '../../src/renderer/track-mix-edits';
import { transaction } from '../../src/renderer/editor-helpers';

describe('Captured mixer edits', () => {
  it('updates only the captured track scalar and restores it with canonical undo', () => {
    const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
    const edit = validateTransaction(trackMixEdit(project, captureTrackMix(project, track), { gainDb: -7.5 }));
    const result = applyProjectTransaction(project, edit);
    expect(result.project.tracks[track.id]).toMatchObject({ gainDb: -7.5, pan: track.pan, mute: track.mute, solo: track.solo, revision: track.revision + 1 });
    expect(applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo mix', 'undo').tracks[track.id]).toMatchObject({ gainDb: track.gainDb, pan: track.pan });
  });
  it('rejects stale entity revisions atomically rather than rebasing over another edit', () => {
    const project = createProject('song'); const track = project.tracks[project.trackOrder[0]]; const base = captureTrackMix(project, track);
    const changed = applyProjectTransaction(project, transaction(project, 'Peer edit', [{ kind: 'track.update', trackId: track.id, changes: { gainDb: -18, mute: true }, expectedRevision: track.revision }])).project;
    const before = structuredClone(changed); const edit = validateTransaction(trackMixEdit(changed, base, { pan: 0.5 }));
    expect(edit.operations[0]).toMatchObject({ expectedRevision: base.revision }); expect(() => applyProjectTransaction(changed, edit)).toThrow(/changed/); expect(changed).toEqual(before);
    expect(applyProjectTransaction(changed, trackMixEdit(changed, captureTrackMix(changed, changed.tracks[track.id]), { pan: 0.5 })).project.tracks[track.id]).toMatchObject({ gainDb: -18, mute: true, pan: 0.5 });
  });
  it('allows unrelated track/project revisions and excludes replacement or missing targets', () => {
    const project = createProject('song'); const track = project.tracks[project.trackOrder[0]]; const master = project.tracks[project.trackOrder[1]]; const base = captureTrackMix(project, track);
    const changed = applyProjectTransaction(project, transaction(project, 'Other channel', [{ kind: 'track.update', trackId: master.id, changes: { gainDb: -3 }, expectedRevision: master.revision }])).project;
    expect(applyProjectTransaction(changed, trackMixEdit(changed, base, { pan: -0.25 })).project.tracks[track.id].pan).toBe(-0.25);
    expect(() => trackMixEdit({ ...changed, id: 'replacement' }, base, { gainDb: 0 })).toThrow(/mixer track changed/);
    const removed = structuredClone(changed); delete removed.tracks[track.id]; expect(() => trackMixEdit(removed, base, { gainDb: 0 })).toThrow(/mixer track changed/);
  });
});
