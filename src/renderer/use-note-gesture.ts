import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { AIMuseProject, MidiClip, MidiNote, ProjectTransaction } from '@aimuse/core';
import { makeNote, transaction, type UiEditOptions } from './editor-helpers';
import { HumanEditLease, type HumanEditStatus } from './human-edit-lease';
import { noteGroupUpdates, previewNoteGroup, previewNoteVelocities, selectedNotes, type NotePreview } from './midi-note-group';

interface NoteGesture {
  clip: MidiClip; notes: MidiNote[]; mode: 'draw' | 'move' | 'resize' | 'velocity';
  originX: number; originY: number; gridWidth: number; rowHeight: number; gridTicks: number; topPitch: number; viewStartTick: number; snapTicks: number;
  original: Pick<MidiNote, 'startTick' | 'durationTicks' | 'pitch'>;
  bounds: DOMRect;
  preview: NotePreview;
  target: HTMLElement; pointerId: number;
  lease: HumanEditLease;
}

export function useNoteGesture({ project, clip, selectedNoteIds, onApply, onSelectNote, notify }: { project: AIMuseProject; clip?: MidiClip; selectedNoteIds: string[]; onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>; onSelectNote(id?: string, preserve?: boolean): void; notify(message: string): void }) {
  const current = useRef<NoteGesture | undefined>(undefined);
  const leaseRef = useRef<HumanEditLease | undefined>(undefined);
  const pending = useRef<HumanEditLease | undefined>(undefined);
  const [pendingLease, setPendingLease] = useState<HumanEditLease>();
  const keyboardTarget = useRef<{ lease: HumanEditLease; element: HTMLElement } | undefined>(undefined);
  const [gesture, setGesture] = useState<NoteGesture>();
  const [lockStatus, setLockStatus] = useState<HumanEditStatus>();
  const clear = useCallback(() => {
    const previous = current.current; current.current = undefined; setGesture(undefined);
    if (previous?.target.hasPointerCapture(previous.pointerId)) previous.target.releasePointerCapture(previous.pointerId);
  }, []);
  const releaseLock = useCallback(() => {
    clear(); void leaseRef.current?.release(); leaseRef.current = undefined; pending.current = undefined; setPendingLease(undefined); keyboardTarget.current = undefined;
  }, [clear]);
  const cancel = (event?: ReactPointerEvent<HTMLElement>) => { if (current.current && (!event || current.current.pointerId === event.pointerId && current.current.target === event.currentTarget)) releaseLock(); };
  useEffect(() => {
    // An external snapshot invalidates an unsent velocity or drawing preview.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if ((current.current?.mode === 'velocity' || current.current?.mode === 'draw') && current.current.clip.revision !== clip?.revision) releaseLock();
  }, [clip?.revision, releaseLock]);
  useEffect(() => {
    const blur = () => { if (current.current || pending.current) releaseLock(); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && (current.current || pending.current)) { event.preventDefault(); releaseLock(); } };
    const changedFocus = (event: FocusEvent) => {
      const target = keyboardTarget.current;
      if (target && pending.current === target.lease && event.target !== target.element) releaseLock();
    };
    const resize = () => { if ((current.current?.mode === 'velocity' || current.current?.mode === 'draw')) releaseLock(); };
    const lostFocus = (event: FocusEvent) => {
      if ((current.current?.mode === 'velocity' || current.current?.mode === 'draw') && event.target === current.current.target) { releaseLock(); return; }
      const target = keyboardTarget.current;
      if (target && pending.current === target.lease && event.target === target.element) releaseLock();
    };
    window.addEventListener('blur', blur); window.addEventListener('keydown', escape); window.addEventListener('focusin', changedFocus); window.addEventListener('focusout', lostFocus); window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('blur', blur); window.removeEventListener('keydown', escape); window.removeEventListener('focusin', changedFocus); window.removeEventListener('focusout', lostFocus); window.removeEventListener('resize', resize);
      const lease = leaseRef.current; leaseRef.current = undefined; pending.current = undefined; keyboardTarget.current = undefined; void lease?.release();
      const previous = current.current; current.current = undefined;
      if (previous?.target.hasPointerCapture(previous.pointerId)) previous.target.releasePointerCapture(previous.pointerId);
    };
  }, [project.id, clip?.id, releaseLock]);
  const createLease = () => {
    void leaseRef.current?.release();
    const lease = new HumanEditLease(window.aimuse, status => { if (leaseRef.current === lease) setLockStatus(status); }, message => {
      if (leaseRef.current === lease) { clear(); notify(message); }
    });
    leaseRef.current = lease;
    return lease;
  };
  const startLease = (lease: HumanEditLease, target: MidiClip) => lease.start({ projectId: project.id, entityIds: [target.id], range: { trackId: target.trackId, startTick: target.startTick, endTick: target.startTick + target.durationTicks } });
  const commit = (lease: HumanEditLease, edit: ProjectTransaction) => {
    pending.current = lease; setPendingLease(lease);
    return lease.commit(async () => {
      const success = await onApply(edit, { preserveRevisions: true });
      if (keyboardTarget.current?.lease === lease) keyboardTarget.current = undefined;
      return success;
    }).finally(() => {
      if (pending.current === lease) { pending.current = undefined; setPendingLease(undefined); }
      if (keyboardTarget.current?.lease === lease) keyboardTarget.current = undefined;
    });
  };
  const begin = (event: ReactPointerEvent<HTMLElement>, note: MidiNote, gridTicks: number, topPitch: number, viewStartTick: number, snapTicks: number, velocity = false) => {
    if (!clip || event.button !== 0 || current.current || pending.current) return;
    const grid = (velocity ? event.currentTarget.closest('.velocity-lane')! : event.currentTarget.parentElement!).getBoundingClientRect();
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!grid.width || !grid.height) return;
    let notes: MidiNote[]; let preview: NotePreview;
    try { notes = selectedNotes(clip, selectedNoteIds.includes(note.id) ? selectedNoteIds : [note.id]); preview = velocity ? previewNoteVelocities(notes, 0) : previewNoteGroup(notes, 'move', 0); }
    catch (cause) { notify(cause instanceof Error ? cause.message : String(cause)); return; }
    event.preventDefault(); event.stopPropagation(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId);
    const lease = createLease();
    const original = { startTick: note.startTick, durationTicks: note.durationTicks, pitch: note.pitch };
    const next: NoteGesture = { clip, notes, mode: velocity ? 'velocity' : event.clientX >= bounds.right - Math.min(6, bounds.width / 3) ? 'resize' : 'move', originX: event.clientX, originY: event.clientY, gridWidth: grid.width, rowHeight: grid.height / 25, gridTicks, topPitch, viewStartTick, snapTicks, original, bounds: grid, preview, target: event.currentTarget, pointerId: event.pointerId, lease };
    current.current = next; setGesture(next); onSelectNote(note.id, true);
    startLease(lease, clip);
  };
  const draw = (event: ReactPointerEvent<HTMLDivElement>, gridTicks: number, topPitch: number, viewStartTick: number, snapTicks: number) => {
    if (!clip || current.current || pending.current || event.target !== event.currentTarget || event.button !== 0 || event.altKey) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const rowHeight = bounds.height / 25;
    const pitch = topPitch - Math.floor((event.clientY - bounds.top) / rowHeight);
    const tick = viewStartTick + (event.clientX - bounds.left) / bounds.width * gridTicks;
    const limit = Math.min(clip.durationTicks, (clip.loopEnabled && clip.loopLengthTicks) || clip.durationTicks);
    if (tick >= limit) { notify('Draw inside the first loop or extend this clip.'); return; }
    const startTick = Math.max(0, Math.floor(tick / snapTicks) * snapTicks);
    const note = makeNote(startTick, pitch, Math.min(limit - startTick, snapTicks === 1 ? 480 : snapTicks));
    event.preventDefault(); event.stopPropagation(); event.currentTarget.focus({ preventScroll: true }); event.currentTarget.setPointerCapture(event.pointerId);
    const lease = createLease();
    const next: NoteGesture = { clip, notes: [note], mode: 'draw', original: note, preview: {}, bounds,
      originX: event.clientX, originY: event.clientY, gridWidth: bounds.width, rowHeight, gridTicks, topPitch, viewStartTick,
      snapTicks, target: event.currentTarget, pointerId: event.pointerId, lease };
    current.current = next; setGesture(next); startLease(lease, clip);
  };
  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const previous = current.current; if (!previous || previous.pointerId !== event.pointerId || previous.target !== event.currentTarget) return;
    event.preventDefault(); event.stopPropagation();
    const dx = event.clientX - previous.originX; const dy = event.clientY - previous.originY;
    if (previous.mode === 'draw') {
      const bounds = previous.target.getBoundingClientRect();
      if (previous.clip.revision !== clip?.revision || (['left', 'top', 'width', 'height'] as const).some(key => Math.abs(bounds[key] - previous.bounds[key]) > 0.5)) {
        releaseLock(); return;
      }
      const { original, snapTicks } = previous;
      const limit = Math.min(clip.durationTicks, (clip.loopEnabled && clip.loopLengthTicks) || clip.durationTicks);
      const edge = Math.round((previous.viewStartTick + (event.clientX - bounds.left) / bounds.width * previous.gridTicks) / snapTicks) * snapTicks;
      const startTick = dx < -3 ? Math.max(0, Math.min(original.startTick, edge)) : original.startTick;
      const endTick = Math.min(limit, Math.max(original.startTick + (snapTicks === 1 && dx > 3 ? 1 : original.durationTicks), dx > 3 ? edge : 0));
      const next = { ...previous, notes: [{ ...previous.notes[0], startTick, durationTicks: endTick - startTick }] };
      current.current = next; setGesture(next); return;
    }
    if (previous.mode === 'velocity') {
      const bounds = previous.target.closest('.velocity-lane')!.getBoundingClientRect();
      if ((['left', 'top', 'width', 'height'] as const).some(key => Math.abs(bounds[key] - previous.bounds[key]) > 0.5)) { releaseLock(); return; }
      const preview = previewNoteVelocities(previous.notes, Math.abs(dy) < 4 ? 0 : -dy / previous.bounds.height);
      const next = { ...previous, preview }; current.current = next; setGesture(next); return;
    }
    const ticks = Math.hypot(dx, dy) < 4 ? 0 : Math.max(-Number.MAX_SAFE_INTEGER, Math.min(Number.MAX_SAFE_INTEGER, Math.round(dx / previous.gridWidth * previous.gridTicks / previous.snapTicks) * previous.snapTicks));
    const pitchSteps = Math.hypot(dx, dy) < 4 ? 0 : Math.round(dy / previous.rowHeight);
    const pitch = Math.max(previous.topPitch - 24 - previous.original.pitch, Math.min(previous.topPitch - previous.original.pitch, -pitchSteps));
    const preview = previewNoteGroup(previous.notes, previous.mode, ticks, pitch);
    const next = { ...previous, preview }; current.current = next; setGesture(next);
  };
  const end = (event: ReactPointerEvent<HTMLElement>) => {
    move(event);
    const previous = current.current; if (!previous || previous.pointerId !== event.pointerId || previous.target !== event.currentTarget || !clip) return;
    event.preventDefault(); event.stopPropagation(); clear();
    if (previous.mode === 'draw') {
      const note = previous.notes[0];
      keyboardTarget.current = { lease: previous.lease, element: previous.target };
      void commit(previous.lease, transaction(project, 'Draw MIDI note', [
        { kind: 'midi.note.add', clipId: previous.clip.id, note, expectedRevision: previous.clip.revision },
      ])).then(done => { if (done && leaseRef.current === previous.lease) onSelectNote(note.id); });
      return;
    }
    const operations = noteGroupUpdates(previous.clip, previous.preview);
    if (!operations.length) { void previous.lease.release(); return; }
    const label = previous.mode === 'velocity' ? 'Change MIDI note velocities' : `${previous.mode === 'resize' ? 'Resize' : 'Move'} MIDI ${previous.notes.length > 1 ? 'notes' : 'note'}`;
    if (previous.mode === 'velocity') keyboardTarget.current = { lease: previous.lease, element: previous.target };
    void commit(previous.lease, transaction(project, label, operations));
  };
  const nudge = (ticks: number, pitch: number, element: HTMLElement, focusedNoteId?: string) => {
    if (!clip || current.current || pending.current) return;
    const ids = focusedNoteId && !selectedNoteIds.includes(focusedNoteId) ? [focusedNoteId] : selectedNoteIds;
    if (!ids.length) return;
    try {
      const notes = selectedNotes(clip, ids);
      const operations = noteGroupUpdates(clip, previewNoteGroup(notes, 'move', ticks, pitch));
      if (focusedNoteId) onSelectNote(focusedNoteId, true);
      if (!operations.length) return;
      const lease = createLease(); keyboardTarget.current = { lease, element }; startLease(lease, clip);
      void commit(lease, transaction(project, `Nudge MIDI ${notes.length > 1 ? 'notes' : 'note'}`, operations));
    } catch (cause) { notify(cause instanceof Error ? cause.message : String(cause)); }
  };
  const nudgeVelocity = (change: number | 'min' | 'max', element: HTMLElement, focusedNoteId: string) => {
    if (!clip || current.current || pending.current) return;
    const ids = selectedNoteIds.includes(focusedNoteId) ? selectedNoteIds : [focusedNoteId];
    try {
      const notes = selectedNotes(clip, ids); const note = clip.notes[focusedNoteId];
      const delta = typeof change === 'number' ? change : (change === 'max' ? 1 : 0) - note.velocity;
      const operations = noteGroupUpdates(clip, previewNoteVelocities(notes, delta));
      onSelectNote(focusedNoteId, true); if (!operations.length) return;
      const lease = createLease(); keyboardTarget.current = { lease, element }; startLease(lease, clip);
      void commit(lease, transaction(project, 'Change MIDI note velocities', operations));
    } catch (cause) { notify(cause instanceof Error ? cause.message : String(cause)); }
  };
  return { gesture, lockStatus, busy: Boolean(gesture) || Boolean(pendingLease) || lockStatus?.phase === 'acquiring' || lockStatus?.phase === 'committing', begin, draw, move, end, cancel, releaseLock, nudge, nudgeVelocity, beginVelocity: (event: ReactPointerEvent<HTMLElement>, note: MidiNote, gridTicks: number, topPitch: number, viewStartTick: number) => begin(event, note, gridTicks, topPitch, viewStartTick, 1, true) };
}
