import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { rectangleNoteIds as rectanglePointIds, rectangleSelection, selectionRect, type SelectionMode, type SelectionPoint, type SelectionRect } from './piano-selection';

interface GraphSelectionGate { selectionPending: { current: boolean }; blocked(): boolean }

interface SelectionGesture {
  scope: string; target: HTMLDivElement; pointerId: number; bounds: DOMRect;
  origin: SelectionPoint; rect: SelectionRect; points: Array<SelectionRect & { id: string }>;
  previous: string[]; preview: string[]; mode: SelectionMode; moved: boolean;
}

/** Local selection only: captured painted marker bounds never mutate musical data. */
export function useGraphSelection(scope: string, selectedIds: string[], onSelect: (ids: string[]) => void, gate: GraphSelectionGate, markerAttribute: 'data-automation-point-id' | 'data-midi-event-id') {
  const current = useRef<SelectionGesture | undefined>(undefined);
  const suppressClick = useRef(false); const lastPointerMoved = useRef(false);
  const [gesture, setGesture] = useState<SelectionGesture>();
  const { selectionPending: selectionPendingRef } = gate;
  const clear = useCallback(() => {
    const previous = current.current; current.current = undefined; selectionPendingRef.current = false; setGesture(undefined);
    if (previous?.target.hasPointerCapture(previous.pointerId)) previous.target.releasePointerCapture(previous.pointerId);
  }, [selectionPendingRef]);
  const cancel = useCallback(() => { if (current.current) { suppressClick.current = true; lastPointerMoved.current = true; clear(); } }, [clear]);
  useLayoutEffect(() => {
    // Canonical/view replacements invalidate the captured marker geometry.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (current.current && current.current.scope !== scope) cancel();
  }, [scope, cancel]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && current.current) { event.preventDefault(); event.stopPropagation(); cancel(); } };
    const focus = (event: FocusEvent) => { if (event.target === current.current?.target) cancel(); };
    window.addEventListener('keydown', escape, true); window.addEventListener('blur', cancel); window.addEventListener('resize', cancel); window.addEventListener('focusout', focus);
    return () => {
      window.removeEventListener('keydown', escape, true); window.removeEventListener('blur', cancel); window.removeEventListener('resize', cancel); window.removeEventListener('focusout', focus);
      const previous = current.current; current.current = undefined; selectionPendingRef.current = false;
      if (previous?.target.hasPointerCapture(previous.pointerId)) previous.target.releasePointerCapture(previous.pointerId);
    };
  }, [cancel, selectionPendingRef]);
  const blocked = gate.blocked;
  const begin = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.altKey || event.target !== event.currentTarget || current.current || blocked()) return;
    const target = event.currentTarget;
    target.focus(); // A number-field blur can start a canonical edit synchronously.
    if (blocked() || document.activeElement !== target) return;
    const bounds = target.getBoundingClientRect(); if (!bounds.width || !bounds.height) return;
    const points = Array.from(target.querySelectorAll<HTMLButtonElement>(`[${markerAttribute}]`)).map(point => {
      const box = point.getBoundingClientRect(); return { id: point.getAttribute(markerAttribute)!, left: box.left - bounds.left, top: box.top - bounds.top, right: box.right - bounds.left, bottom: box.bottom - bounds.top };
    });
    event.preventDefault(); event.stopPropagation(); target.setPointerCapture(event.pointerId); suppressClick.current = false;
    const mode: SelectionMode = event.ctrlKey || event.metaKey ? 'toggle' : event.shiftKey ? 'add' : 'replace';
    const origin = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    const next: SelectionGesture = { scope, target, pointerId: event.pointerId, bounds, origin, rect: selectionRect(origin, origin, bounds.width, bounds.height), points, previous: [...selectedIds], preview: [...selectedIds], mode, moved: false };
    selectionPendingRef.current = true; current.current = next; setGesture(next);
  };
  const update = (event: ReactPointerEvent<HTMLDivElement>) => {
    const previous = current.current; if (!previous || previous.pointerId !== event.pointerId) return;
    const bounds = previous.target.getBoundingClientRect();
    if (scope !== previous.scope || blocked() || document.activeElement !== previous.target || (['left', 'top', 'width', 'height'] as const).some(key => Math.abs(bounds[key] - previous.bounds[key]) > 0.5)) { cancel(); return; }
    const point = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    const moved = previous.moved || Math.hypot(point.x - previous.origin.x, point.y - previous.origin.y) >= 4;
    const rect = selectionRect(previous.origin, point, bounds.width, bounds.height);
    const preview = moved ? rectangleSelection(previous.previous, rectanglePointIds(previous.points, rect), previous.mode) : previous.preview;
    const next = { ...previous, rect, preview, moved }; current.current = next; setGesture(next); return next;
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => { if (current.current?.pointerId === event.pointerId) { event.preventDefault(); event.stopPropagation(); update(event); } };
  const end = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (current.current?.pointerId !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation(); const finished = update(event); if (!finished) return;
    suppressClick.current = finished.moved; lastPointerMoved.current = finished.moved; clear();
    if (finished.moved) onSelect(finished.preview);
  };
  const cancelPointer = (event: ReactPointerEvent<HTMLDivElement>) => { if (current.current?.pointerId === event.pointerId && event.currentTarget === event.target) cancel(); };
  const pointerDownCapture = () => { if (!current.current) { suppressClick.current = false; lastPointerMoved.current = false; } };
  const click = (event: ReactMouseEvent<HTMLDivElement>) => { if (suppressClick.current && event.detail !== 0) { event.preventDefault(); event.stopPropagation(); } suppressClick.current = false; };
  return { gesture, begin, move, end, cancelPointer, pointerDownCapture, click, canDraw: () => !lastPointerMoved.current };
}
