import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { AIMuseProject, MidiClip, ProjectTransaction } from '@aimuse/core';
import { transaction, type UiEditOptions } from './editor-helpers';
import { HumanEditLease, type HumanEditStatus } from './human-edit-lease';
import { midiEventsMove, moveMidiEvents, previewMidiEventsDrag, type MidiEventKind, type MidiEventPosition, type IdentifiedMidiEventPosition } from './midi-event-gesture';
import { selectedMidiEvents } from './midi-event-phrase';
import type { MidiEventWindow } from './midi-event-view';
import { snapTickDelta } from './time-grid';

interface EventGesture {
  clip: MidiClip; eventId: string; originals: IdentifiedMidiEventPosition[]; preview: MidiEventPosition; previews: IdentifiedMidiEventPosition[]; view: MidiEventWindow;
  target: HTMLButtonElement; pointerId?: number; originX: number; originY: number; bounds: DOMRect; snapTicks: number;
  lease: HumanEditLease; phase: 'preview' | 'waiting' | 'sent';
}

export function useMidiEventGesture({ project, clip, kind, selectedIds, snapTicks, pending: pendingRef, onBusy, onApply, onSelect, onMoved, notify }: {
  project: AIMuseProject; clip: MidiClip; kind: MidiEventKind; selectedIds: string[]; snapTicks: number; pending: { current: boolean }; onBusy(value: boolean): void;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>; onSelect(id: string): void; onMoved(position: MidiEventPosition, view: MidiEventWindow): void; notify(message: string): void;
}) {
  const current = useRef<EventGesture | undefined>(undefined);
  const owned = useRef<HumanEditLease | undefined>(undefined);
  const callbacks = useRef({ onBusy, onMoved, notify });
  useEffect(() => { callbacks.current = { onBusy, onMoved, notify }; }, [onBusy, onMoved, notify]);
  const [gesture, setGesture] = useState<EventGesture>();
  const [lockStatus, setLockStatus] = useState<HumanEditStatus>();
  useLayoutEffect(() => {
    const entry = current.current;
    // Selecting the point can add a range hint or clear an old error. Capture that
    // committed layout once; later geometry changes still cancel the gesture.
    if (entry && entry.phase !== 'sent') current.current = { ...entry, bounds: entry.target.parentElement!.getBoundingClientRect() };
  }, [gesture?.lease]);
  const releaseCapture = (entry: EventGesture) => { if (entry.pointerId !== undefined && entry.target.hasPointerCapture(entry.pointerId)) entry.target.releasePointerCapture(entry.pointerId); };
  const clear = useCallback(() => {
    const entry = current.current; current.current = undefined; setGesture(undefined);
    if (entry) { pendingRef.current = false; callbacks.current.onBusy(false); releaseCapture(entry); }
  }, [pendingRef]);
  const cancel = useCallback(() => {
    const entry = current.current;
    if (!entry || entry.phase === 'sent') return;
    clear(); void entry.lease.release();
  }, [clear]);
  const releaseLock = () => { if (current.current) cancel(); else void owned.current?.release(); };
  useEffect(() => {
    // A new canonical clip invalidates any preview or edit waiting for its lease.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (current.current && current.current.clip.revision !== clip.revision) cancel();
  }, [clip.revision, cancel]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && current.current && current.current.phase !== 'sent') { event.preventDefault(); cancel(); } };
    const focus = (event: FocusEvent) => { if (event.target === current.current?.target) cancel(); };
    window.addEventListener('keydown', escape, true); window.addEventListener('blur', cancel); window.addEventListener('resize', cancel); window.addEventListener('focusout', focus);
    return () => {
      window.removeEventListener('keydown', escape, true); window.removeEventListener('blur', cancel); window.removeEventListener('resize', cancel); window.removeEventListener('focusout', focus);
      const entry = current.current; current.current = undefined; const lease = owned.current; owned.current = undefined;
      if (entry) { pendingRef.current = false; callbacks.current.onBusy(false); releaseCapture(entry); }
      void lease?.release();
    };
  }, [project.id, clip.id, kind, cancel, pendingRef]);

  const create = (target: HTMLButtonElement, eventId: string, view: MidiEventWindow): EventGesture | undefined => {
    if (pendingRef.current || current.current) return;
    const original = kind === 'control' ? clip.controls[eventId] : clip.pitchBends[eventId];
    if (!original) return;
    let originals: IdentifiedMidiEventPosition[];
    try { snapTickDelta(0, snapTicks); originals = selectedMidiEvents(clip, kind, selectedIds.includes(eventId) ? selectedIds : [eventId]).map(({ id, tick, value }) => ({ id, tick, value })); moveMidiEvents(originals, kind, 0, 0, { eventId, startTick: view.startTick, endTick: view.startTick + view.durationTicks }); }
    catch (cause) { notify(cause instanceof Error ? cause.message : String(cause)); return; }
    const bounds = target.parentElement!.getBoundingClientRect(); if (!bounds.width || !bounds.height) return;
    target.focus();
    // Focusing the point may submit a previously focused numeric draft.
    if (pendingRef.current || current.current) return;
    onSelect(eventId); notify(''); pendingRef.current = true; onBusy(true);
    void owned.current?.release();
    const lease = new HumanEditLease(window.aimuse, status => { if (owned.current === lease) setLockStatus(status); }, message => {
      if (owned.current === lease) { cancel(); callbacks.current.notify(message); }
    }, { edit: 'MIDI event edit', object: 'event' });
    owned.current = lease;
    const next: EventGesture = { clip, eventId, originals, preview: original, previews: originals, view: { ...view }, target, bounds, snapTicks, originX: 0, originY: 0, lease, phase: 'preview' };
    current.current = next; setGesture(next);
    lease.start({ projectId: project.id, entityIds: [clip.id], range: { trackId: clip.trackId, startTick: clip.startTick, endTick: clip.startTick + clip.durationTicks } });
    return next;
  };
  const commit = (entry: EventGesture) => {
    const operations = midiEventsMove(entry.clip, kind, entry.previews);
    if (!operations.length) { clear(); void entry.lease.release(); return; }
    const waiting = { ...entry, phase: 'waiting' as const }; current.current = waiting; setGesture(waiting); releaseCapture(entry);
    void entry.lease.commit(async () => {
      const active = current.current;
      if (active?.lease !== entry.lease || active.phase !== 'waiting') return false;
      const bounds = active.target.parentElement?.getBoundingClientRect();
      if (!active.target.isConnected || document.activeElement !== active.target || !bounds || (['left', 'top', 'width', 'height'] as const).some(key => Math.abs(bounds[key] - active.bounds[key]) > 0.5)) {
        cancel(); callbacks.current.notify('MIDI event movement cancelled because the graph or focus changed. Try the gesture again.'); return false;
      }
      const sent = { ...active, phase: 'sent' as const }; current.current = sent; setGesture(sent);
      const done = await onApply(transaction(project, entry.originals.length > 1 ? 'Move MIDI events' : kind === 'control' ? 'Move MIDI controller' : 'Move pitch bend', operations), { preserveRevisions: true });
      if (done && current.current === sent) callbacks.current.onMoved(entry.preview, entry.view);
      if (!done && current.current === sent) callbacks.current.notify('MIDI event edit was not saved. Review the current values and try again.');
      return done;
    }).finally(() => { if (current.current?.lease === entry.lease) clear(); });
  };
  const begin = (event: ReactPointerEvent<HTMLButtonElement>, eventId: string, view: MidiEventWindow) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey) return;
    const entry = create(event.currentTarget, eventId, view); if (!entry) return;
    event.preventDefault(); event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId);
    const next = { ...entry, pointerId: event.pointerId, originX: event.clientX, originY: event.clientY }; current.current = next; setGesture(next);
  };
  const move = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const entry = current.current; if (!entry || entry.phase !== 'preview' || entry.pointerId !== event.pointerId || entry.target !== event.currentTarget) return;
    event.preventDefault(); event.stopPropagation(); const bounds = entry.target.parentElement!.getBoundingClientRect();
    if ((['left', 'top', 'width', 'height'] as const).some(key => Math.abs(bounds[key] - entry.bounds[key]) > 0.5)) { cancel(); return; }
    const previews = previewMidiEventsDrag(entry.originals, kind, entry.eventId, event.clientX - entry.originX, event.clientY - entry.originY, entry.bounds.width, entry.bounds.height, entry.view.startTick + entry.view.durationTicks, entry.view.startTick, entry.snapTicks);
    const next = { ...entry, previews, preview: previews.find(event => event.id === entry.eventId)! }; current.current = next; setGesture(next);
  };
  const end = (event: ReactPointerEvent<HTMLButtonElement>) => {
    move(event); const entry = current.current;
    if (!entry || entry.phase !== 'preview' || entry.pointerId !== event.pointerId || entry.target !== event.currentTarget) return;
    event.preventDefault(); event.stopPropagation(); commit(entry);
  };
  const pointerCancel = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const entry = current.current; if (entry?.phase === 'preview' && entry.pointerId === event.pointerId && entry.target === event.currentTarget) cancel();
  };
  const nudge = (target: HTMLButtonElement, eventId: string, ticks: number, value: number, view: MidiEventWindow) => {
    const entry = create(target, eventId, view); if (!entry) return;
    const previews = moveMidiEvents(entry.originals, kind, ticks, value); commit({ ...entry, previews, preview: previews.find(event => event.id === entry.eventId)! });
  };
  return { gesture, lockStatus, begin, move, end, pointerCancel, nudge, releaseLock };
}
