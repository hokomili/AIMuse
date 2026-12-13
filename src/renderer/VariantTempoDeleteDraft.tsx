import { useDraftCapture, useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantTempoDraft, variantTempoDeleteRequest, variantTempoDraftOptions, type VariantReview, type VariantTempoDraftCapture } from './variant-dialog-model';

type TempoRequest = Extract<HumanVariantRequest, { action: 'delete-tempo' }>;
export function VariantTempoDeleteDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel className="variants-tempo-draft variants-tempo-delete-draft" label="Variant tempo point removal" summary="Remove variant tempo point"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: TempoRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantTempoDraftCapture>();
  const [selectedId, setSelectedId] = useState('');
  const scope = useRef<HTMLDListElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft;
  useLayoutEffect(() => { if (focusCapture) scope.current?.focus(); }, [focusCapture]);
  const freshOptions = useMemo(() => { try { return variantTempoDraftOptions(review, project, variant); } catch { return []; } }, [review, project, variant]);
  const options = draft?.review.comparison.variantTempoEvents ?? freshOptions;
  const choice = draft?.tempo.eventId ?? (freshOptions.some(point => point.eventId === selectedId) ? selectedId : freshOptions[0]?.eventId ?? '');
  const fresh = useDraftCapture(captureVariantTempoDraft, review, project, variant, choice);
  const busy = disabled || saving, protectedPoint = draft?.tempo.tick === 0;
  const load = () => { if (busy || pending.current || !fresh) return; setSelectedId(fresh.tempo.eventId); setDraft(fresh); setMessage(''); };
  const remove = async () => {
    if (busy || pending.current || !draft || protectedPoint) return;
    let request: TempoRequest;
    try { request = variantTempoDeleteRequest(draft, project, variant); }
    catch { setMessage('Compare this active variant again and reload the chosen point before removing it. Your review is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant removal was not confirmed. Compare again before reviewing another point.');
  };
  return <>
    <small>Main tempo and other points stay. Undo restores the removed point.</small>
    <small>Removing a point changes this proposal’s tempo map. At a shared tick, removing the final listed point makes the previous point control timing.</small>
    <label>Compared point to remove<select aria-label="Compared variant tempo point to remove" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">Compare to obtain tempo points</option>}
      {options.map((point, index) => <option key={point.eventId} value={point.eventId}>{index + 1}. Tick {point.tick} · {point.bpm} BPM · {point.curve} · {point.eventId}</option>)}
    </select></label>
    <div className="variants-tempo-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Review tempo point removal</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared point for removal</button>}
      <small>Reload reviews the current values of the chosen point. Cancel to choose another point. Compare again after removal.</small>
    </div>
    {draft && <dl ref={scope} tabIndex={-1} className="variants-tempo-scope" aria-label="Variant tempo point removal scope">
      <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div>
      <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div>
      <div><dt>Tempo point</dt><dd>{draft.tempo.eventId}</dd></div>
      <div><dt>Position</dt><dd>{draft.tempo.tick} ticks</dd></div>
      <div><dt>Tempo</dt><dd>{draft.tempo.bpm} BPM</dd></div>
      <div><dt>Curve</dt><dd>{draft.tempo.curve}</dd></div>
    </dl>}
    {protectedPoint && <p className="variants-tempo-message">A point at tick zero stays. Move it first while keeping another point at zero.</p>}
    <div className="variants-tempo-actions">
      <button type="button" className="primary" disabled={busy || !draft || protectedPoint} onClick={() => { void remove(); }}>Remove reviewed tempo point</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel tempo point removal</button>
    </div>
    {message && <p className="variants-tempo-message" role="status" aria-label="Tempo point removal feedback" aria-live="polite">{message}</p>}
  </>;
}
