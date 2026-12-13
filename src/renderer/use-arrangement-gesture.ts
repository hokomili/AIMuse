import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { AIMuseProject, ProjectTransaction } from '@aimuse/core';
import { transaction, type UiEditOptions } from './editor-helpers';
import { HumanEditLease, type HumanEditStatus } from './human-edit-lease';
import type { SectionEdit } from './section-gesture';
import { arrangementRangeAfterDelta, arrangementRevision, arrangementUpdate, type ArrangementRange, type ArrangementSubject } from './arrangement-gesture';

interface ArrangementGesture {
  subject: ArrangementSubject; kind: SectionEdit; preview: ArrangementRange; scale: number; snap: number;
  target: HTMLButtonElement; surface: HTMLElement; bounds: DOMRect; originX: number; pointerId?: number;
  viewport: { width: number; height: number }; rowTop: number;
  lease: HumanEditLease; phase: 'preview' | 'waiting' | 'sent';
}

export function useArrangementGesture({ project, ticksPerPixel, snapTicks, blocked, blockedNow, onBegin, onApply, notify }: {
  project: AIMuseProject; ticksPerPixel: number; snapTicks: number; blocked: boolean; blockedNow?(): boolean; onBegin(): void;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>; notify(message: string): void;
}) {
  const current = useRef<ArrangementGesture | undefined>(undefined);
  const owned = useRef<HumanEditLease | undefined>(undefined);
  const latest = useRef(project);
  useLayoutEffect(() => { latest.current = project; }, [project]);
  const [gesture, setGesture] = useState<ArrangementGesture>();
  const [lockStatus, setLockStatus] = useState<HumanEditStatus & { subjectType: ArrangementSubject['type'] }>();
  const releaseCapture = (entry: ArrangementGesture) => { if (entry.pointerId !== undefined && entry.target.hasPointerCapture(entry.pointerId)) entry.target.releasePointerCapture(entry.pointerId); };
  const clear = useCallback(() => {
    const entry = current.current; current.current = undefined; setGesture(undefined); if (entry) releaseCapture(entry);
  }, []);
  const cancel = useCallback(() => {
    const entry = current.current; if (!entry || entry.phase === 'sent') return;
    clear(); void entry.lease.release();
  }, [clear]);
  const releaseLock = () => { if (current.current) cancel(); else void owned.current?.release(); };
  useEffect(() => {
    const entry = current.current;
    // Release the external lease and discard its preview when canonical input changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (entry && (arrangementRevision(project, entry.subject) !== entry.subject.revision || entry.scale !== ticksPerPixel || entry.snap !== snapTicks)) cancel();
  }, [project, ticksPerPixel, snapTicks, cancel]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && current.current?.phase !== 'sent') cancel(); };
    const focus = (event: FocusEvent) => { if (event.target === current.current?.target) cancel(); };
    const scroll = (event: Event) => { const entry = current.current; if (entry && event.target instanceof Element && event.target.contains(entry.surface)) cancel(); };
    window.addEventListener('keydown', escape, true); window.addEventListener('blur', cancel); window.addEventListener('resize', cancel);
    window.addEventListener('focusout', focus); window.addEventListener('scroll', scroll, true);
    return () => {
      window.removeEventListener('keydown', escape, true); window.removeEventListener('blur', cancel); window.removeEventListener('resize', cancel);
      window.removeEventListener('focusout', focus); window.removeEventListener('scroll', scroll, true);
      const entry = current.current; current.current = undefined; const lease = owned.current; owned.current = undefined;
      if (entry) releaseCapture(entry); void lease?.release();
    };
  }, [project.id, cancel]);
  const valid = (entry: ArrangementGesture) => {
    const bounds = entry.surface.getBoundingClientRect();
    return latest.current.id === project.id && arrangementRevision(latest.current, entry.subject) === entry.subject.revision
      && entry.target.isConnected && document.activeElement === entry.target
      && window.innerWidth === entry.viewport.width && window.innerHeight === entry.viewport.height
      && Math.abs((entry.target.parentElement?.getBoundingClientRect().top ?? NaN) - entry.rowTop) <= 0.5
      && (['left', 'top', 'width', 'height'] as const).every(key => Math.abs(bounds[key] - entry.bounds[key]) <= 0.5);
  };
  const create = (target: HTMLButtonElement, subject: ArrangementSubject, kind: SectionEdit): ArrangementGesture | undefined => {
    if (blocked || blockedNow?.() || current.current) return;
    const surface = target.closest<HTMLElement>('.arrangement-structure-lanes'); if (!surface) return;
    target.focus({ preventScroll: true });
    if (blocked || blockedNow?.() || current.current) return;
    try { arrangementRangeAfterDelta(subject, kind, 0, snapTicks); } catch (cause) { notify(cause instanceof Error ? cause.message : String(cause)); return; }
    onBegin(); void owned.current?.release();
    const lease = new HumanEditLease(window.aimuse, status => { if (owned.current === lease) setLockStatus(status ? { ...status, subjectType: subject.type } : undefined); }, message => {
      if (owned.current === lease) { cancel(); notify(message); }
    }, { edit: `${subject.type} edit`, object: subject.type });
    owned.current = lease;
    const entry: ArrangementGesture = { subject, kind, preview: { ...subject.range }, scale: ticksPerPixel, snap: snapTicks, target, surface, bounds: surface.getBoundingClientRect(), viewport: { width: window.innerWidth, height: window.innerHeight }, rowTop: target.parentElement!.getBoundingClientRect().top, originX: 0, lease, phase: 'preview' };
    current.current = entry; setGesture(entry);
    lease.start({ projectId: project.id, entityIds: [subject.id] }); return entry;
  };
  const commit = (entry: ArrangementGesture) => {
    if (entry.preview.startTick === entry.subject.range.startTick && entry.preview.endTick === entry.subject.range.endTick) { clear(); void entry.lease.release(); return; }
    const waiting = { ...entry, phase: 'waiting' as const }; current.current = waiting; setGesture(waiting); releaseCapture(entry);
    void entry.lease.commit(async () => {
      const active = current.current;
      if (active?.lease !== entry.lease || active.phase !== 'waiting') return false;
      if (!valid(active)) { cancel(); notify(`${entry.subject.type === 'section' ? 'Section' : 'Marker'} edit cancelled because the object, layout or focus changed. Try again.`); return false; }
      const sent = { ...active, phase: 'sent' as const }; current.current = sent; setGesture(sent);
      const done = await onApply(transaction(project, `${entry.kind === 'move' ? 'Move' : 'Resize'} ${entry.subject.type} “${entry.subject.name}”`, [arrangementUpdate(entry.subject, entry.preview)]), { preserveRevisions: true });
      if (!done && current.current === sent) notify(`${entry.subject.type === 'section' ? 'Section' : 'Marker'} edit was not saved. Review the current values and try again.`);
      return done;
    }).finally(() => { if (current.current?.lease === entry.lease) clear(); });
  };
  const begin = (event: ReactPointerEvent<HTMLButtonElement>, subject: ArrangementSubject, kind: SectionEdit) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const entry = create(event.currentTarget, subject, kind); if (!entry) return;
    event.preventDefault(); event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId);
    const next = { ...entry, pointerId: event.pointerId, originX: event.clientX }; current.current = next; setGesture(next);
  };
  const move = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const entry = current.current; if (!entry || entry.phase !== 'preview' || entry.pointerId !== event.pointerId || entry.target !== event.currentTarget) return;
    event.preventDefault(); event.stopPropagation(); if (!valid(entry)) { cancel(); return; }
    const dx = event.clientX - entry.originX;
    const preview = Math.abs(dx) < 4 ? { ...entry.subject.range } : arrangementRangeAfterDelta(entry.subject, entry.kind, dx * entry.scale, entry.snap);
    const next = { ...entry, preview }; current.current = next; setGesture(next);
  };
  const end = (event: ReactPointerEvent<HTMLButtonElement>) => {
    move(event); const entry = current.current;
    if (!entry || entry.phase !== 'preview' || entry.pointerId !== event.pointerId || entry.target !== event.currentTarget) return;
    event.preventDefault(); event.stopPropagation(); commit(entry);
  };
  const pointerCancel = (event: ReactPointerEvent<HTMLButtonElement>) => { const entry = current.current; if (entry?.phase === 'preview' && entry.pointerId === event.pointerId && entry.target === event.currentTarget) cancel(); };
  const nudge = (target: HTMLButtonElement, subject: ArrangementSubject, kind: SectionEdit, direction: -1 | 1, fine: boolean) => {
    const entry = create(target, subject, kind); if (!entry) return;
    const step = fine ? 1 : entry.snap; const anchor = kind === 'end' ? subject.range.endTick! : subject.range.startTick;
    const next = (direction > 0 ? Math.floor(anchor / step) + 1 : Math.ceil(anchor / step) - 1) * step;
    commit({ ...entry, preview: arrangementRangeAfterDelta(subject, kind, next - anchor, 1) });
  };
  return { gesture, lockStatus, begin, move, end, pointerCancel, nudge, cancel, releaseLock, isPending: () => Boolean(current.current) };
}
