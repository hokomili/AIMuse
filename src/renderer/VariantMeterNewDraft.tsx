import { useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantMeterNewDraft, variantMeterAddRequest, variantMeterDraftTick, variantMeterDraftNumerator, variantMeterDraftDenominator, type VariantReview, type VariantMeterNewDraftCapture } from './variant-dialog-model';

type MeterRequest = Extract<HumanVariantRequest, { action: 'add-meter' }>;
interface Draft { capture: VariantMeterNewDraftCapture; tickText: string; text: string; denominatorText: string }
export function VariantMeterNewDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel className="variants-meter-draft variants-meter-new-draft" label="New variant meter proposal" summary="New variant meter point"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: MeterRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const field = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) field.current?.focus(); }, [focusCapture]);
  const fresh = useMemo(() => { try { return captureVariantMeterNewDraft(review, project, variant); } catch { return undefined; } }, [review, project, variant]);
  const busy = disabled || saving, numerator = draft ? variantMeterDraftNumerator(draft.text) : undefined, denominator = draft ? variantMeterDraftDenominator(draft.denominatorText) : undefined, tick = draft ? variantMeterDraftTick(draft.tickText) : undefined;
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setDraft(draft ? { ...draft, capture: fresh } : { capture: fresh, tickText: '', text: '', denominatorText: '4' }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || numerator === undefined || denominator === undefined || tick === undefined) return;
    let request: MeterRequest;
    try { request = variantMeterAddRequest(draft.capture, project, variant, tick, numerator, denominator); }
    catch { setMessage('Compare this active variant again and reload the compared map before adding. Your new point values are still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant addition was not confirmed. Compare again before drafting another point.');
  };
  return <>
    <small>Main meter and existing points stay. Undo restores the prior proposal.</small>
    <small>At a shared tick, the new point is listed last and controls meter. Adding at zero keeps the original zero point. Enter whole ticks using digits and a whole numerator from 1 to 32.</small>
    <div className="variants-meter-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin new variant meter point</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared map for new meter point</button>}
      <small>Reload uses the current compared map and keeps your new point values.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="New variant meter point scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Meter point</dt><dd>New point</dd></div>
        <div><dt>Position</dt><dd>{draft.tickText || 'Enter position'} ticks</dd></div>
        <div><dt>Meter</dt><dd>{draft.text || 'Enter numerator'}/{draft.denominatorText}</dd></div>
      </dl>
      <div className="variants-meter-draft-fields">
        <label>Position (ticks)<input type="number" min={0} max={Number.MAX_SAFE_INTEGER} step={1} aria-label="New variant meter point tick" value={draft.tickText} disabled={busy} onChange={event => setDraft({ ...draft, tickText: event.target.value })} /></label>
        <label>Numerator<input ref={field} type="number" min={1} max={32} step={1} aria-label="New variant meter point numerator" value={draft.text} disabled={busy} onChange={event => setDraft({ ...draft, text: event.target.value })} /></label>
        <label>Denominator<select aria-label="New variant meter point denominator" value={draft.denominatorText} disabled={busy} onChange={event => setDraft({ ...draft, denominatorText: event.target.value })}>{[1, 2, 4, 8, 16, 32].map(value => <option key={value} value={String(value)}>{value}</option>)}</select></label>
      </div>
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || numerator === undefined || denominator === undefined || tick === undefined} onClick={() => { void save(); }}>Add variant meter point</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel new variant meter point</button>
    </div>
    {message && <p className="variants-meter-message" role="status" aria-label="New meter point feedback" aria-live="polite">{message}</p>}
  </>;
}
