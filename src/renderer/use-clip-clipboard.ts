import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { AIMuseProject, ProjectTransaction } from '@aimuse/core';
import { validateClipClipboard, type ClipClipboard } from '../common/clip-clipboard';
import { buildClipClipboardPaste, clipClipboardNeedsTrackChoice, captureClipClipboard, clipClipboardCutCurrent, clipClipboardPasteReferencesCurrent, placeClipClipboardPaste, prepareClipClipboardCut, type ClipClipboardCut, type ClipClipboardPaste } from './clip-clipboard-edits';
import { HumanEditLease, type HumanEditStatus } from './human-edit-lease';
import { transaction, type UiEditOptions } from './editor-helpers';

interface PasteTarget { id: string; name: string; kind: string; revision: number; createdAt: string; createdBy: string }
interface PasteDraft { template?: ClipClipboardPaste; transfer?: { phrase: ClipClipboard; targets: PasteTarget[]; targetTrackId: string }; destination: string; error?: string; retryRequired?: boolean }
type Busy = 'copy' | 'cut' | 'read' | 'draft' | 'saving';
interface Owner { kind: 'copy' | 'cut' | 'paste'; phase: 'io' | 'draft' | 'saving'; projectId: string; ids: readonly string[]; anchor: HTMLElement; cancelled: boolean; dispatched: boolean; copied?: boolean; completed?: boolean; acknowledged?: boolean; commitFinished?: boolean; failure?: string; cut?: ClipClipboardCut; paste?: ClipClipboardPaste; timer?: ReturnType<typeof setTimeout> }
type ClipClipboardLockStatus = HumanEditStatus & { clipIds: string[]; trackIds: string[] };

export function useClipClipboard(props: {
  project: AIMuseProject; ids: readonly string[]; defaultTick: number; scope: RefObject<HTMLElement | null>; busyGate: { current: boolean };
  blocked(): boolean; onBegin(): void; onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
  onCut(plan: ClipClipboardCut): void; onPaste(paste: ClipClipboardPaste): void; notify(message: string): void;
}) {
  const { project, ids, notify } = props;
  const latest = useRef(props); const alive = useRef(true); const owner = useRef<Owner | undefined>(undefined);
  const ownedLease = useRef<HumanEditLease | undefined>(undefined); const draftRef = useRef<PasteDraft | undefined>(undefined);
  const leaseSubject = useRef<{ kind: Owner['kind']; clipIds: string[]; trackIds: string[] } | undefined>(undefined);
  const [busy, setBusy] = useState<Busy>(); const [draft, setDraft] = useState<PasteDraft>(); const [lockStatus, setLockStatus] = useState<ClipClipboardLockStatus>();
  useLayoutEffect(() => { latest.current = props; }, [props]);
  const changeBusy = useCallback((value?: Busy) => { latest.current.busyGate.current = value !== undefined; if (alive.current) setBusy(value); }, []);
  const changeDraft = useCallback((value?: PasteDraft) => { draftRef.current = value; if (alive.current) setDraft(value); }, []);
  const active = useCallback((request: Owner) => alive.current && owner.current === request && !request.cancelled && latest.current.project.id === request.projectId, []);
  const releaseLease = useCallback(() => { const lease = ownedLease.current; ownedLease.current = undefined; leaseSubject.current = undefined; if (alive.current) setLockStatus(undefined); void lease?.release(); }, []);
  const finish = useCallback((request: Owner) => { if (request.timer) clearTimeout(request.timer); if (owner.current !== request) return; owner.current = undefined; changeBusy(); }, [changeBusy]);
  const cancel = useCallback((announce = false) => {
    const request = owner.current; if (request) { request.cancelled = true; if (request.timer) clearTimeout(request.timer); }
    releaseLease(); changeDraft();
    if (request && request.phase !== 'io') finish(request);
    if (announce && request) latest.current.notify(request.dispatched ? 'The clip edit was already sent. Check the Timeline for its result.' : request.kind === 'cut' && request.phase === 'io' ? 'Cut cancelled; the pending clipboard copy may still finish.' : 'Clip clipboard action cancelled.');
  }, [changeDraft, finish, releaseLease]);
  const completePaste = useCallback((request: Owner) => {
    if (!active(request) || !request.acknowledged || !request.paste || request.completed || !request.paste.clipIds.every(id => Object.hasOwn(latest.current.project.clips, id))) return;
    request.completed = true; changeDraft(); latest.current.onPaste(request.paste); latest.current.notify(`Pasted ${request.paste.clipIds.length} clips.`); if (request.commitFinished) finish(request);
  }, [active, changeDraft, finish]);

  const createLease = (request: Owner, clipIds: string[], trackIds: string[]) => {
    releaseLease();
    const lease = new HumanEditLease(window.aimuse, status => { if (ownedLease.current === lease && alive.current) setLockStatus(status ? { ...status, clipIds, trackIds } : undefined); }, message => { if (active(request)) { request.failure = message; latest.current.notify(message); } }, { edit: request.kind === 'cut' ? 'clip Cut' : 'clip Paste', object: 'clips' });
    ownedLease.current = lease; leaseSubject.current = { kind: request.kind, clipIds, trackIds }; return lease;
  };
  const begin = (kind: Owner['kind'], anchor: HTMLElement): Owner | undefined => {
    if (owner.current || latest.current.blocked()) return;
    latest.current.onBegin(); releaseLease();
    const request: Owner = { kind, phase: 'io', projectId: latest.current.project.id, ids: [...latest.current.ids], anchor, cancelled: false, dispatched: false }; owner.current = request; changeBusy(kind === 'paste' ? 'read' : kind); return request;
  };
  const action = async (kind: Owner['kind'], anchor: HTMLElement, destination?: string) => {
    const request = begin(kind, anchor); if (!request) return;
    try {
      if (kind === 'paste') {
        const result = await window.aimuse.readClipClipboard(); if (!active(request)) return; if (!result.ok) throw new Error(result.error);
        const phrase = validateClipClipboard(result.phrase), current = latest.current.project;
        const transfer = clipClipboardNeedsTrackChoice(current.id, phrase) ? { phrase, targetTrackId: '', targets: Object.entries(current.tracks).filter(([id, track]) => track.id === id && ['midi', 'instrument'].includes(track.kind) && Number.isSafeInteger(track.revision) && track.revision >= 0).map(([, track]) => ({ id: track.id, name: track.name, kind: track.kind, revision: track.revision, createdAt: track.createdAt, createdBy: track.createdBy })) } : undefined;
        const template = transfer ? undefined : buildClipClipboardPaste(current, phrase, 0);
        request.phase = 'draft'; changeDraft({ template, transfer, destination: destination ?? String(Number.isSafeInteger(latest.current.defaultTick) && latest.current.defaultTick >= 0 ? latest.current.defaultTick : 0) }); changeBusy('draft'); return;
      }
      const source = latest.current.project; const plan = kind === 'cut' ? prepareClipClipboardCut(source, request.ids) : undefined; request.cut = plan;
      const phrase = plan?.phrase ?? captureClipClipboard(source, request.ids); const result = await window.aimuse.writeClipClipboard(phrase);
      if (!active(request)) return; if (!result.ok) throw new Error(result.error); request.copied = true;
      if (!plan) { latest.current.notify(`Copied ${phrase.clips.length} clips.`); return; }
      if (!clipClipboardCutCurrent(latest.current.project, plan)) { latest.current.notify('Clips copied; Cut did not remove any clips because the selection changed. Copy again to retry.'); return; }
      request.phase = 'saving'; changeBusy('saving'); const lease = createLease(request, plan.members.map(member => member.clipId), [...new Set(plan.members.map(member => member.trackId))]); lease.start(plan.request);
      const success = await lease.commit(async () => {
        if (!active(request) || !clipClipboardCutCurrent(latest.current.project, plan)) return false;
        request.dispatched = true; const committed = await latest.current.onApply(plan.edit, { preserveRevisions: true });
        if (committed && active(request)) { request.completed = true; latest.current.onCut(plan); latest.current.notify(`Cut ${plan.members.length} clips.`); } return committed;
      });
      if (active(request) && !success && !request.failure) latest.current.notify(request.dispatched ? 'Clips copied; Cut was not confirmed. Review the Timeline before trying again.' : 'Clips copied; Cut did not remove any clips. Copy again to retry.');
    } catch (cause) { if (active(request)) latest.current.notify(cause instanceof Error ? cause.message : 'Clipboard access failed. Try copying the clips again.'); }
    finally { if (request.phase !== 'draft') finish(request); }
  };
  const applyDraft = async () => {
    const request = owner.current; const captured = draftRef.current; if (!request || !active(request) || request.phase !== 'draft' || !captured || captured.retryRequired) return;
    let paste: ClipClipboardPaste;
    try {
      if (!captured.template) throw new Error('Choose a MIDI or instrument destination track before pasting.');
      if (!/^\d+$/.test(captured.destination)) throw new Error('Enter a whole nonnegative Paste tick that fits every copied clip.');
      paste = placeClipClipboardPaste(captured.template, Number(captured.destination));
      if (!clipClipboardPasteReferencesCurrent(latest.current.project, paste)) { changeDraft({ ...captured, error: 'Paste targets changed. Read the clipboard again to retry.', retryRequired: true }); return; }
    } catch (cause) { changeDraft({ ...captured, error: cause instanceof Error ? cause.message : 'Invalid Paste destination.' }); return; }
    request.phase = 'saving'; request.paste = paste; changeBusy('saving'); const lease = createLease(request, paste.clipIds, paste.trackIds); lease.start({ projectId: request.projectId, entityIds: paste.clipIds, range: { ...(paste.trackIds.length === 1 ? { trackId: paste.trackIds[0] } : {}), startTick: paste.startTick, endTick: paste.endTick } });
    const success = await lease.commit(async () => {
      if (!active(request) || !clipClipboardPasteReferencesCurrent(latest.current.project, paste)) return false;
      request.dispatched = true; const committed = await latest.current.onApply(transaction(latest.current.project, `Paste ${paste.clipIds.length} clips`, paste.operations), { preserveRevisions: true });
      if (committed && active(request)) { request.acknowledged = true; completePaste(request); } return committed;
    });
    if (!active(request)) return; request.commitFinished = true;
    if (success) {
      completePaste(request); if (request.completed) finish(request);
      else request.timer = setTimeout(() => { if (active(request)) { changeDraft(); finish(request); latest.current.notify('Paste was acknowledged, but the Timeline has not updated. Check the project before pasting again.'); } }, 10_000);
    } else {
      releaseLease(); request.phase = 'draft'; changeDraft({ ...captured, error: request.failure ?? (request.dispatched ? 'Paste was not confirmed. Check the Timeline, then read the clipboard again before retrying.' : 'Paste was not sent. Read the clipboard again to retry.'), retryRequired: true }); changeBusy('draft');
    }
  };
  const setTargetTrack = (targetTrackId: string) => {
    const request = owner.current, previous = draftRef.current;
    if (!request || !active(request) || request.phase !== 'draft' || !previous?.transfer || previous.retryRequired) return;
    const transfer = { ...previous.transfer, targetTrackId };
    if (!targetTrackId) { changeDraft({ ...previous, transfer, template: undefined, error: undefined }); return; }
    try {
      const captured = transfer.targets.find(track => track.id === targetTrackId), current = Object.hasOwn(latest.current.project.tracks, targetTrackId) ? latest.current.project.tracks[targetTrackId] : undefined;
      if (!captured || !current || (['id', 'revision', 'kind', 'createdAt', 'createdBy'] as const).some(field => current[field] !== captured[field])) throw new Error('Paste targets changed. Read the clipboard again to retry.');
      const template = buildClipClipboardPaste(latest.current.project, transfer.phrase, 0, targetTrackId);
      changeDraft({ ...previous, transfer, template, error: undefined });
    } catch (cause) { changeDraft({ ...previous, transfer, template: undefined, error: cause instanceof Error ? cause.message : 'Paste target is unavailable.', retryRequired: true }); }
  };
  const readAgain = (anchor: HTMLElement) => { const request = owner.current; if (!request || request.phase !== 'draft') return; const destination = draftRef.current?.destination; finish(request); changeDraft(); void action('paste', anchor, destination); };

  useLayoutEffect(() => {
    alive.current = true;
    const focus = (event: FocusEvent) => {
      const request = owner.current; if (!request || request.cancelled || request.completed || !(event.target instanceof Element)) return;
      const inForm = request.kind === 'paste' && request.phase !== 'io' && Boolean(event.target.closest('.clip-paste-form') && latest.current.scope.current?.contains(event.target));
      if (!inForm && !request.anchor.contains(event.target)) cancel();
    };
    const blur = () => { if (owner.current) cancel(); };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && owner.current && !owner.current.cancelled) { event.preventDefault(); event.stopPropagation(); cancel(true); return; }
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.isComposing || event.repeat || !(event.target instanceof HTMLElement) || !latest.current.scope.current?.contains(event.target) || event.target.closest('input,textarea,select,[contenteditable],[role="textbox"]')) return;
      const kind = event.key.toLowerCase() === 'c' ? 'copy' : event.key.toLowerCase() === 'x' ? 'cut' : event.key.toLowerCase() === 'v' ? 'paste' : undefined;
      if (!kind || kind !== 'paste' && !latest.current.ids.length) return; event.preventDefault(); event.stopPropagation(); void action(kind, event.target);
    };
    window.addEventListener('focusin', focus); window.addEventListener('blur', blur); window.addEventListener('keydown', key, true);
    return () => { alive.current = false; window.removeEventListener('focusin', focus); window.removeEventListener('blur', blur); window.removeEventListener('keydown', key, true); const request = owner.current; if (request) { request.cancelled = true; if (request.timer) clearTimeout(request.timer); } owner.current = undefined; latest.current.busyGate.current = false; void ownedLease.current?.release(); ownedLease.current = undefined; };
    // The keyed Timeline owns one lifetime; callbacks use the latest ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cancel]);
  useLayoutEffect(() => {
    const subject = leaseSubject.current;
    if (!owner.current && subject && (subject.trackIds.some(id => !Object.hasOwn(project.tracks, id)) || subject.kind === 'paste' && subject.clipIds.some(id => !Object.hasOwn(project.clips, id)))) { releaseLease(); return; }
    const request = owner.current; if (!request || request.cancelled || request.completed) return;
    if (!request.dispatched && (request.ids.length !== ids.length || request.ids.some((id, index) => ids[index] !== id))) { cancel(); return; }
    if (request.kind === 'cut' && request.phase !== 'io' && !request.dispatched && request.cut && !clipClipboardCutCurrent(project, request.cut)) { cancel(); notify('Clips copied; Cut stopped because a selected clip changed.'); return; }
    if (request.kind === 'paste' && request.phase === 'saving' && !request.dispatched && request.paste && !clipClipboardPasteReferencesCurrent(project, request.paste)) { cancel(); notify('Paste targets changed. Read the clipboard again to retry.'); return; }
    completePaste(request);
  }, [project, ids, notify, cancel, completePaste, releaseLease]);
  return { busy, draft, lockStatus, setTargetTrack, action: (kind: Owner['kind'], anchor: HTMLElement) => { void action(kind, anchor); }, applyDraft: () => { void applyDraft(); }, readAgain, cancel: () => cancel(true), releaseLock: () => cancel(), isPending: () => Boolean(owner.current), setDestination: (destination: string) => { const request = owner.current; const previous = draftRef.current; if (request?.phase === 'draft' && previous) changeDraft({ ...previous, destination, error: previous.retryRequired ? previous.error : undefined }); } };
}
