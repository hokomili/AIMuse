import { useDraftCapture, useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantMeterEvent, HumanVariantRequest } from '../common/human-variants';
import { captureVariantMeterDraft, variantMeterDraftNumerator, variantMeterDraftDenominator, variantMeterDraftTick, variantMeterDraftOptions, variantMeterEditRequest, type VariantReview, type VariantMeterDraftCapture } from './variant-dialog-model';

type MeterRequest = Extract<HumanVariantRequest, { action: 'edit-meter' }>;
interface Draft { capture: VariantMeterDraftCapture; numeratorText: string; denominator: HumanVariantMeterEvent['denominator']; tickText: string }
export function VariantMeterDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel className="variants-meter-draft" label="Variant meter proposal draft" summary="Edit variant meter"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: MeterRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [selectedId, setSelectedId] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) field.current?.focus(); }, [focusCapture]);
  const freshOptions = useMemo(() => { try { return variantMeterDraftOptions(review, project, variant); } catch { return []; } }, [review, project, variant]);
  const options = draft?.capture.review.comparison.variantMeterEvents ?? freshOptions;
  const choice = draft?.capture.meter.eventId ?? (freshOptions.some(point => point.eventId === selectedId) ? selectedId : freshOptions[0]?.eventId ?? '');
  const fresh = useDraftCapture(captureVariantMeterDraft, review, project, variant, choice);
  const busy = disabled || saving, numerator = draft ? variantMeterDraftNumerator(draft.numeratorText) : undefined, tick = draft ? variantMeterDraftTick(draft.tickText) : undefined;
  const changed = Boolean(draft && (numerator !== draft.capture.meter.numerator || draft.denominator !== draft.capture.meter.denominator || tick !== draft.capture.meter.tick));
  const movesAnchor = Boolean(draft && tick !== undefined && tick !== 0 && draft.capture.meter.tick === 0 && !draft.capture.review.comparison.variantMeterEvents?.some(point => point.eventId !== draft.capture.meter.eventId && point.tick === 0));
  const load = () => { if (busy || pending.current || !fresh) return; setSelectedId(fresh.meter.eventId); setDraft({ capture: fresh, numeratorText: String(fresh.meter.numerator), denominator: fresh.meter.denominator, tickText: String(fresh.meter.tick) }); setMessage(''); };
  const save = async () => {
    if (busy || pending.current || !draft || numerator === undefined || tick === undefined || movesAnchor || !changed) return;
    let request: MeterRequest;
    try { request = variantMeterEditRequest(draft.capture, project, variant, numerator, draft.denominator, tick); }
    catch { setMessage('Compare this active variant again and reload the compared meter point before saving. Your draft is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant save was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Main meter and other points stay. {draft && tick !== undefined && tick !== draft.capture.meter.tick ? 'Position changes for this point only.' : 'Position stays.'} Undo restores the prior proposal.</small>
    <small>At a shared tick, the final listed point controls the meter. Enter a whole numerator from 1 to 32. Moving sorts the map. Enter whole ticks using digits.</small>
    <label>Compared variant meter point<select aria-label="Compared variant meter point" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">Compare to obtain meter points</option>}
      {options.map((point, index) => <option key={point.eventId} value={point.eventId}>{index + 1}. Tick {point.tick} · {point.numerator}/{point.denominator} · {point.eventId}</option>)}
    </select></label>
    <div className="variants-meter-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant meter draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant meter</button>}
      <small>Reload replaces position, numerator and denominator with the freshly compared point. Cancel to choose another point. Compare again after saving.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant meter draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Meter point</dt><dd>{draft.capture.meter.eventId}</dd></div>
        <div><dt>Position</dt><dd>{draft.capture.meter.tick} ticks</dd></div>
        <div><dt>Compared meter</dt><dd>{draft.capture.meter.numerator}/{draft.capture.meter.denominator}</dd></div>
      </dl>
      <div className="variants-meter-draft-fields">
        <label>Position (ticks)<input type="number" min={0} max={Number.MAX_SAFE_INTEGER} step={1} aria-label="Variant meter draft tick" value={draft.tickText} disabled={busy} onChange={event => setDraft({ ...draft, tickText: event.target.value })} /></label>
        <label>Numerator<input ref={field} type="number" min={1} max={32} step={1} aria-label="Variant meter draft numerator" value={draft.numeratorText} disabled={busy} onChange={event => setDraft({ ...draft, numeratorText: event.target.value })} /></label>
        <label>Denominator<select aria-label="Variant meter draft denominator" value={draft.denominator} disabled={busy} onChange={event => { const denominator = variantMeterDraftDenominator(event.target.value); if (denominator !== undefined) setDraft({ ...draft, denominator }); }}>{([1, 2, 4, 8, 16, 32] as const).map(value => <option key={value} value={value}>{value}</option>)}</select></label>
      </div>
    </>}
    {movesAnchor && <p className="variants-meter-message">Keep a point at tick zero. Move another point to zero first.</p>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || numerator === undefined || tick === undefined || movesAnchor || !changed} onClick={() => { void save(); }}>Save variant meter proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant meter draft</button>
    </div>
    {message && <p className="variants-meter-message" role="status" aria-label="Meter draft feedback" aria-live="polite">{message}</p>}
  </>;
}
