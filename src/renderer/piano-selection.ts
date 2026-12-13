export interface SelectionPoint { x: number; y: number }
export interface SelectionRect { left: number; top: number; right: number; bottom: number }
export type SelectionMode = 'replace' | 'add' | 'toggle';

export function selectionRect(start: SelectionPoint, end: SelectionPoint, width: number, height: number): SelectionRect {
  const x = (value: number) => Math.max(0, Math.min(width, value));
  const y = (value: number) => Math.max(0, Math.min(height, value));
  return { left: x(Math.min(start.x, end.x)), right: x(Math.max(start.x, end.x)), top: y(Math.min(start.y, end.y)), bottom: y(Math.max(start.y, end.y)) };
}

/** Positive-area body intersection, excluding offscreen notes and edge-only contact. */
export function rectangleNoteIds(notes: Array<SelectionRect & { id: string }>, rect: SelectionRect): string[] {
  return notes.filter(note => Math.min(note.right, rect.right) > Math.max(note.left, rect.left) && Math.min(note.bottom, rect.bottom) > Math.max(note.top, rect.top)).map(note => note.id);
}

export function rectangleSelection(previous: string[], hits: string[], mode: SelectionMode): string[] {
  const selected = new Set(previous); const hit = new Set(hits);
  if (mode === 'replace') return [...hit];
  return [...selected].filter(id => mode !== 'toggle' || !hit.has(id)).concat([...hit].filter(id => !selected.has(id)));
}
