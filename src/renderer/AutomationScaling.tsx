import { useEffect, useRef, useState } from 'react';
import type { AIMuseProject, AutomationLane, AutomationPoint, ProjectTransaction } from '@aimuse/core';
import { transaction, type UiEditOptions } from './editor-helpers';
import { captureAutomationScale, scaleAutomationPoints, type AutomationScaleDraft, type AutomationScaleSource } from './automation-scaling';

export function AutomationScaling({ project, lane, source, externalBusy, onApply, onScaled, onCancel }: {
  project: AIMuseProject; lane: AutomationLane; source: AutomationScaleSource; externalBusy: boolean;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
  onScaled(points: AutomationPoint[]): void; onCancel(): void;
}) {
  const [captured, setCaptured] = useState(source);
  const [draft, setDraft] = useState<AutomationScaleDraft>({ startTick: String(source.startTick), timeScale: '1', valueScale: '1', valueCenter: String(Math.max(source.range.min, Math.min(source.range.max, 0))) });
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [message, setMessage] = useState(''); const [refreshRequired, setRefreshRequired] = useState(false);
  const pending = useRef(false); const alive = useRef(true); const first = useRef<HTMLInputElement>(null);
  useEffect(() => { alive.current = true; first.current?.focus(); return () => { alive.current = false; }; }, []);
  const stale = refreshRequired || captured.lane.id !== lane.id || captured.lane.revision !== lane.revision;
  const disabled = busy || externalBusy; const { min, max, unit } = captured.range;
  const cancel = () => { if (!pending.current) onCancel(); };
  const refresh = () => {
    if (pending.current || externalBusy) return;
    try { setCaptured(captureAutomationScale(lane, captured.ids, captured.range)); setRefreshRequired(false); setError(''); setMessage('Current points captured. Your settings are kept; review them before applying.'); }
    catch { setError('Selected points are no longer available. Cancel and select the points to scale.'); }
  };
  const apply = async () => {
    if (pending.current || externalBusy) return;
    if (stale) { setError('Refresh captured points before applying. Your settings are kept.'); return; }
    let result: ReturnType<typeof scaleAutomationPoints>;
    try { result = scaleAutomationPoints(captured, draft); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); setMessage(''); return; }
    if (!result.operations.length) { setError(''); setMessage('These settings leave the selected points unchanged.'); return; }
    pending.current = true; setBusy(true); setError(''); setMessage('');
    try {
      const done = await onApply(transaction(project, 'Scale automation points', result.operations), { preserveRevisions: true });
      if (!alive.current) return;
      if (done) onScaled(result.points);
      else { setRefreshRequired(true); setError('Points were not scaled. Refresh captured points before retrying. Your settings are kept.'); }
    } catch (cause) { if (alive.current) { setRefreshRequired(true); setError(`${cause instanceof Error ? cause.message : String(cause)} Refresh captured points before retrying. Your settings are kept.`); } }
    finally { pending.current = false; if (alive.current) setBusy(false); }
  };
  const field = (key: keyof AutomationScaleDraft, value: string) => { if (!pending.current) { setDraft(previous => ({ ...previous, [key]: value })); setMessage(''); } };
  return <form className="automation-scaling" aria-label="Scale automation selection" noValidate onSubmit={event => { event.preventDefault(); void apply(); }} onKeyDown={event => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) { if (event.key === 'Enter') event.preventDefault(); return; }
    if (event.key === 'Escape') { event.preventDefault(); cancel(); }
  }}>
    <p className="automation-hint">{captured.ids.length} captured points · ticks {captured.startTick}–{captured.endTick}. Timing scales from the first point, rounded to whole ticks. Values scale around the center; 0 flattens and negative multipliers invert.</p>
    <div className="automation-scale-fields">
      <label>Start tick <input ref={first} type="number" step="1" min="0" max={Number.MAX_SAFE_INTEGER} aria-label="Scale automation start tick" value={draft.startTick} disabled={disabled} onChange={event => field('startTick', event.target.value)} /></label>
      <label>Time × <input type="number" step="any" aria-label="Automation time multiplier" value={draft.timeScale} disabled={disabled} onChange={event => field('timeScale', event.target.value)} /></label>
      <label>Value × <input type="number" step="any" aria-label="Automation value multiplier" value={draft.valueScale} disabled={disabled || min === max} onChange={event => field('valueScale', event.target.value)} /></label>
      <label>Center {unit} <input type="number" step="any" min={min} max={max} aria-label="Automation value center" value={draft.valueCenter} disabled={disabled || min === max} onChange={event => field('valueCenter', event.target.value)} /></label>
      <button type="submit" aria-label="Apply automation scaling" disabled={disabled || stale}>{busy ? 'Applying…' : 'Apply'}</button>
      <button type="button" aria-label="Cancel automation scaling" disabled={busy} onClick={cancel}>Cancel</button>
    </div>
    {stale && !busy && <p className="automation-hint" role="status">The captured lane needs refreshing. <button type="button" disabled={disabled} onClick={refresh}>Refresh captured points</button></p>}
    {error ? <p className="automation-hint" role="alert">{error}</p> : <p className="automation-hint" role="status">{message || 'Enter applies · Escape cancels. Collisions and out-of-range values reject the whole edit; snap does not change these settings.'}</p>}
  </form>;
}
