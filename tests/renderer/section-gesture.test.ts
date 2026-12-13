import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, HUMAN_ACTOR, validateTransaction, type SongSection } from '@aimuse/core';
import { entity, makeMidiClip, transaction } from '../../src/renderer/editor-helpers';
import { sectionLayout, sectionRangeAfterDelta } from '../../src/renderer/section-gesture';

const section = (startTick: number, endTick: number): SongSection => ({ ...entity('section'), name: 'Verse', color: '#f59e0b', energy: 0.5, prompt: 'Keep the notes', startTick, endTick });
describe('section arrangement gestures', () => {
  it('snaps an absolute anchor while retaining duration, and preserves clicks and exact one-tick edits', () => {
    const range = section(101, 971);
    expect(sectionRangeAfterDelta(range, 'move', 0, 240)).toEqual({ startTick: 101, endTick: 971 });
    expect(sectionRangeAfterDelta(range, 'move', 380, 240)).toEqual({ startTick: 480, endTick: 1350 });
    expect(sectionRangeAfterDelta(range, 'move', 380, 160)).toEqual({ startTick: 480, endTick: 1350 });
    expect(sectionRangeAfterDelta(range, 'move', 1, 1)).toEqual({ startTick: 102, endTick: 972 });
    expect(sectionRangeAfterDelta(range, 'move', -10000, 240)).toEqual({ startTick: 0, endTick: 870 });
  });
  it('resizes one endpoint and clamps crossed ends to a nonempty range', () => {
    const range = section(101, 971);
    expect(sectionRangeAfterDelta(range, 'start', 300, 240)).toEqual({ startTick: 480, endTick: 971 });
    expect(sectionRangeAfterDelta(range, 'end', 300, 240)).toEqual({ startTick: 101, endTick: 1200 });
    expect(sectionRangeAfterDelta(range, 'start', 5000, 240)).toEqual({ startTick: 970, endTick: 971 });
    expect(sectionRangeAfterDelta(range, 'end', -5000, 240)).toEqual({ startTick: 101, endTick: 102 });
  });
  it('retains safe integer endpoints and duration at both domain boundaries', () => {
    const max = Number.MAX_SAFE_INTEGER;
    for (const kind of ['move', 'start', 'end'] as const) for (const snap of [1, 240, 320, 3840]) for (const delta of [-max, max]) {
      const range = section(max - 1000, max); const result = sectionRangeAfterDelta(range, kind, delta, snap);
      expect(Number.isSafeInteger(result.startTick) && Number.isSafeInteger(result.endTick)).toBe(true);
      expect(result.startTick).toBeGreaterThanOrEqual(0); expect(result.endTick).toBeLessThanOrEqual(max); expect(result.endTick).toBeGreaterThan(result.startTick);
      if (kind === 'move') expect(result.endTick - result.startTick).toBe(1000);
    }
    expect(sectionRangeAfterDelta(section(0, max), 'move', max, 240)).toEqual({ startTick: 0, endTick: max });
  });
  it('rejects invalid input before a transaction can be made', () => {
    for (const range of [section(-1, 100), section(10, 10), section(0, Infinity), section(0.5, 100), section(0, Number.MAX_SAFE_INTEGER + 1)]) expect(() => sectionRangeAfterDelta(range, 'move', 10, 240)).toThrow();
    for (const [delta, snap] of [[NaN, 240], [Infinity, 1], [1, 0], [1, 0.5]]) expect(() => sectionRangeAfterDelta(section(0, 960), 'move', delta, snap)).toThrow();
  });
  it('packs overlaps and tiny controls without reordering or modifying stored sections', () => {
    const sections = [section(8000, 12000), section(0, 3840), section(1920, 5760), section(0, 1), section(2, 3)];
    const copy = structuredClone(sections); const result = sectionLayout(sections, 40);
    expect(result.map(entry => entry.section.id)).toEqual(sections.map(entry => entry.id)); expect(sections).toEqual(copy);
    for (let i = 0; i < result.length; i++) for (let j = i + 1; j < result.length; j++) {
      if (result[i].row !== result[j].row) continue;
      const [a, b] = [result[i].section, result[j].section].sort((a, b) => a.startTick - b.startTick);
      expect(a.startTick / 40 + Math.max(44, (a.endTick - a.startTick) / 40) + 4).toBeLessThanOrEqual(b.startTick / 40);
    }
  });
  it.each(['move', 'start', 'end'] as const)('commits %s with captured revision, preserved identity/order/clip content and real undo/redo', kind => {
    const empty = createProject('song', 'Section gesture'); const first = section(100, 3840); const second = section(0, 4000); const clip = makeMidiClip(empty.trackOrder[0], 960);
    const project = applyProjectTransaction(empty, transaction(empty, 'Prepare ranges', [{ kind: 'section.add', section: first }, { kind: 'section.add', section: second }, { kind: 'clip.add', clip }])).project;
    const saved = project.sections[first.id]; const changes = sectionRangeAfterDelta(saved, kind, 700, 240);
    const operation = { kind: 'section.update' as const, sectionId: saved.id, changes, expectedRevision: saved.revision };
    const result = applyProjectTransaction(project, validateTransaction(transaction(project, 'Section gesture', [operation])));
    expect(result.project.sections[first.id]).toMatchObject({ ...saved, ...changes, revision: saved.revision + 1, updatedAt: expect.any(String) });
    expect(result.project.sectionOrder).toEqual(project.sectionOrder); expect(result.project.clips).toEqual(project.clips); expect(result.project.sections[second.id]).toEqual(project.sections[second.id]);
    const undone = applyHistoryPatches(result.project, result.inversePatches, HUMAN_ACTOR, 'Undo section gesture', 'undo', result.patches);
    expect(undone.sections[first.id]).toMatchObject({ startTick: first.startTick, endTick: first.endTick, prompt: first.prompt });
    const redone = applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Redo section gesture', 'redo', result.inversePatches); expect(redone.sections[first.id]).toMatchObject(changes); expect(redone.clips).toEqual(project.clips); expect(redone.sectionOrder).toEqual(project.sectionOrder);
    const before = structuredClone(result.project); expect(() => applyProjectTransaction(result.project, transaction(result.project, 'Stale gesture', [operation]))).toThrow(/changed from revision/); expect(result.project).toEqual(before);
  });
});
