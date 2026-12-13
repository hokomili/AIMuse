import { useEffect, useRef, useState } from 'react';
import type { AIMuseProject, AutomationLane, AutomationPoint, ProjectTransaction } from '@aimuse/core';
import { transaction, type UiEditOptions } from './editor-helpers';
import { AutomationDuplicationConflict, duplicateAutomationPhrase, type AutomationPhrase } from './automation-duplication';

export function AutomationDuplication({ project, lane, capturedLane, phrase, mode = 'duplicate', initialDestination, onApply, onAdded, onCancel }: {
  project: AIMuseProject; lane: AutomationLane; capturedLane: AutomationLane; phrase: AutomationPhrase; mode?: 'duplicate' | 'paste'; initialDestination?: number;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
  onAdded(points: AutomationPoint[]): void; onCancel(): void;
}) {
  const paste = mode === 'paste';
  const initial = initialDestination ?? phrase.endTick + project.settings.ppq;
  const [destination, setDestination] = useState(Number.isSafeInteger(initial) ? String(initial) : '');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const pending = useRef(false); const alive = useRef(true); const base = useRef<AutomationLane | undefined>(capturedLane);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { alive.current = true; first.current?.focus(); return () => { alive.current = false; }; }, []);
  const cancel = () => { if (!pending.current) onCancel(); };
  const duplicate = async () => {
    if (pending.current) return;
    const retained = `Your captured points and destination are kept. Retry uses the current lane; cancel and reopen to ${paste ? 'read the clipboard again' : 'recapture changed points'}.`;
    let copied: ReturnType<typeof duplicateAutomationPhrase>;
    try { copied = duplicateAutomationPhrase(base.current ?? lane, phrase, destination); }
    catch (cause) {
      const conflict = cause instanceof AutomationDuplicationConflict; if (conflict) base.current = undefined;
      setError(`${cause instanceof Error ? cause.message : String(cause)}${conflict ? ` ${retained}` : ''}`); return;
    }
    pending.current = true; setBusy(true); setError('');
    try {
      const done = await onApply(transaction(project, paste ? 'Paste automation points' : 'Duplicate automation points', copied.operations), { preserveRevisions: true });
      if (!alive.current) return;
      if (done) onAdded(copied.points);
      else { base.current = undefined; setError(`Points were not ${paste ? 'pasted' : 'duplicated'}. ${retained}`); }
    } catch (cause) { if (alive.current) { base.current = undefined; setError(`${cause instanceof Error ? cause.message : String(cause)} ${retained}`); } }
    finally { pending.current = false; if (alive.current) setBusy(false); }
  };
  return <form className="automation-duplication" aria-label={paste ? "Paste automation phrase" : "Duplicate automation phrase"} noValidate onSubmit={event => { event.preventDefault(); void duplicate(); }} onKeyDown={event => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) { if (event.key === 'Enter') event.preventDefault(); return; }
    if (event.key === 'Escape') { event.preventDefault(); cancel(); }
  }}>
    <p className="automation-hint">{phrase.points.length} captured points · ticks {phrase.startTick}–{phrase.endTick}. The first copy starts at your chosen tick; relative spacing, values and curve settings stay intact.</p>
    <div className="automation-duplicate-fields">
      <label>Copy phrase to tick <input ref={first} type="number" step="1" min="0" max={Number.MAX_SAFE_INTEGER - (phrase.endTick - phrase.startTick)} aria-label={paste ? "Paste automation start tick" : "Duplicate automation start tick"} value={destination} disabled={busy} onChange={event => setDestination(event.target.value)} /></label>
      <button type="submit" aria-label={paste ? "Insert pasted automation points" : "Create automation duplicates"} disabled={busy}>{busy ? 'Inserting…' : paste ? 'Paste' : 'Duplicate'}</button>
      <button type="button" aria-label={paste ? "Cancel automation paste" : "Cancel automation duplication"} disabled={busy} onClick={cancel}>Cancel</button>
    </div>
    {error ? <p className="automation-hint" role="alert">{error}</p> : <p className="automation-hint">Enter {paste ? 'pastes' : 'duplicates'} · Escape cancels. Existing points are kept and also shape interpolation.</p>}
  </form>;
}
