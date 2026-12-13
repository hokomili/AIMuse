import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { AIMuseProject, AutomationLane, AutomationPoint, ProjectTransaction } from '@aimuse/core';
import { transaction, type UiEditOptions } from './editor-helpers';
import { HumanEditLease, type HumanEditStatus } from './human-edit-lease';
import { automationPointsUpsert, moveAutomationPoints, selectedAutomationPoints } from './automation-groups';
import { moveAutomationPoint, type AutomationWindow } from './automation-view';

export interface AutomationEditGate { selectionPending: { current: boolean }; commandPending: { current: boolean }; gestureOwner: { current: HumanEditLease | undefined }; onBusy(value: boolean): void; clipboardOwner: { current: object | undefined }; onClipboardBusy(value: boolean): void }

interface AutomationGesture {
  lane: AutomationLane; original: AutomationPoint; preview: AutomationPoint; originals: AutomationPoint[]; previewPoints: AutomationPoint[]; view: AutomationWindow;
  originX: number; originY: number; bounds: DOMRect; snap: number;
  target: HTMLButtonElement; pointerId?: number; lease: HumanEditLease; phase: 'preview' | 'waiting' | 'sent';
}

export function useAutomationGesture({ project, lane, selectedIds, snapTicks, valueEditable = true, onApply, onSelectPoint, onMoved, notify, gate }: {
  project: AIMuseProject; lane: AutomationLane; selectedIds: string[]; snapTicks: number; valueEditable?: boolean;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
  onSelectPoint(id: string): void; onMoved(point: AutomationPoint, view: AutomationWindow): void; notify(message: string): void; gate: AutomationEditGate;
}) {
  const { commandPending: commandPendingRef, gestureOwner: gestureOwnerRef, onBusy } = gate;
  const current = useRef<AutomationGesture | undefined>(undefined);
  const owned = useRef<HumanEditLease | undefined>(undefined);
  const callbacks = useRef({ notify, onMoved, onBusy });
  useEffect(() => { callbacks.current = { notify, onMoved, onBusy }; }, [notify, onMoved, onBusy]);
  const [gesture, setGesture] = useState<AutomationGesture>();
  const [lockStatus, setLockStatus] = useState<HumanEditStatus>();
  const releaseCapture = (entry: AutomationGesture) => { if (entry.pointerId !== undefined && entry.target.hasPointerCapture(entry.pointerId)) entry.target.releasePointerCapture(entry.pointerId); };
  const finish = useCallback((lease: HumanEditLease) => { if (gestureOwnerRef.current === lease) { gestureOwnerRef.current = undefined; callbacks.current.onBusy(false); } }, [gestureOwnerRef]);
  const clear = useCallback(() => {
    const entry = current.current; current.current = undefined; setGesture(undefined);
    if (entry) { finish(entry.lease); releaseCapture(entry); }
  }, [finish]);
  const cancel = useCallback(() => {
    const entry = current.current; if (!entry || entry.phase === 'sent') return;
    clear(); void entry.lease.release();
  }, [clear]);
  const releaseLock = () => { if (current.current) cancel(); else void owned.current?.release(); };
  useLayoutEffect(() => {
    const entry = current.current;
    // Selection can change the controls' layout. Bind to that committed layout
    // once; subsequent scrolling/resizing still invalidates pointer geometry.
    if (entry?.phase === 'preview' && entry.pointerId !== undefined) current.current = { ...entry, bounds: entry.target.parentElement!.getBoundingClientRect() };
  }, [gesture?.lease]);
  useLayoutEffect(() => {
    // A canonical replacement invalidates previews and work waiting for a lease.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (current.current && current.current.lane.revision !== lane.revision) cancel();
  }, [lane.revision, cancel]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && current.current && current.current.phase !== 'sent') { event.preventDefault(); cancel(); } };
    const focus = (event: FocusEvent) => { if (event.target === current.current?.target) cancel(); };
    const lostCapture = (event: PointerEvent) => { if (current.current?.phase === 'preview' && current.current.pointerId === event.pointerId) cancel(); };
    window.addEventListener('blur', cancel); window.addEventListener('resize', cancel); window.addEventListener('focusout', focus); window.addEventListener('keydown', escape, true); window.addEventListener('lostpointercapture', lostCapture);
    return () => {
      window.removeEventListener('blur', cancel); window.removeEventListener('resize', cancel); window.removeEventListener('focusout', focus); window.removeEventListener('keydown', escape, true); window.removeEventListener('lostpointercapture', lostCapture);
      const entry = current.current; current.current = undefined; const lease = owned.current; owned.current = undefined;
      if (entry) { finish(entry.lease); releaseCapture(entry); } void lease?.release();
    };
  }, [project.id, lane.id, cancel, finish]);

  const create = (target: HTMLButtonElement, point: AutomationPoint, view: AutomationWindow): AutomationGesture | undefined => {
    if (current.current || gate.selectionPending.current || gate.clipboardOwner.current || commandPendingRef.current || gestureOwnerRef.current) return;
    let originals: AutomationPoint[];
    try { moveAutomationPoint(point, 0, 0, view.startTick + view.durationTicks, view.startTick); originals = selectedAutomationPoints(lane, selectedIds.includes(point.id) ? selectedIds : [point.id]); }
    catch (cause) { notify(cause instanceof Error ? cause.message : String(cause)); return; }
    const bounds = target.parentElement!.getBoundingClientRect(); if (!bounds.width || !bounds.height) return;
    target.focus(); if (gate.selectionPending.current || gate.clipboardOwner.current || commandPendingRef.current || gestureOwnerRef.current) return;
    void owned.current?.release();
    const lease = new HumanEditLease(window.aimuse, status => { if (owned.current === lease) setLockStatus(status); }, message => { if (owned.current === lease) { cancel(); callbacks.current.notify(message); } }, { edit: 'automation edit', object: 'point' });
    owned.current = lease; gestureOwnerRef.current = lease; onBusy(true);
    const next: AutomationGesture = { lane, original: point, preview: point, originals, previewPoints: originals, view: { ...view }, originX: 0, originY: 0, bounds,
      snap: snapTicks, target, lease, phase: 'preview' };
    current.current = next; setGesture(next); onSelectPoint(point.id);
    lease.start({ projectId: project.id, entityIds: [lane.id], ...(lane.target.kind === 'device' ? { parameter: { deviceId: lane.target.deviceId, parameterId: lane.target.parameterId } } : {}) }); return next;
  };
  const commit = (entry: AutomationGesture) => {
    if (entry.previewPoints.every((point, index) => point.tick === entry.originals[index].tick && point.value === entry.originals[index].value)) { clear(); void entry.lease.release(); return; }
    let operations;
    try { operations = automationPointsUpsert(entry.lane, entry.previewPoints); }
    catch (cause) { clear(); void entry.lease.release(); notify(cause instanceof Error ? cause.message : String(cause)); return; }
    if (!operations.length) { clear(); void entry.lease.release(); return; }
    const waiting = { ...entry, phase: 'waiting' as const }; current.current = waiting; setGesture(waiting); releaseCapture(entry);
    void entry.lease.commit(async () => {
      if (current.current !== waiting) return false;
      const bounds = waiting.target.parentElement?.getBoundingClientRect();
      if (document.activeElement !== waiting.target || !bounds || (['left', 'top', 'width', 'height'] as const).some(key => Math.abs(bounds[key] - waiting.bounds[key]) > 0.5)) { cancel(); return false; }
      const sent = { ...waiting, phase: 'sent' as const }; current.current = sent; setGesture(sent);
      const done = await onApply(transaction(project, entry.originals.length > 1 ? 'Move automation points' : 'Move automation point', operations), { preserveRevisions: true });
      if (done && current.current === sent) callbacks.current.onMoved(entry.preview, entry.view);
      return done;
    }).finally(() => { if (current.current?.lease === entry.lease) clear(); });
  };
  const begin = (event: ReactPointerEvent<HTMLButtonElement>, point: AutomationPoint, view: AutomationWindow) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const entry = create(event.currentTarget, point, view); if (!entry) return;
    event.preventDefault(); event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId);
    const next = { ...entry, pointerId: event.pointerId, originX: event.clientX, originY: event.clientY }; current.current = next; setGesture(next);
  };
  const move = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const entry = current.current; if (!entry || entry.phase !== 'preview' || event.pointerId !== entry.pointerId || entry.target !== event.currentTarget) return;
    event.preventDefault(); event.stopPropagation(); const bounds = entry.target.parentElement!.getBoundingClientRect();
    if ((['left', 'top', 'width', 'height'] as const).some(key => Math.abs(bounds[key] - entry.bounds[key]) > 0.5)) { cancel(); return; }
    const dx = event.clientX - entry.originX; const dy = event.clientY - entry.originY;
    const delta = Math.round(dx / entry.bounds.width * entry.view.durationTicks / entry.snap) * entry.snap;
    const ticks = Math.max(-Number.MAX_SAFE_INTEGER, Math.min(Number.MAX_SAFE_INTEGER, delta));
    const previewPoints = Math.hypot(dx, dy) < 4 ? entry.originals : moveAutomationPoints(entry.originals, ticks, valueEditable ? -dy / entry.bounds.height : 0, { id: entry.original.id, startTick: entry.view.startTick, endTick: entry.view.startTick + entry.view.durationTicks });
    const preview = previewPoints.find(point => point.id === entry.original.id)!;
    const next = { ...entry, preview, previewPoints }; current.current = next; setGesture(next);
  };
  const end = (event: ReactPointerEvent<HTMLButtonElement>) => {
    move(event); const entry = current.current; if (!entry || entry.phase !== 'preview' || event.pointerId !== entry.pointerId || entry.target !== event.currentTarget) return;
    event.preventDefault(); event.stopPropagation(); commit(entry);
  };
  const pointerCancel = (event: ReactPointerEvent<HTMLButtonElement>) => { const entry = current.current; if (entry?.phase === 'preview' && entry.pointerId === event.pointerId && entry.target === event.currentTarget) cancel(); };
  const nudge = (target: HTMLButtonElement, point: AutomationPoint, ticks: number, value: number, view: AutomationWindow) => {
    const entry = create(target, point, view); if (entry) { const previewPoints = moveAutomationPoints(entry.originals, ticks, value); commit({ ...entry, previewPoints, preview: previewPoints.find(point => point.id === entry.original.id)! }); }
  };
  return { gesture, lockStatus, begin, move, end, cancel: pointerCancel, nudge, releaseLock };
}
