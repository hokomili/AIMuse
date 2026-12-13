import { useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantTempoNewDraft, variantTempoAddRequest, variantTempoDraftBpm, variantTempoDraftTick, type VariantReview, type VariantTempoNewDraftCapture } from './variant-dialog-model';

type TempoRequest = Extract<HumanVariantRequest, { action: 'add-tempo' }>;
interface Draft { capture: VariantTempoNewDraftCapture; tickText: string; text: string; curve: 'step' | 'linear' }
export function VariantTempoNewDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel className="variants-tempo-draft variants-tempo-new-draft" label="New variant tempo proposal" summary="New variant tempo point"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: TempoRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const field = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) field.current?.focus(); }, [focusCapture]);
  const fresh = useMemo(() => { try { return captureVariantTempoNewDraft(review, project, variant); } catch { return undefined; } }, [review, project, variant]);
  const busy = disabled || saving, bpm = draft ? variantTempoDraftBpm(draft.text) : undefined, tick = draft ? variantTempoDraftTick(draft.tickText) : undefined;
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setDraft(draft ? { ...draft, capture: fresh } : { capture: fresh, tickText: '', text: '', curve: 'step' }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || bpm === undefined || tick === undefined) return;
    let request: TempoRequest;
    try { request = variantTempoAddRequest(draft.capture, project, variant, tick, bpm, draft.curve); }
    catch { setMessage('Compare this active variant again and reload the compared map before adding. Your new point values are still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant addition was not confirmed. Compare again before drafting another point.');
  };
  return <>
    <small>Main tempo and existing points stay. Undo restores the prior proposal.</small>
    <small>At a shared tick, the new point is listed last and controls timing. Step holds the tempo; Linear ramps to the next tick. The final tempo stays constant. Enter whole ticks using digits.</small>
    <div className="variants-tempo-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin new variant tempo point</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared map for new point</button>}
      <small>Reload uses the current compared map and keeps your new point values.</small>
    </div>
    {draft && <>
      <dl className="variants-tempo-scope" aria-label="New variant tempo point scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Tempo point</dt><dd>New point</dd></div>
        <div><dt>Position</dt><dd>{draft.tickText || 'Enter position'} ticks</dd></div>
        <div><dt>Tempo</dt><dd>{draft.text || 'Enter tempo'} BPM</dd></div>
        <div><dt>Curve</dt><dd>{draft.curve}</dd></div>
      </dl>
      <div className="variants-tempo-draft-fields">
        <label>Position (ticks)<input type="number" min={0} max={Number.MAX_SAFE_INTEGER} step={1} aria-label="New variant tempo point tick" value={draft.tickText} disabled={busy} onChange={event => setDraft({ ...draft, tickText: event.target.value })} /></label>
        <label>Tempo (BPM)<input ref={field} type="number" min={20} max={400} step="any" aria-label="New variant tempo point BPM" value={draft.text} disabled={busy} onChange={event => setDraft({ ...draft, text: event.target.value })} /></label>
        <label>Curve<select aria-label="New variant tempo point curve" value={draft.curve} disabled={busy} onChange={event => { const curve = event.target.value; if (curve === 'step' || curve === 'linear') setDraft({ ...draft, curve }); }}><option value="step">Step</option><option value="linear">Linear</option></select></label>
      </div>
    </>}
    <div className="variants-tempo-actions">
      <button type="button" className="primary" disabled={busy || !draft || bpm === undefined || tick === undefined} onClick={() => { void save(); }}>Add variant tempo point</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel new variant tempo point</button>
    </div>
    {message && <p className="variants-tempo-message" role="status" aria-label="New variant tempo point" aria-live="polite">{message}</p>}
  </>;
}
