import { describe, expect, it } from 'vitest';
import { rectangleNoteIds, rectangleSelection, selectionRect } from '../../src/renderer/piano-selection';

describe('Piano rectangle selection', () => {
  it('normalizes reverse drags and clips the rectangle to the visible grid', () => {
    expect(selectionRect({ x: 80, y: 50 }, { x: -20, y: 200 }, 100, 100)).toEqual({ left: 0, right: 80, top: 50, bottom: 100 });
    expect(selectionRect({ x: -20, y: 200 }, { x: 80, y: 50 }, 100, 100)).toEqual({ left: 0, right: 80, top: 50, bottom: 100 });
  });
  it('selects intersecting painted bodies, including a long clipped note, but excludes edge-only contact', () => {
    const notes = [
      { id: 'clipped', left: -100, right: 30, top: 10, bottom: 20 },
      { id: 'short-painted-body', left: 30, right: 33, top: 10, bottom: 20 },
      { id: 'edge', left: 40, right: 50, top: 10, bottom: 20 },
      { id: 'offscreen', left: -50, right: 0, top: 10, bottom: 20 },
      { id: 'other-pitch', left: 20, right: 30, top: 30, bottom: 40 },
    ];
    expect(rectangleNoteIds(notes, { left: 0, right: 40, top: 15, bottom: 30 })).toEqual(['clipped', 'short-painted-body']);
    expect(rectangleNoteIds(notes, { left: 30, right: 30, top: 0, bottom: 100 })).toEqual([]);
  });
  it.each(['replace', 'add', 'toggle'] as const)('composes %s membership without duplicates or mutation', mode => {
    const previous = ['a', 'b']; const hits = ['b', 'c', 'c'];
    const result = rectangleSelection(previous, hits, mode);
    expect(result).toEqual(mode === 'replace' ? ['b', 'c'] : mode === 'add' ? ['a', 'b', 'c'] : ['a', 'c']);
    expect(previous).toEqual(['a', 'b']); expect(hits).toEqual(['b', 'c', 'c']);
    expect(rectangleSelection(previous, hits, mode)).toEqual(result);
  });
});
