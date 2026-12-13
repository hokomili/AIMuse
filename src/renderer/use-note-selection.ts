import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { rectangleNoteIds, rectangleSelection, selectionRect, type SelectionMode, type SelectionPoint, type SelectionRect } from './piano-selection';

interface PianoView { topPitch: number; gridTicks: number; viewStartTick: number }
interface SelectionGesture {
  scope: string; view: PianoView; target: HTMLDivElement; pointerId: number;
  bounds: DOMRect; origin: SelectionPoint; rect: SelectionRect; notes: Array<SelectionRect & { id: string }>;
  previous: string[]; preview: string[]; mode: SelectionMode; moved: boolean;
}

export function useNoteSelection(scope: string, selectedIds: string[], onSelect: (ids: string[], view: PianoView) => void) {
  const current = useRef<SelectionGesture | undefined>(undefined);
  const suppressClick = useRef(false);
  const lastPointerMoved = useRef(false);
  const [gesture, setGesture] = useState<SelectionGesture>();
  const clear = useCallback(() => {
    const previous = current.current; current.current = undefined; setGesture(undefined);
    if (previous?.target.hasPointerCapture(previous.pointerId)) previous.target.releasePointerCapture(previous.pointerId);
  }, []);
  const cancel = useCallback(() => { if (current.current) { suppressClick.current = true; lastPointerMoved.current = true; clear(); } }, [clear]);
  useEffect(() => {
    // A new external clip snapshot invalidates the captured note geometry.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (current.current && current.current.scope !== scope) cancel();
  }, [scope, cancel]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && current.current) { event.preventDefault(); cancel(); } };
    const focus = (event: FocusEvent) => { if (event.target === current.current?.target) cancel(); };
    window.addEventListener('keydown', escape); window.addEventListener('blur', cancel); window.addEventListener('resize', cancel); window.addEventListener('focusout', focus);
    return () => {
      window.removeEventListener('keydown', escape); window.removeEventListener('blur', cancel); window.removeEventListener('resize', cancel); window.removeEventListener('focusout', focus);
      const previous = current.current; current.current = undefined;
      if (previous?.target.hasPointerCapture(previous.pointerId)) previous.target.releasePointerCapture(previous.pointerId);
    };
  }, [cancel]);
  const begin = (event: ReactPointerEvent<HTMLDivElement>, view: PianoView) => {
    if (event.button !== 0 || event.altKey || event.target !== event.currentTarget || current.current) return;
    const target = event.currentTarget; const bounds = target.getBoundingClientRect(); if (!bounds.width || !bounds.height) return;
    const notes = Array.from(target.querySelectorAll<HTMLButtonElement>('[data-note-id]')).map(note => {
      const box = note.getBoundingClientRect(); return { id: note.dataset.noteId!, left: box.left - bounds.left, top: box.top - bounds.top, right: box.right - bounds.left, bottom: box.bottom - bounds.top };
    });
    event.preventDefault(); event.stopPropagation(); target.focus(); target.setPointerCapture(event.pointerId); suppressClick.current = false;
    const mode: SelectionMode = event.ctrlKey || event.metaKey ? 'toggle' : event.shiftKey ? 'add' : 'replace';
    const origin = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    const next: SelectionGesture = { scope, view, target, pointerId: event.pointerId, bounds, origin, rect: selectionRect(origin, origin, bounds.width, bounds.height), notes, previous: [...selectedIds], preview: mode === 'replace' ? [] : [...selectedIds], mode, moved: false };
    current.current = next; setGesture(next);
  };
  const update = (event: ReactPointerEvent<HTMLDivElement>) => {
    const previous = current.current; if (!previous || previous.pointerId !== event.pointerId) return;
    const bounds = previous.target.getBoundingClientRect();
    if (scope !== previous.scope || (['left', 'top', 'width', 'height'] as const).some(key => Math.abs(bounds[key] - previous.bounds[key]) > 0.5)) { cancel(); return; }
    const point = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    const moved = previous.moved || Math.hypot(point.x - previous.origin.x, point.y - previous.origin.y) >= 4;
    const rect = selectionRect(previous.origin, point, bounds.width, bounds.height);
    const preview = moved ? rectangleSelection(previous.previous, rectangleNoteIds(previous.notes, rect), previous.mode) : previous.preview;
    const next = { ...previous, rect, preview, moved }; current.current = next; setGesture(next); return next;
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => { if (current.current?.pointerId === event.pointerId) { event.preventDefault(); event.stopPropagation(); update(event); } };
  const end = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (current.current?.pointerId !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation(); const finished = update(event); if (!finished) return;
    suppressClick.current = finished.moved; lastPointerMoved.current = finished.moved; clear(); onSelect(finished.preview, finished.view);
  };
  const cancelPointer = (event: ReactPointerEvent<HTMLDivElement>) => { if (current.current?.pointerId === event.pointerId) cancel(); };
  const pointerDownCapture = () => { if (!current.current) { suppressClick.current = false; lastPointerMoved.current = false; } };
  const click = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (suppressClick.current && event.detail !== 0) { event.preventDefault(); event.stopPropagation(); }
    suppressClick.current = false;
  };
  const canDraw = () => !lastPointerMoved.current;
  return { gesture, begin, move, end, cancelPointer, click, pointerDownCapture, canDraw };
}
