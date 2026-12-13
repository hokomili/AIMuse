import { useDraftCapture, useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantTempoDraft, variantTempoDraftBpm, variantTempoDraftTick, variantTempoDraftOptions, variantTempoEditRequest, type VariantReview, type VariantTempoDraftCapture } from './variant-dialog-model';

type TempoRequest = Extract<HumanVariantRequest, { action: 'edit-tempo' }>;
interface Draft { capture: VariantTempoDraftCapture; text: string; curve: 'step' | 'linear'; tickText: string }
export function VariantTempoDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel className="variants-tempo-draft" label="Variant tempo proposal draft" summary="Edit variant tempo"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: TempoRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [selectedId, setSelectedId] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) field.current?.focus(); }, [focusCapture]);
  const freshOptions = useMemo(() => { try { return variantTempoDraftOptions(review, project, variant); } catch { return []; } }, [review, project, variant]);
  const options = draft?.capture.review.comparison.variantTempoEvents ?? freshOptions;
  const choice = draft?.capture.tempo.eventId ?? (freshOptions.some(point => point.eventId === selectedId) ? selectedId : freshOptions[0]?.eventId ?? '');
  const fresh = useDraftCapture(captureVariantTempoDraft, review, project, variant, choice);
  const busy = disabled || saving, bpm = draft ? variantTempoDraftBpm(draft.text) : undefined, tick = draft ? variantTempoDraftTick(draft.tickText) : undefined;
  const changed = Boolean(draft && (bpm !== draft.capture.tempo.bpm || draft.curve !== draft.capture.tempo.curve || tick !== draft.capture.tempo.tick));
  const movesAnchor = Boolean(draft && tick !== undefined && tick !== 0 && draft.capture.tempo.tick === 0 && !draft.capture.review.comparison.variantTempoEvents?.some(point => point.eventId !== draft.capture.tempo.eventId && point.tick === 0));
  const load = () => { if (busy || pending.current || !fresh) return; setSelectedId(fresh.tempo.eventId); setDraft({ capture: fresh, text: String(fresh.tempo.bpm), curve: fresh.tempo.curve, tickText: String(fresh.tempo.tick) }); setMessage(''); };
  const save = async () => {
    if (busy || pending.current || !draft || bpm === undefined || tick === undefined || movesAnchor || !changed) return;
    let request: TempoRequest;
    try { request = variantTempoEditRequest(draft.capture, project, variant, bpm, draft.curve, tick); }
    catch { setMessage('Compare this active variant again and reload the compared tempo point before saving. Your draft is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant save was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Main tempo stays. This edits the chosen existing variant point. {draft && tick !== undefined && tick !== draft.capture.tempo.tick ? 'Position changes for this point only.' : 'Position stays.'} Undo restores the prior proposal.</small>
    <small>At a shared tick, the final listed point controls timing. Step holds the tempo; Linear ramps to the next tick. The final tempo stays constant. Moving sorts the map. Other point positions stay. Enter whole ticks using digits.</small>
    <label>Compared variant tempo point<select aria-label="Compared variant tempo point" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">Compare to obtain tempo points</option>}
      {options.map((point, index) => <option key={point.eventId} value={point.eventId}>{index + 1}. Tick {point.tick} · {point.bpm} BPM · {point.curve} · {point.eventId}</option>)}
    </select></label>
    <div className="variants-tempo-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant tempo draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant tempo</button>}
      <small>Reload replaces your draft with the freshly compared position, BPM and curve. Cancel to choose another point. Compare again after saving.</small>
    </div>
    {draft && <>
      <dl className="variants-tempo-scope" aria-label="Variant tempo draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Tempo point</dt><dd>{draft.capture.tempo.eventId}</dd></div>
        <div><dt>Position</dt><dd>{draft.capture.tempo.tick} ticks</dd></div>
        <div><dt>Curve</dt><dd>{draft.capture.tempo.curve}</dd></div>
        <div><dt>Compared tempo</dt><dd>{draft.capture.tempo.bpm} BPM</dd></div>
      </dl>
      <div className="variants-tempo-draft-fields">
        <label>Position (ticks)<input type="number" min={0} max={Number.MAX_SAFE_INTEGER} step={1} aria-label="Variant tempo draft tick" value={draft.tickText} disabled={busy} onChange={event => setDraft({ ...draft, tickText: event.target.value })} /></label>
        <label>Variant tempo BPM<input ref={field} type="number" min={20} max={400} step="any" aria-label="Variant tempo draft BPM" value={draft.text} disabled={busy} onChange={event => setDraft({ ...draft, text: event.target.value })} /></label>
        <label>Variant tempo curve<select aria-label="Variant tempo draft curve" value={draft.curve} disabled={busy} onChange={event => { const curve = event.target.value; if (curve === 'step' || curve === 'linear') setDraft({ ...draft, curve }); }}><option value="step">Step</option><option value="linear">Linear</option></select></label>
      </div>
    </>}
    {movesAnchor && <p className="variants-tempo-message">Keep a point at tick zero. Move another point to zero first.</p>}
    <div className="variants-tempo-actions">
      <button type="button" className="primary" disabled={busy || !draft || bpm === undefined || tick === undefined || movesAnchor || !changed} onClick={() => { void save(); }}>Save variant tempo proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant tempo draft</button>
    </div>
    {message && <p className="variants-tempo-message" role="status" aria-label="Variant tempo draft" aria-live="polite">{message}</p>}
  </>;
}
