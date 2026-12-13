import { useDraftCapture, useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantMeterDraft, variantMeterDeleteRequest, variantMeterDraftOptions, type VariantReview, type VariantMeterDraftCapture } from './variant-dialog-model';

type MeterRequest = Extract<HumanVariantRequest, { action: 'delete-meter' }>;
export function VariantMeterDeleteDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel className="variants-meter-draft variants-meter-delete-draft" label="Variant meter point removal" summary="Remove variant meter point"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: MeterRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantMeterDraftCapture>();
  const [selectedId, setSelectedId] = useState('');
  const scope = useRef<HTMLDListElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft;
  useLayoutEffect(() => { if (focusCapture) scope.current?.focus(); }, [focusCapture]);
  const freshOptions = useMemo(() => { try { return variantMeterDraftOptions(review, project, variant); } catch { return []; } }, [review, project, variant]);
  const options = draft?.review.comparison.variantMeterEvents ?? freshOptions;
  const choice = draft?.meter.eventId ?? (freshOptions.some(point => point.eventId === selectedId) ? selectedId : freshOptions[0]?.eventId ?? '');
  const fresh = useDraftCapture(captureVariantMeterDraft, review, project, variant, choice);
  const busy = disabled || saving, protectedPoint = draft?.meter.tick === 0;
  const load = () => { if (busy || pending.current || !fresh) return; setSelectedId(fresh.meter.eventId); setDraft(fresh); setMessage(''); };
  const remove = async () => {
    if (busy || pending.current || !draft || protectedPoint) return;
    let request: MeterRequest;
    try { request = variantMeterDeleteRequest(draft, project, variant); }
    catch { setMessage('Compare this active variant again and reload the chosen point before removing it. Your review is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant removal was not confirmed. Compare again before reviewing another point.');
  };
  return <>
    <small>Main meter and other points stay. Undo restores the removed point.</small>
    <small>Removing a point changes this proposal’s meter map. At a shared tick, removing the final listed point makes the previous point control meter.</small>
    <label>Compared point to remove<select aria-label="Compared variant meter point to remove" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">Compare to obtain meter points</option>}
      {options.map((point, index) => <option key={point.eventId} value={point.eventId}>{index + 1}. Tick {point.tick} · {point.numerator}/{point.denominator} · {point.eventId}</option>)}
    </select></label>
    <div className="variants-meter-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Review meter point removal</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared meter point for removal</button>}
      <small>Reload reviews the current values of the chosen point. Cancel to choose another point. Compare again after removal.</small>
    </div>
    {draft && <dl ref={scope} tabIndex={-1} className="variants-meter-scope" aria-label="Variant meter point removal scope">
      <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div>
      <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div>
      <div><dt>Meter point</dt><dd>{draft.meter.eventId}</dd></div>
      <div><dt>Position</dt><dd>{draft.meter.tick} ticks</dd></div>
      <div><dt>Meter</dt><dd>{draft.meter.numerator}/{draft.meter.denominator}</dd></div>
    </dl>}
    {protectedPoint && <p className="variants-meter-message">A point at tick zero stays. Move it first while keeping another point at zero.</p>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || protectedPoint} onClick={() => { void remove(); }}>Remove reviewed meter point</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel meter point removal</button>
    </div>
    {message && <p className="variants-meter-message" role="status" aria-label="Meter point removal feedback" aria-live="polite">{message}</p>}
  </>;
}
