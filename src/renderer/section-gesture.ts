import type { SongSection } from '@aimuse/core';

export type SectionEdit = 'move' | 'start' | 'end';
export type SectionRange = Pick<SongSection, 'startTick' | 'endTick'>;

/** Only the selected section changes; section order and clip positions are independent. */
export function sectionRangeAfterDelta(section: SectionRange, kind: SectionEdit, delta: number, snap: number): SectionRange {
  const { startTick, endTick } = section;
  if (!Number.isSafeInteger(startTick) || startTick < 0 || !Number.isSafeInteger(endTick) || endTick <= startTick
    || !Number.isFinite(delta) || !Number.isSafeInteger(snap) || snap < 1) throw new Error('Invalid section range or movement grid.');
  if (!delta) return { startTick, endTick };
  const anchor = kind === 'end' ? endTick : startTick;
  const min = kind === 'end' ? startTick + 1 : 0;
  const max = kind === 'start' ? endTick - 1 : kind === 'move' ? Number.MAX_SAFE_INTEGER - (endTick - startTick) : Number.MAX_SAFE_INTEGER;
  const tick = Math.max(min, Math.min(max, Math.round((anchor + delta) / snap) * snap));
  return kind === 'move' ? { startTick: tick, endTick: tick + (endTick - startTick) }
    : kind === 'start' ? { startTick: tick, endTick } : { startTick, endTick: tick };
}

/** Pack visual controls without changing canonical explicit order, including tiny ranges. */
export function sectionLayout(sections: readonly SongSection[], ticksPerPixel: number) {
  if (!Number.isFinite(ticksPerPixel) || ticksPerPixel <= 0) throw new Error('Invalid section scale.');
  const ends: number[] = [];
  const rows = new Map<string, number>();
  for (const section of [...sections].sort((a, b) => a.startTick - b.startTick)) {
    const left = section.startTick / ticksPerPixel;
    const available = ends.findIndex(end => end <= left);
    const row = available < 0 ? ends.length : available;
    ends[row] = left + Math.max(44, (section.endTick - section.startTick) / ticksPerPixel) + 4;
    rows.set(section.id, row);
  }
  return sections.map(section => ({ section, row: rows.get(section.id)! }));
}
