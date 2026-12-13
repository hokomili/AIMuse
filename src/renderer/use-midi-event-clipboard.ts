import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AIMuseProject, MidiClip, ProjectTransaction } from '@aimuse/core';
import { validateMidiEventClipboard, type MidiEventClipboard } from '../common/midi-event-clipboard';
import { captureMidiEventPhrase, performMidiEventCut, prepareMidiEventCut, type MidiEventKind } from './midi-event-phrase';
import type { UiEditOptions } from './editor-helpers';

interface ClipboardRequest { kind: 'copy' | 'cut' | 'paste'; cancelled: boolean; dispatched: boolean }
export function useMidiEventClipboard({ project, clip, kind, ids, pending, owner, blocked, onBusy, onApply, onPaste, onCut, notify }: {
  project: AIMuseProject; clip: MidiClip; kind: MidiEventKind; ids: string[]; pending: { current: boolean }; owner: { current: object | undefined }; blocked(): boolean; onBusy(busy: boolean): void;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>; onPaste(clip: MidiClip, phrase: MidiEventClipboard): void; onCut(ids: string[]): void; notify(message: string): void;
}) {
  const current = useRef<ClipboardRequest | undefined>(undefined); const alive = useRef(true); const [busy, setBusy] = useState<ClipboardRequest['kind']>();
  const callback = useRef({ onBusy, notify }); useEffect(() => { callback.current = { onBusy, notify }; }, [onBusy, notify]);
  useLayoutEffect(() => {
    alive.current = true;
    const escape = (event: KeyboardEvent) => {
      const request = current.current;
      if (event.key !== 'Escape' || request?.kind !== 'cut' || request.cancelled || request.dispatched) return;
      event.preventDefault(); event.stopPropagation(); request.cancelled = true; setBusy('copy'); callback.current.notify('Cut cancelled; the pending clipboard copy may still finish.');
    };
    window.addEventListener('keydown', escape, true);
    return () => {
      alive.current = false; window.removeEventListener('keydown', escape, true);
      if (current.current) { current.current.cancelled = true; if (owner.current === current.current) { owner.current = undefined; pending.current = false; callback.current.onBusy(false); } }
      current.current = undefined;
    };
  }, [owner, pending]);
  const action = async (operation: ClipboardRequest['kind']) => {
    if (blocked() || pending.current || current.current) return;
    const target = structuredClone(clip); const request: ClipboardRequest = { kind: operation, cancelled: false, dispatched: false };
    current.current = request; owner.current = request; pending.current = true; onBusy(true); setBusy(operation);
    const active = () => alive.current && current.current === request && owner.current === request;
    try {
      if (operation === 'cut') {
        const plan = prepareMidiEventCut(project, target, kind, ids);
        const result = await performMidiEventCut(plan, { write: window.aimuse.writeMidiEventClipboard, mayDelete: () => active() && !request.cancelled, apply: (edit, options) => { request.dispatched = true; return onApply(edit, options); } });
        if (!active()) return;
        if (result.status === 'cut') { onCut(plan.ids); notify(`Cut ${plan.ids.length} MIDI ${plan.ids.length === 1 ? 'event' : 'events'}.`); }
        else if (result.status === 'copy-failed') notify(`Cut did not remove any events: ${result.error}`);
        else notify(result.reason === 'cancelled' ? 'Events copied; Cut did not remove any events.' : 'Events copied; Cut was not confirmed. Review the source clip before trying again.');
      } else if (operation === 'copy') {
        const phrase = captureMidiEventPhrase(target, kind, ids); const result = await window.aimuse.writeMidiEventClipboard(phrase);
        if (!result.ok) throw new Error(result.error);
        if (active()) notify(`Copied ${phrase.events.length} ${kind === 'control' ? 'controller event' : 'pitch bend'}${phrase.events.length === 1 ? '' : 's'}.`);
      } else {
        const result = await window.aimuse.readMidiEventClipboard(); if (!result.ok) throw new Error(result.error);
        if (!active()) return;
        const phrase = validateMidiEventClipboard(result.phrase);
        if (phrase.kind !== kind) throw new Error(`This phrase contains ${phrase.kind === 'control' ? 'controller events' : 'pitch bends'}. Switch the event type before pasting.`);
        onPaste(target, phrase);
      }
    } catch (cause) { if (active()) notify(cause instanceof Error ? cause.message : 'Clipboard access failed.'); }
    finally {
      if (owner.current === request) { owner.current = undefined; pending.current = false; onBusy(false); }
      if (current.current === request) { current.current = undefined; if (alive.current) setBusy(undefined); }
    }
  };
  return { busy, action };
}
