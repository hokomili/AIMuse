import { describe, expect, it } from 'vitest';
import { trackEdgeScrollDelta, trackScrollTranslationMatches } from '../../src/renderer/track-edge-scroll';

const view = { left: 100, right: 320, top: 200, bottom: 500 };
const surface = { left: 100, top: 250, width: 220, height: 300 };
const rows = [{ id: 'a', left: 100, top: 250, width: 220, height: 72 }, { id: 'b', left: 100, top: 322, width: 220, height: 26 }];
const shifted = (delta: number) => ({ surface: { ...surface, top: surface.top - delta }, rows: rows.map(row => ({ ...row, top: row.top - delta })) });

describe('bounded track drag edge scroll geometry', () => {
  it('moves vertically in both edge bands, increases toward an edge and preserves the middle', () => {
    expect(trackEdgeScrollDelta({ x: 110, y: 201 }, view, 16)).toBe(-6); expect(trackEdgeScrollDelta({ x: 110, y: 499 }, view, 16)).toBe(6); expect(trackEdgeScrollDelta({ x: 110, y: 215 }, view, 16)).toBe(-3); expect(trackEdgeScrollDelta({ x: 110, y: 485 }, view, 16)).toBe(3); expect(trackEdgeScrollDelta({ x: 110, y: 350 }, view, 16)).toBe(0); expect(trackEdgeScrollDelta({ x: 110, y: 228 }, view, 16)).toBe(0);
  });
  it.each([{ x: 99, y: 201 }, { x: 321, y: 499 }, { x: 110, y: 199 }, { x: 110, y: 501 }, { x: NaN, y: 499 }, { x: 110, y: Infinity }])('does not scroll outside the owned viewport %j', point => { expect(trackEdgeScrollDelta(point, view, 16)).toBe(0); });
  it('caps delayed frames rather than jumping after a suspended page', () => { expect(trackEdgeScrollDelta({ x: 110, y: 500 }, view, 32)).toBe(12); expect(trackEdgeScrollDelta({ x: 110, y: 500 }, view, 5000)).toBe(12); });
  it.each([0, -1, NaN, Infinity])('does not move for an invalid elapsed frame %s', elapsed => { expect(trackEdgeScrollDelta({ x: 110, y: 500 }, view, elapsed)).toBe(0); });
  it('requires a finite, nonempty viewport with room for edge bands', () => { expect(trackEdgeScrollDelta({ x: 110, y: 201 }, { ...view, bottom: 220 }, 16)).toBe(0); expect(trackEdgeScrollDelta({ x: 110, y: 201 }, { ...view, right: 100 }, 16)).toBe(0); expect(trackEdgeScrollDelta({ x: 110, y: 201 }, { ...view, top: NaN }, 16)).toBe(0); });
  it('admits only an exact vertical translation of the complete captured visible row geometry without mutating inputs', () => { const next = shifted(17); const before = structuredClone({ surface, rows, next }); expect(trackScrollTranslationMatches(surface, rows, next.surface, next.rows, 17)).toBe(true); expect(trackScrollTranslationMatches(surface, rows, shifted(-17).surface, shifted(-17).rows, -17)).toBe(true); expect({ surface, rows, next }).toEqual(before); });
  it.each(['count', 'identity', 'order', 'row height', 'row width', 'row left', 'row top', 'surface top', 'surface width', 'nonfinite'] as const)('rejects independent %s changes instead of recapturing layout', change => { const next = shifted(17); if (change === 'count') next.rows.pop(); if (change === 'identity') next.rows[0].id = 'replacement'; if (change === 'order') next.rows.reverse(); if (change === 'row height') next.rows[0].height++; if (change === 'row width') next.rows[0].width++; if (change === 'row left') next.rows[0].left++; if (change === 'row top') next.rows[0].top++; if (change === 'surface top') next.surface.top++; if (change === 'surface width') next.surface.width++; if (change === 'nonfinite') next.rows[0].top = NaN; expect(trackScrollTranslationMatches(surface, rows, next.surface, next.rows, 17)).toBe(false); });
});
