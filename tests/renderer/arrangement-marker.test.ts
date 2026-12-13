import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, HUMAN_ACTOR, validateTransaction, type Marker } from '@aimuse/core';
import { entity, makeMidiClip, transaction } from '../../src/renderer/editor-helpers';
import { arrangementRangeAfterDelta, arrangementUpdate, markerLayout, markerSubject, sectionSubject } from '../../src/renderer/arrangement-gesture';

const marker = (kind: Marker['kind'], tick: number, endTick?: number): Marker => ({ ...entity('marker'), name: 'Intro', color: '#14b8a6', kind, tick, ...(endTick === undefined ? {} : { endTick }) });
describe('arrangement marker movement', () => {
  it.each(['marker', 'cue', 'region'] as const)('moves a point of kind %s without inventing an end', kind => {
    const subject = markerSubject(marker(kind, 101));
    expect(arrangementRangeAfterDelta(subject, 'move', 0, 240)).toEqual({ startTick: 101 });
    expect(arrangementRangeAfterDelta(subject, 'move', 380, 160)).toEqual({ startTick: 480 });
    expect(arrangementRangeAfterDelta(subject, 'move', 1, 1)).toEqual({ startTick: 102 });
    expect(arrangementRangeAfterDelta(subject, 'move', -1000, 240)).toEqual({ startTick: 0 });
    expect(arrangementRangeAfterDelta(subject, 'move', Number.MAX_SAFE_INTEGER, 240)).toEqual({ startTick: Number.MAX_SAFE_INTEGER });
    expect(arrangementRangeAfterDelta(markerSubject(marker(kind, Number.MAX_SAFE_INTEGER)), 'move', 0, 240)).toEqual({ startTick: Number.MAX_SAFE_INTEGER });
    expect(() => arrangementRangeAfterDelta(subject, 'end', 1, 1)).toThrow(/point marker/);
    expect(arrangementUpdate(subject, { startTick: 480 })).toEqual({ kind: 'marker.update', markerId: subject.id, changes: { tick: 480 }, expectedRevision: 0 });
  });
  it.each(['move', 'start', 'end'] as const)('commits a ranged-marker %s with exact kind/order/content and real undo/redo', edit => {
    const empty = createProject('song', 'Marker positioning'); const first = marker('cue', 100, 3940); const other = marker('region', 100); const clip = makeMidiClip(empty.trackOrder[0], 960);
    const project = applyProjectTransaction(empty, transaction(empty, 'Prepare markers', [{ kind: 'marker.add', marker: first }, { kind: 'marker.add', marker: other }, { kind: 'clip.add', clip }])).project;
    const subject = markerSubject(project.markers[first.id]); const range = arrangementRangeAfterDelta(subject, edit, 500, 240); const operation = arrangementUpdate(subject, range);
    const result = applyProjectTransaction(project, validateTransaction(transaction(project, 'Marker gesture', [operation])));
    expect(result.project.markers[first.id]).toMatchObject({ kind: 'cue', color: first.color, name: first.name, tick: range.startTick, endTick: range.endTick, revision: 1 });
    expect(result.project.markerOrder).toEqual(project.markerOrder); expect(result.project.clips).toEqual(project.clips); expect(result.project.markers[other.id]).toEqual(project.markers[other.id]);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo marker', 'undo', result.patches); expect(undone.markers[first.id]).toMatchObject({ tick: 100, endTick: 3940 });
    const redone = applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Redo marker', 'redo', result.inversePatches); expect(redone.markers[first.id]).toMatchObject({ tick: range.startTick, endTick: range.endTick }); expect(redone.clips).toEqual(project.clips);
    expect(() => applyProjectTransaction(result.project, transaction(result.project, 'Stale marker', [operation]))).toThrow(/changed from revision/);
  });
  it('clamps resized marker bounds and retains a safe duration at the upper endpoint', () => {
    const subject = markerSubject(marker('marker', 100, 971));
    expect(arrangementRangeAfterDelta(subject, 'start', 5000, 240)).toEqual({ startTick: 970, endTick: 971 });
    expect(arrangementRangeAfterDelta(subject, 'end', -5000, 240)).toEqual({ startTick: 100, endTick: 101 });
    expect(arrangementRangeAfterDelta(subject, 'move', Number.MAX_SAFE_INTEGER, 240)).toEqual({ startTick: Number.MAX_SAFE_INTEGER - 871, endTick: Number.MAX_SAFE_INTEGER });
  });
  it('rejects unsafe values and shape conversion before canonical dispatch', () => {
    for (const tick of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) expect(() => arrangementRangeAfterDelta(markerSubject(marker('marker', tick)), 'move', 1, 240)).toThrow();
    for (const [delta, snap] of [[NaN, 240], [Infinity, 1], [1, 0], [1, 0.5]]) expect(() => arrangementRangeAfterDelta(markerSubject(marker('marker', 0)), 'move', delta, snap)).toThrow();
    expect(() => arrangementUpdate(markerSubject(marker('region', 0)), { startTick: 240, endTick: 480 })).toThrow(/shape/);
    expect(() => arrangementUpdate(markerSubject(marker('cue', 0, 480)), { startTick: 240 })).toThrow(/shape/);
  });
  it('packs tied flags and ranges in explicit order with no hidden overlapping targets', () => {
    const items = [marker('region', 4000, 6000), marker('cue', 0), marker('marker', 0), marker('cue', 1, 2)]; const copy = structuredClone(items); const rows = markerLayout(items, 40);
    expect(rows.map(entry => entry.marker.id)).toEqual(items.map(item => item.id)); expect(items).toEqual(copy);
    for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
      if (rows[i].row !== rows[j].row) continue;
      const [a, b] = [rows[i].marker, rows[j].marker].sort((a, b) => a.tick - b.tick);
      expect(a.tick / 40 + Math.max(72, ((a.endTick ?? a.tick) - a.tick) / 40) + 4).toBeLessThanOrEqual(b.tick / 40);
    }
  });
  it('keeps section adapters strict and emits section updates with their original revisions', () => {
    const subject = sectionSubject({ ...entity('section'), name: 'Verse', color: '', startTick: 120, endTick: 960 });
    expect(arrangementUpdate(subject, arrangementRangeAfterDelta(subject, 'move', 240, 240))).toEqual({ kind: 'section.update', sectionId: subject.id, changes: { startTick: 480, endTick: 1320 }, expectedRevision: 0 });
    expect(() => arrangementUpdate(subject, { startTick: 480 })).toThrow(/end tick/);
  });
});
