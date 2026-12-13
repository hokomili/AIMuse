import type { AIMuseProject, Marker, ProjectOperation, SongSection } from '@aimuse/core';
import { sectionRangeAfterDelta, type SectionEdit } from './section-gesture';

export interface ArrangementRange { startTick: number; endTick?: number }
export interface ArrangementSubject {
  type: 'marker' | 'section'; id: string; revision: number; name: string; range: ArrangementRange;
}
export const sectionSubject = (section: SongSection): ArrangementSubject => ({ type: 'section', id: section.id, revision: section.revision, name: section.name, range: { startTick: section.startTick, endTick: section.endTick } });
export const markerSubject = (marker: Marker): ArrangementSubject => ({ type: 'marker', id: marker.id, revision: marker.revision, name: marker.name, range: { startTick: marker.tick, ...(marker.endTick === undefined ? {} : { endTick: marker.endTick }) } });
export const arrangementRevision = (project: AIMuseProject, subject: ArrangementSubject) => (subject.type === 'section' ? project.sections : project.markers)[subject.id]?.revision;

export function arrangementRangeAfterDelta(subject: ArrangementSubject, kind: SectionEdit, delta: number, snap: number): ArrangementRange {
  const { startTick, endTick } = subject.range;
  if (endTick !== undefined) return sectionRangeAfterDelta({ startTick, endTick }, kind, delta, snap);
  if (subject.type !== 'marker' || kind !== 'move' || !Number.isSafeInteger(startTick) || startTick < 0
    || !Number.isFinite(delta) || !Number.isSafeInteger(snap) || snap < 1) throw new Error('Invalid point marker movement.');
  return { startTick: delta ? Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.round((startTick + delta) / snap) * snap)) : startTick };
}

export function arrangementUpdate(subject: ArrangementSubject, range: ArrangementRange): ProjectOperation {
  if (subject.type === 'section') {
    if (range.endTick === undefined) throw new Error('A section must retain its end tick.');
    return { kind: 'section.update', sectionId: subject.id, changes: { startTick: range.startTick, endTick: range.endTick }, expectedRevision: subject.revision };
  }
  if ((subject.range.endTick === undefined) !== (range.endTick === undefined)) throw new Error('A marker gesture must retain its point or range shape.');
  return { kind: 'marker.update', markerId: subject.id, changes: { tick: range.startTick, ...(range.endTick === undefined ? {} : { endTick: range.endTick }) }, expectedRevision: subject.revision };
}

/** Marker flags have a minimum readable width; overlapping flags keep separate rows. */
export function markerLayout(markers: readonly Marker[], ticksPerPixel: number) {
  if (!Number.isFinite(ticksPerPixel) || ticksPerPixel <= 0) throw new Error('Invalid marker scale.');
  const ends: number[] = []; const rows = new Map<string, number>();
  for (const marker of [...markers].sort((a, b) => a.tick - b.tick)) {
    const left = marker.tick / ticksPerPixel; const available = ends.findIndex(end => end <= left); const row = available < 0 ? ends.length : available;
    ends[row] = left + Math.max(72, ((marker.endTick ?? marker.tick) - marker.tick) / ticksPerPixel) + 4; rows.set(marker.id, row);
  }
  return markers.map(marker => ({ marker, row: rows.get(marker.id)! }));
}
