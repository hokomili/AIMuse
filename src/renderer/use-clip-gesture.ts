import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { AIMuseProject, Clip, ProjectOperation, ProjectTransaction } from '@aimuse/core';
import { transaction, type UiEditOptions } from './editor-helpers';
import { HumanEditLease, type HumanEditStatus } from './human-edit-lease';
import { clipDeletionSubject } from './clip-group-deletion';
import { clipStepSubject, clipTrimStepSubject, type ClipGroupMember } from './clip-group-edits';

interface ClipGesture {
  projectId: string; clipId: string; trackId: string; name: string; revision: number;
  originX: number; originTick: number; previewTick: number; durationTicks: number; ticksPerPixel: number; snapTicks: number;
  pointerId: number; target: HTMLDivElement; lease: HumanEditLease;
}
type ClipLockStatus = HumanEditStatus & { clipIds: string[]; trackIds: string[] };

export function useClipGesture({ project, visibleTrackIds, onApply, onSelectClip, onDeleteClip, notify, blocked, onBegin }: {
  project: AIMuseProject; visibleTrackIds: ReadonlySet<string>; onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
  onSelectClip(clip: Clip): void; onDeleteClip(clip: Clip): void; notify(message: string): void; blocked?(): boolean; onBegin?(): void;
}) {
  const current = useRef<ClipGesture | undefined>(undefined);
  const mounted = useRef(true);
  const owned = useRef<{ members: ClipGroupMember[]; lease: HumanEditLease; deleting?: boolean } | undefined>(undefined);
  const pending = useRef<HumanEditLease | undefined>(undefined);
  const keyboardTarget = useRef<{ lease: HumanEditLease; element: HTMLElement } | undefined>(undefined);
  const [gesture, setGesture] = useState<ClipGesture>();
  const [lockStatus, setLockStatus] = useState<ClipLockStatus>();
  const clear = useCallback(() => {
    const previous = current.current; current.current = undefined; setGesture(undefined);
    if (previous?.target.hasPointerCapture(previous.pointerId)) previous.target.releasePointerCapture(previous.pointerId);
  }, []);
  const releaseLock = useCallback(() => {
    clear(); void owned.current?.lease.release(); owned.current = undefined; pending.current = undefined; keyboardTarget.current = undefined;
  }, [clear]);
  useEffect(() => {
    mounted.current = true;
    const cancelPending = () => { if (current.current || pending.current) releaseLock(); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && (current.current || pending.current)) { event.preventDefault(); releaseLock(); } };
    const lostCapture = (event: PointerEvent) => { if (current.current?.pointerId === event.pointerId) releaseLock(); };
    const changedFocus = (event: FocusEvent) => {
      const target = keyboardTarget.current;
      if (target && pending.current === target.lease && event.target instanceof Node && !target.element.contains(event.target)) releaseLock();
    };
    window.addEventListener('blur', cancelPending); window.addEventListener('keydown', escape); window.addEventListener('lostpointercapture', lostCapture);
    window.addEventListener('focusin', changedFocus);
    return () => {
      mounted.current = false;
      window.removeEventListener('blur', cancelPending); window.removeEventListener('keydown', escape); window.removeEventListener('lostpointercapture', lostCapture);
      window.removeEventListener('focusin', changedFocus);
      const lease = owned.current?.lease; owned.current = undefined; pending.current = undefined; keyboardTarget.current = undefined; void lease?.release();
      const previous = current.current; current.current = undefined;
      if (previous?.target.hasPointerCapture(previous.pointerId)) previous.target.releasePointerCapture(previous.pointerId);
    };
  }, [project.id, releaseLock]);

  useEffect(() => {
    const active = owned.current; if (!active) return;
    // An observed removal is expected once this owned delete has been dispatched.
    // Keep its original range protected through the reply and bounded grace period.
    const valid = active.members.every(member => {
      const clip = project.clips[member.clipId]; const trackId = clip?.trackId ?? (active.deleting ? member.trackId : undefined);
      return trackId && project.tracks[trackId] && (active.members.length > 1 || visibleTrackIds.has(trackId) && !project.tracks[trackId].collapsed);
    });
    if (valid) return;
    const previous = current.current; current.current = undefined; owned.current = undefined; pending.current = undefined; keyboardTarget.current = undefined;
    if (previous?.target.hasPointerCapture(previous.pointerId)) previous.target.releasePointerCapture(previous.pointerId);
    // Invalidate the external lease synchronously; asynchronous settlement belongs only to this release.
    void active.lease.release().then(() => { if (mounted.current && !owned.current) { setGesture(undefined); setLockStatus(undefined); } });
  }, [project, visibleTrackIds]);

  const createLease = (clip: Clip, edit = 'clip move', members: ClipGroupMember[] = [{ clipId: clip.id, trackId: clip.trackId, revision: clip.revision }]) => {
    onBegin?.();
    void owned.current?.lease.release();
    const lease = new HumanEditLease(window.aimuse, status => {
      if (owned.current?.lease === lease) setLockStatus(status ? { ...status, clipIds: members.map(member => member.clipId), trackIds: [...new Set(members.map(member => member.trackId))] } : undefined);
    }, message => { if (owned.current?.lease === lease) { clear(); notify(message); } }, { edit, object: members.length > 1 ? 'clips' : 'clip' });
    owned.current = { members, lease };
    return lease;
  };
  const startLease = (lease: HumanEditLease, clip: Clip) => lease.start({ projectId: project.id, entityIds: [clip.id], range: { trackId: clip.trackId, startTick: clip.startTick, endTick: clip.startTick + clip.durationTicks } });
  const commit = (lease: HumanEditLease, edit: ProjectTransaction, completed?: () => void, deleting = false) => {
    pending.current = lease;
    return lease.commit(async () => {
      if (deleting && owned.current?.lease === lease) owned.current.deleting = true;
      const success = await onApply(edit, { preserveRevisions: true });
      if (!success && owned.current?.lease === lease) owned.current.deleting = false;
      if (success && owned.current?.lease === lease) {
        if (keyboardTarget.current?.lease === lease) keyboardTarget.current = undefined;
        completed?.();
      }
      return success;
    }).finally(() => {
      if (pending.current === lease) pending.current = undefined;
      if (keyboardTarget.current?.lease === lease) keyboardTarget.current = undefined;
    });
  };
  const begin = (event: ReactPointerEvent<HTMLDivElement>, clip: Clip, ticksPerPixel: number, snapTicks: number) => {
    if (event.button !== 0 || blocked?.() || current.current || pending.current) return;
    event.preventDefault(); event.stopPropagation(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId);
    const lease = createLease(clip);
    const next: ClipGesture = { projectId: project.id, clipId: clip.id, trackId: clip.trackId, name: clip.name, revision: clip.revision, originX: event.clientX, originTick: clip.startTick, previewTick: clip.startTick, durationTicks: clip.durationTicks, ticksPerPixel, snapTicks, pointerId: event.pointerId, target: event.currentTarget, lease };
    current.current = next; setGesture(next); onSelectClip(clip);
    startLease(lease, clip);
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const previous = current.current; if (!previous || previous.pointerId !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    const dx = event.clientX - previous.originX;
    const rawTick = previous.originTick + dx * previous.ticksPerPixel;
    const lastGridTick = Math.floor((Number.MAX_SAFE_INTEGER - previous.durationTicks) / previous.snapTicks) * previous.snapTicks;
    const previewTick = Math.abs(dx) < 4 ? previous.originTick : Math.max(0, Math.min(lastGridTick, Math.round(rawTick / previous.snapTicks) * previous.snapTicks));
    const next = { ...previous, previewTick }; current.current = next; setGesture(next);
  };
  const end = (event: ReactPointerEvent<HTMLDivElement>) => {
    const previous = current.current; if (!previous || previous.pointerId !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation(); clear();
    if (previous.projectId !== project.id || previous.previewTick === previous.originTick) { void previous.lease.release(); return; }
    void commit(previous.lease, transaction(project, `Move “${previous.name}”`, [{ kind: 'clip.move', clipId: previous.clipId, trackId: previous.trackId, startTick: previous.previewTick, expectedRevision: previous.revision }]));
  };
  const cancel = (event: ReactPointerEvent<HTMLDivElement>) => { if (current.current?.pointerId === event.pointerId) releaseLock(); };
  const keyboardEdit = (clip: Clip, action: 'left' | 'right' | 'delete', step: number, element: HTMLElement) => {
    if (blocked?.() || current.current || pending.current) return;
    const startTick = action === 'left' ? Math.max(0, (Math.ceil(clip.startTick / step) - 1) * step) : (Math.floor(clip.startTick / step) + 1) * step;
    if (action !== 'delete' && (startTick === clip.startTick || startTick > Number.MAX_SAFE_INTEGER - clip.durationTicks)) return;
    const operation: ProjectOperation = action === 'delete'
      ? { kind: 'clip.delete', clipId: clip.id, expectedRevision: clip.revision }
      : { kind: 'clip.move', clipId: clip.id, trackId: clip.trackId, startTick, expectedRevision: clip.revision };
    const lease = createLease(clip, action === 'delete' ? 'clip deletion' : 'clip move');
    keyboardTarget.current = { lease, element }; onSelectClip(clip); startLease(lease, clip);
    void commit(lease, transaction(project, `${action === 'delete' ? 'Delete' : 'Move'} “${clip.name}”`, [operation]), () => {
      if (action === 'delete') onDeleteClip(clip); else onSelectClip({ ...clip, startTick });
    }, action === 'delete');
  };
  const deleteClips = (ids: readonly string[], element: HTMLElement) => {
    if (blocked?.() || current.current || pending.current) return;
    const subject = clipDeletionSubject(project, ids); if (!subject) { notify('Select at least two current clips with valid timing to delete the group.'); return; }
    const first = { ...project.clips[subject.members[0].clipId] };
    const lease = createLease(first, 'selected clip deletion', subject.members); keyboardTarget.current = { lease, element }; lease.start(subject.request);
    void commit(lease, transaction(project, `Delete ${subject.members.length} selected clips`, subject.operations), () => onDeleteClip(first), true);
  };
  const moveClips = (ids: readonly string[], direction: -1 | 1, stepTicks: number, element: HTMLElement) => {
    if (blocked?.() || current.current || pending.current) return;
    const subject = clipStepSubject(project, ids, direction, stepTicks); if (!subject) return;
    const first = project.clips[subject.members[0].clipId]; const lease = createLease(first, 'selected clip movement', subject.members); keyboardTarget.current = { lease, element }; lease.start(subject.request);
    void commit(lease, transaction(project, `Move ${subject.members.length} selected clips by ${subject.offsetTicks} ticks`, subject.operations));
  };
  const trimClips = (ids: readonly string[], direction: -1 | 1, stepTicks: number, element: HTMLElement) => {
    if (blocked?.() || current.current || pending.current) return;
    const subject = clipTrimStepSubject(project, ids, direction, stepTicks); if (!subject) return;
    const first = project.clips[subject.members[0].clipId]; const lease = createLease(first, 'selected clip end trimming', subject.members); keyboardTarget.current = { lease, element }; lease.start(subject.request);
    void commit(lease, transaction(project, `Trim ${subject.members.length} selected clip ends by ${subject.offsetTicks} ticks`, subject.operations));
  };
  return { gesture, lockStatus, begin, move, end, cancel, releaseLock, keyboardEdit, deleteClips, moveClips, trimClips, isPending: () => Boolean(blocked?.() || current.current || pending.current) };
}
