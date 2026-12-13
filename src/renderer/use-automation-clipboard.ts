import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AIMuseProject, AutomationLane, ProjectTransaction } from '@aimuse/core';
import { automationClipboardFromSelection, automationClipboardTarget, automationPhraseFromClipboard, type AutomationPhrase } from './automation-duplication';
import { performAutomationCut, prepareAutomationCut } from './automation-cut';
import { automationParameter } from './automation-parameter';
import type { AutomationEditGate } from './use-automation-gesture';

interface ClipboardRequest { kind: 'copy' | 'paste' | 'cut'; cancelled: boolean; dispatched: boolean }

export function useAutomationClipboard({ project, lane, ids, blocked, gate, onPaste, onCut, onCutApply, notify }: {
  project: AIMuseProject; lane: AutomationLane; ids: string[]; blocked(): boolean; gate: AutomationEditGate;
  onPaste(lane: AutomationLane, phrase: AutomationPhrase): void; notify(message: string): void;
  onCut(ids: string[]): void; onCutApply(edit: ProjectTransaction, owner: object): Promise<boolean>;
}) {
  const [busy, setBusy] = useState<'copy' | 'paste' | 'cut'>(); const pending = useRef<ClipboardRequest | undefined>(undefined); const alive = useRef(true);
  const callbacks = useRef({ notify }); useEffect(() => { callbacks.current = { notify }; }, [notify]);
  const { clipboardOwner: clipboardOwnerRef, onClipboardBusy } = gate;
  useLayoutEffect(() => {
    alive.current = true;
    const escape = (event: KeyboardEvent) => {
      const request = pending.current;
      if (event.key !== 'Escape' || request?.kind !== 'cut' || request.dispatched || request.cancelled) return;
      event.preventDefault(); event.stopPropagation(); request.cancelled = true; setBusy('copy');
      callbacks.current.notify('Cut cancelled; the pending clipboard copy may still finish.');
    };
    window.addEventListener('keydown', escape, true);
    return () => {
      alive.current = false; window.removeEventListener('keydown', escape, true);
      if (pending.current) pending.current.cancelled = true;
      if (pending.current && clipboardOwnerRef.current === pending.current) { clipboardOwnerRef.current = undefined; onClipboardBusy(false); }
      pending.current = undefined;
    };
  }, [clipboardOwnerRef, onClipboardBusy]);
  const action = async (kind: 'copy' | 'paste' | 'cut') => {
    if (blocked() || pending.current) return;
    const target = structuredClone(lane); const owner: ClipboardRequest = { kind, cancelled: false, dispatched: false };
    pending.current = owner; clipboardOwnerRef.current = owner; onClipboardBusy(true); setBusy(kind);
    try {
      const parameter = automationClipboardTarget(project, target);
      const label = typeof parameter === 'string' ? parameter === 'gainDb' ? 'volume' : 'pan' : automationParameter(project, target.trackId, target.target)!.label;
      if (kind === 'cut') {
        const plan = prepareAutomationCut(project, target, ids);
        const result = await performAutomationCut(plan, {
          write: window.aimuse.writeAutomationClipboard,
          mayDelete: () => alive.current && pending.current === owner && clipboardOwnerRef.current === owner && !owner.cancelled,
          apply: edit => { owner.dispatched = true; return onCutApply(edit, owner); },
        });
        if (!alive.current || pending.current !== owner || clipboardOwnerRef.current !== owner) return;
        if (result.status === 'cut') {
          if (alive.current && pending.current === owner) onCut(plan.ids);
          notify(`Cut ${plan.ids.length} automation ${plan.ids.length === 1 ? 'point' : 'points'}.`);
        } else if (result.status === 'copy-failed') notify(`Cut did not remove any points: ${result.error}`);
        else notify(result.reason === 'cancelled' ? 'Points copied; Cut did not remove any points.' : result.reason === 'rejected' ? 'Points copied; Cut was not confirmed. Review the source lane before trying again.' : `Points copied; Cut could not be confirmed: ${result.error}. Review the source lane before retrying.`);
      } else if (kind === 'copy') {
        const phrase = automationClipboardFromSelection(target, ids, project);
        const result = await window.aimuse.writeAutomationClipboard(phrase);
        if (!result.ok) throw new Error(result.error);
        if (alive.current && pending.current === owner) notify(`Copied ${phrase.points.length} ${label} automation ${phrase.points.length === 1 ? 'point' : 'points'}.`);
      } else {
        const result = await window.aimuse.readAutomationClipboard();
        if (!result.ok) throw new Error(result.error);
        if (alive.current && pending.current === owner) onPaste(target, automationPhraseFromClipboard(result.phrase, parameter));
      }
    } catch (cause) { if (alive.current && pending.current === owner) notify(cause instanceof Error ? cause.message : 'Clipboard access failed. Try copying the automation again.'); }
    finally {
      if (clipboardOwnerRef.current === owner) { clipboardOwnerRef.current = undefined; onClipboardBusy(false); }
      if (pending.current === owner) { pending.current = undefined; if (alive.current) setBusy(undefined); }
    }
  };
  return { busy, action };
}
