import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { AIMuseProject, ProjectTransaction } from '@aimuse/core';
import { transaction, type UiEditOptions } from './editor-helpers';
import { HumanEditLease, type HumanEditStatus } from './human-edit-lease';
import { captureTrackMove, trackDropPlan, trackMoveStillCurrent, type TrackDropPlan, type TrackMoveSubject } from './track-move-gesture';
import { trackEdgeScrollDelta, trackScrollTranslationMatches, type TrackScrollBounds, type TrackScrollRow } from './track-edge-scroll';
import type { useProjectEntityCommands } from './use-project-entity-commands';

interface TrackMoveEntry {
  subject: TrackMoveSubject; lease: HumanEditLease; target: HTMLButtonElement; surface: HTMLElement; scrollSurface: HTMLElement;
  bounds: TrackScrollBounds; rows: TrackScrollRow[]; scrollBounds: TrackScrollBounds; scrollOffset: { left: number; top: number }; expectedScroll?: { top: number; delta: number; adopted: boolean };
  viewport: { width: number; height: number }; point?: { x: number; y: number };
  originX: number; originY: number; pointerId?: number; plan?: TrackDropPlan; phase: 'preview' | 'waiting' | 'sent';
}
type TrackMoveStatus = HumanEditStatus & { trackId: string; name: string };
const boundsOf = (element: Element): TrackScrollBounds => { const rect = element.getBoundingClientRect(); return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }; };
const rowsOf = (surface: HTMLElement): TrackScrollRow[] => [...surface.querySelectorAll<HTMLElement>('.track-header')].map(row => ({ id: row.dataset.trackId ?? '', ...boundsOf(row) }));
const planAt = (entry: TrackMoveEntry): TrackDropPlan | undefined => {
  const point = entry.point; const row = !point || Math.hypot(point.x - entry.originX, point.y - entry.originY) < 4 ? undefined : entry.rows.find(row => point.x >= row.left && point.x <= row.left + row.width && point.y >= row.top && point.y <= row.top + row.height);
  const fraction = row && point ? (point.y - row.top) / row.height : 0;
  const placement = row && entry.subject.tracks[row.id].kind === 'folder' && fraction >= 0.25 && fraction <= 0.75 ? 'inside' : fraction < 0.5 ? 'before' : 'after';
  return row ? trackDropPlan(entry.subject, row.id, placement) : undefined;
};

export function useTrackMoveGesture({ project, commands, blocked, onBegin, onApply, notify }: {
  project: AIMuseProject; commands: ReturnType<typeof useProjectEntityCommands>; blocked(): boolean; onBegin(): void;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>; notify(message: string): void;
}) {
  const latest = useRef(project); useLayoutEffect(() => { latest.current = project; }, [project]);
  const current = useRef<TrackMoveEntry | undefined>(undefined); const owned = useRef<HumanEditLease | undefined>(undefined); const mounted = useRef(true);
  const animation = useRef<number | undefined>(undefined); const frameTime = useRef<number | undefined>(undefined);
  const [gesture, setGesture] = useState<TrackMoveEntry>(); const [lockStatus, setLockStatus] = useState<TrackMoveStatus>();
  const stopScroll = useCallback(() => { if (animation.current !== undefined) cancelAnimationFrame(animation.current); animation.current = undefined; frameTime.current = undefined; }, []);
  const releaseCapture = (entry: TrackMoveEntry) => { if (entry.pointerId !== undefined && entry.target.hasPointerCapture(entry.pointerId)) entry.target.releasePointerCapture(entry.pointerId); };
  const clear = useCallback(() => { stopScroll(); const entry = current.current; current.current = undefined; if (mounted.current) setGesture(undefined); if (entry) releaseCapture(entry); }, [stopScroll]);
  const cancel = useCallback(() => { const entry = current.current; if (!entry || entry.phase === 'sent') return; clear(); void entry.lease.release(); }, [clear]);
  const releaseLock = useCallback(() => { if (current.current) cancel(); else { void owned.current?.release(); owned.current = undefined; if (mounted.current) setLockStatus(undefined); } }, [cancel]);
  const valid = useCallback((entry: TrackMoveEntry) => {
    if (!trackMoveStillCurrent(latest.current, entry.subject) || !entry.target.isConnected || !entry.scrollSurface.isConnected || document.activeElement !== entry.target || entry.viewport.width !== window.innerWidth || entry.viewport.height !== window.innerHeight) return false;
    const scrollBounds = boundsOf(entry.scrollSurface); if (!trackScrollTranslationMatches(entry.scrollBounds, [], scrollBounds, [], 0) || entry.scrollSurface.scrollLeft !== entry.scrollOffset.left) return false;
    const bounds = boundsOf(entry.surface); const rows = rowsOf(entry.surface); const expected = entry.expectedScroll;
    if (expected && !expected.adopted) {
      if (entry.scrollSurface.scrollTop !== expected.top || !trackScrollTranslationMatches(entry.bounds, entry.rows, bounds, rows, expected.delta)) return false;
      // Translate the original shape; never accumulate tolerated layout drift.
      entry.bounds = { ...entry.bounds, top: entry.bounds.top - expected.delta }; entry.rows = entry.rows.map(row => ({ ...row, top: row.top - expected.delta })); entry.scrollOffset = { ...entry.scrollOffset, top: expected.top }; expected.adopted = true;
    }
    return entry.scrollSurface.scrollTop === entry.scrollOffset.top && trackScrollTranslationMatches(entry.bounds, entry.rows, bounds, rows, 0);
  }, []);
  const scrollFrame = useCallback(function step(time: number) {
    animation.current = undefined; const entry = current.current;
    if (!mounted.current || !entry || entry.phase !== 'preview' || entry.pointerId === undefined || !entry.point || Math.hypot(entry.point.x - entry.originX, entry.point.y - entry.originY) < 4) { frameTime.current = undefined; return; }
    if (!valid(entry)) { cancel(); return; }
    // Wait for this exact native scroll event before issuing the next step.
    if (entry.expectedScroll) { animation.current = requestAnimationFrame(step); return; }
    const rect = entry.scrollSurface.getBoundingClientRect(); const top = rect.top + entry.scrollSurface.clientTop; const elapsed = frameTime.current === undefined ? 16 : time - frameTime.current; frameTime.current = time;
    const delta = trackEdgeScrollDelta(entry.point, { left: Math.max(0, entry.bounds.left, rect.left + entry.scrollSurface.clientLeft), right: Math.min(window.innerWidth, entry.bounds.left + entry.bounds.width, rect.left + entry.scrollSurface.clientLeft + entry.scrollSurface.clientWidth), top: Math.max(0, top + 50), bottom: Math.min(window.innerHeight, top + entry.scrollSurface.clientHeight) }, elapsed);
    const nextTop = Math.max(0, Math.min(entry.scrollSurface.scrollHeight - entry.scrollSurface.clientHeight, entry.scrollOffset.top + delta));
    if (!delta || nextTop === entry.scrollOffset.top) { frameTime.current = undefined; return; }
    entry.expectedScroll = { top: nextTop, delta: nextTop - entry.scrollOffset.top, adopted: false }; entry.scrollSurface.scrollTop = nextTop;
    entry.expectedScroll.top = entry.scrollSurface.scrollTop; entry.expectedScroll.delta = entry.scrollSurface.scrollTop - entry.scrollOffset.top;
    if (!entry.expectedScroll.delta) { entry.expectedScroll = undefined; frameTime.current = undefined; return; }
    if (!valid(entry)) { cancel(); return; }
    const next = { ...entry, plan: planAt(entry) }; current.current = next; setGesture(next); animation.current = requestAnimationFrame(step);
  }, [cancel, valid]);
  useLayoutEffect(() => {
    const entry = current.current;
    // Retire the external lease before a changed hierarchy can receive another pointer event.
    if (entry && entry.phase !== 'sent' && (!trackMoveStillCurrent(project, entry.subject) || entry.phase === 'preview' && commands.isPending(entry.subject.source.id))) cancel();
  }, [project, commands, cancel]);
  useEffect(() => {
    mounted.current = true;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && current.current?.phase !== 'sent') { if (current.current) { event.preventDefault(); event.stopPropagation(); } cancel(); } };
    const focus = (event: FocusEvent) => { if (event.target === current.current?.target) cancel(); };
    const scroll = (event: Event) => {
      const entry = current.current; if (!entry || !(event.target instanceof Element) || !event.target.contains(entry.surface)) return;
      if (event.target === entry.scrollSurface && entry.expectedScroll && entry.scrollSurface.scrollTop === entry.expectedScroll.top && valid(entry)) {
        entry.expectedScroll = undefined; if (entry.phase === 'preview') { const next = { ...entry, plan: planAt(entry) }; current.current = next; setGesture(next); } return;
      }
      cancel();
    };
    const wheel = (event: WheelEvent) => { const entry = current.current; if (entry && event.target instanceof Element && entry.scrollSurface.contains(event.target)) cancel(); };
    window.addEventListener('keydown', escape, true); window.addEventListener('blur', cancel); window.addEventListener('resize', cancel); window.addEventListener('focusout', focus); window.addEventListener('scroll', scroll, true); window.addEventListener('wheel', wheel, { capture: true, passive: true });
    return () => { mounted.current = false; stopScroll(); window.removeEventListener('keydown', escape, true); window.removeEventListener('blur', cancel); window.removeEventListener('resize', cancel); window.removeEventListener('focusout', focus); window.removeEventListener('scroll', scroll, true); window.removeEventListener('wheel', wheel, true); const entry = current.current; current.current = undefined; const lease = owned.current; owned.current = undefined; if (entry) releaseCapture(entry); void lease?.release(); };
  }, [project.id, cancel, stopScroll, valid]);
  const create = (trackId: string, target: HTMLButtonElement): TrackMoveEntry | undefined => {
    if (blocked() || current.current || commands.isPending(trackId)) return;
    const subject = captureTrackMove(latest.current, trackId); const surface = target.closest<HTMLElement>('.track-headers'); const scrollSurface = target.closest<HTMLElement>('.timeline-grid'); if (!subject || !surface || !scrollSurface) return;
    target.focus({ preventScroll: true }); if (blocked() || current.current || commands.isPending(trackId)) return;
    onBegin(); void owned.current?.release();
    const lease = new HumanEditLease(window.aimuse, status => { if (mounted.current && owned.current === lease) setLockStatus(status ? { ...status, trackId, name: subject.source.name } : undefined); }, message => { if (mounted.current && owned.current === lease) { cancel(); notify(message); } }, { edit: 'track move', object: 'track' }); owned.current = lease;
    const entry: TrackMoveEntry = { subject, lease, target, surface, scrollSurface, bounds: boundsOf(surface), rows: rowsOf(surface), scrollBounds: boundsOf(scrollSurface), scrollOffset: { left: scrollSurface.scrollLeft, top: scrollSurface.scrollTop }, viewport: { width: window.innerWidth, height: window.innerHeight }, originX: 0, originY: 0, phase: 'preview' };
    current.current = entry; setGesture(entry); lease.start({ projectId: subject.projectId, entityIds: [trackId] }); return entry;
  };
  const commit = (entry: TrackMoveEntry) => {
    stopScroll(); if (!entry.plan || !valid(entry)) { cancel(); return; }
    const waiting = { ...entry, phase: 'waiting' as const, pointerId: undefined }; current.current = waiting; setGesture(waiting); releaseCapture(entry);
    let dispatched = false;
    void commands.submit(entry.subject.source.id, () => entry.lease.commit(async () => {
      const active = current.current; if (active?.lease !== entry.lease || active.phase !== 'waiting') return false;
      if (!valid(active)) { cancel(); notify('Track move cancelled because the hierarchy, layout or focus changed. Try again.'); return false; }
      const sent = { ...active, phase: 'sent' as const }; current.current = sent; setGesture(sent);
      dispatched = true;
      return onApply(transaction(latest.current, `Move track “${entry.subject.source.name}”`, [entry.plan!.operation]), { preserveRevisions: true });
    }), 'Track move was not confirmed. Check the current hierarchy before retrying.').finally(() => { if (!dispatched) void entry.lease.release(); if (current.current?.lease === entry.lease) clear(); });
  };
  const begin = (event: ReactPointerEvent<HTMLButtonElement>, trackId: string) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const entry = create(trackId, event.currentTarget); if (!entry) return; event.preventDefault(); event.stopPropagation();
    const next = { ...entry, pointerId: event.pointerId, originX: event.clientX, originY: event.clientY }; current.current = next; setGesture(next); event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const entry = current.current; if (!entry || entry.phase !== 'preview' || entry.pointerId !== event.pointerId || entry.target !== event.currentTarget) return;
    event.preventDefault(); event.stopPropagation(); if (!valid(entry)) { cancel(); return; }
    const next = { ...entry, point: { x: event.clientX, y: event.clientY } }; next.plan = planAt(next); current.current = next; setGesture(next);
    if (animation.current === undefined) animation.current = requestAnimationFrame(scrollFrame);
  };
  const end = (event: ReactPointerEvent<HTMLButtonElement>) => { move(event); const entry = current.current; if (!entry || entry.phase !== 'preview' || entry.pointerId !== event.pointerId || entry.target !== event.currentTarget) return; event.preventDefault(); event.stopPropagation(); commit(entry); };
  const pointerCancel = (event: ReactPointerEvent<HTMLButtonElement>) => { const entry = current.current; if (entry?.phase === 'preview' && entry.pointerId === event.pointerId && entry.target === event.currentTarget) cancel(); };
  const nudge = (trackId: string, target: HTMLButtonElement, direction: -1 | 1) => {
    if (blocked() || current.current || commands.isPending(trackId)) return; const subject = captureTrackMove(latest.current, trackId); if (!subject) return;
    const siblings = subject.source.parentId ? subject.tracks[subject.source.parentId].childTrackIds : subject.rootOrder; const neighbor = siblings[siblings.indexOf(trackId) + direction]; const plan = neighbor ? trackDropPlan(subject, neighbor, direction < 0 ? 'before' : 'after') : undefined; if (!plan) return;
    const entry = create(trackId, target); if (entry) commit({ ...entry, plan });
  };
  return { gesture, lockStatus, begin, move, end, pointerCancel, nudge, cancel, releaseLock, isPending: () => Boolean(current.current) };
}
