import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { AIMuseProject, ProjectTransaction } from '@aimuse/core';
import type { UiEditOptions } from './editor-helpers';

// Use from an editor keyed by project and entity identity. Fields retain independent
// starting snapshots; an accepted or rejected command resets the row to shared state.
export function useCapturedEntityEdits<T extends { id: string; revision: number }>(
  project: AIMuseProject, subject: T, label: string,
  onApply: (edit: ProjectTransaction, options?: UiEditOptions) => Promise<boolean>,
) {
  const bases = useRef<Record<string, { projectId: string; subject: T }>>({});
  const pending = useRef(false); const mounted = useRef(true);
  const [busy, setBusy] = useState(false); const [resetKey, setResetKey] = useState(0); const [status, setStatus] = useState('');
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const capture = (field: string) => { if (!pending.current) bases.current[field] = { projectId: project.id, subject: structuredClone(subject) }; };
  const discard = (field: string) => { delete bases.current[field]; };
  const reset = (message = '') => { bases.current = {}; setResetKey(value => value + 1); setStatus(message); };
  const submit = async (field: string | undefined, build: (base: T) => ProjectTransaction) => {
    if (pending.current) return false;
    const base = field ? bases.current[field] : undefined;
    if (base && (base.projectId !== project.id || base.subject.id !== subject.id)) { reset(`${label} changed. Retry from the current values.`); return false; }
    const edit = build(base?.subject ?? structuredClone(subject));
    pending.current = true; setBusy(true); setStatus(`Applying ${label.toLowerCase()} edit…`);
    let accepted = false;
    try { accepted = await onApply(edit, { preserveRevisions: true }); return accepted; }
    catch { return false; }
    finally {
      pending.current = false; bases.current = {};
      if (mounted.current) { setBusy(false); setResetKey(value => value + 1); setStatus(accepted ? '' : `${label} edit was not confirmed. Check the current values before retrying.`); }
    }
  };
  const captureKey = (field: string) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (!event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey && !event.nativeEvent.isComposing && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) capture(field);
  };
  return { busy, resetKey, status, capture, captureKey, discard, submit, reset };
}
