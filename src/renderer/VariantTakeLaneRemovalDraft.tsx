import { useDraftCapture, useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantTakeLaneRemovalDraft, variantTakeLaneRemovalDraftOptions, variantTakeLaneRemovalRequest, type VariantTakeLaneRemovalDraftCapture, type VariantReview } from './variant-dialog-model';

type TakeLaneRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-take-lane' }>;
function refusal(lane: VariantTakeLaneRemovalDraftCapture['lane'] | undefined): string {
  if (!lane) return '';
  return [lane.active && 'This compared take is active.', lane.clipIds.length > 0 && 'This take contains ' + lane.clipIds.length + (lane.clipIds.length === 1 ? ' clip.' : ' clips.'),
    lane.clipReferenceCount > 0 && 'Referenced by ' + lane.clipReferenceCount + (lane.clipReferenceCount === 1 ? ' clip.' : ' clips.'), lane.compReferenceCount > 0 && 'Referenced by ' + lane.compReferenceCount + (lane.compReferenceCount === 1 ? ' comp segment.' : ' comp segments.')].filter(Boolean).join(' ');
}

export function VariantTakeLaneRemovalDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant take lane removal proposal draft" summary="Remove empty variant take lane"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: TakeLaneRemovalRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantTakeLaneRemovalDraftCapture>();
  const [selectedId, setSelectedId] = useState('');
  const remove = useRef<HTMLButtonElement>(null);
  const [comparedReview, setComparedReview] = useState<VariantReview>();
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) remove.current?.focus(); }, [draft]);
  const available = useMemo(() => {
    try { return { lanes: variantTakeLaneRemovalDraftOptions(review, project, variant), supported: true }; }
    catch { return { lanes: [], supported: false }; }
  }, [review, project, variant]);
  const options = draft?.review.comparison.variantTakeLaneRemovalValues ?? available.lanes;
  const choice = draft?.expectedTakeLane.takeLaneId ?? (available.lanes.some(lane => lane.takeLaneId === selectedId) ? selectedId : available.lanes[0]?.takeLaneId ?? '');
  const fresh = useDraftCapture(captureVariantTakeLaneRemovalDraft, review, project, variant, choice);
  const busy = disabled || saving;
  const unavailable = Boolean(draft && review !== comparedReview && !fresh);
  const currentLane = available.lanes.find(lane => lane.takeLaneId === choice);
  const missing = unavailable && available.supported && !currentLane;
  const unsafe = refusal(currentLane);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.lane) !== JSON.stringify(fresh.lane)
    || JSON.stringify(draft.review.comparison.comparisonCapture) !== JSON.stringify(fresh.review.comparison.comparisonCapture)));
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setComparedReview(review); setSelectedId(fresh.expectedTakeLane.takeLaneId); setDraft(fresh); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The compared take or comparison changed. Reload its originals before removing it. Your draft is still here.'); return; }
    let request: TakeLaneRemovalRequest;
    try { request = variantTakeLaneRemovalRequest(draft, project, variant); }
    catch { setMessage('Compare this active variant again and reload the empty take before removing it. Your draft is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant take removal was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Remove only an empty inactive take with no clip or comp references from this variant proposal. Active selections stay as they are. Undo restores the removed take.</small>
    <label>Compared variant take lane to remove<select aria-label="Compared variant take lane to remove" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">{available.supported ? 'Compared variant has no supported take lanes.' : 'Compare to obtain complete supported take lane originals.'}</option>}
      {options.map((lane, index) => <option key={lane.takeLaneId} value={lane.takeLaneId}>{index + 1}. {lane.name} · {lane.track.name} · {lane.takeLaneId}</option>)}
    </select></label>
    {!draft && unsafe && <small role="status" aria-label="Take lane removal eligibility">{unsafe} Choose an empty inactive take without references.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant take lane removal draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant take lane removal</button>}
      <small>Reload refreshes the captured originals for this take. Cancel to choose another take. Compare again after removing it.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant take lane removal draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div>
        <div><dt>Compared take lane identifier</dt><dd>{draft.expectedTakeLane.takeLaneId}</dd></div>
        <div><dt>Original take name</dt><dd>{draft.lane.name}</dd></div>
        <div><dt>Original active state</dt><dd>{draft.lane.active ? 'Active' : 'Inactive'}</dd></div>
        <div><dt>Original clip membership</dt><dd>{draft.lane.clipIds.length ? draft.lane.clipIds.join(', ') : 'None (empty)'}</dd></div>
        <div><dt>Clip references</dt><dd>{draft.lane.clipReferenceCount}</dd></div>
        <div><dt>Comp segment references</dt><dd>{draft.lane.compReferenceCount}</dd></div>
        <div><dt>Creation</dt><dd>{draft.expectedTakeLane.createdAt}</dd></div>
        <div><dt>Revision</dt><dd>{draft.expectedTakeLane.revision}</dd></div>
        <div><dt>Track identifier</dt><dd>{draft.lane.track.trackId}</dd></div>
        <div><dt>Original track name</dt><dd>{draft.lane.track.name}</dd></div>
        <div><dt>Original track kind</dt><dd>{draft.lane.track.kind}</dd></div>
        <div><dt>Track creation</dt><dd>{draft.lane.track.createdAt}</dd></div>
        <div><dt>Track revision</dt><dd>{draft.lane.track.revision}</dd></div>
      </dl>
      {unavailable && <small role="status" aria-label="Captured take removal availability">{missing ? 'The captured take is absent from this comparison. Cancel to choose another take.' : unsafe ? unsafe + ' The captured take cannot be removed. Your originals are still here.' : 'This comparison cannot recapture the take. Compare again before removing it.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={remove} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Remove variant take lane proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant take lane removal draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Take lane removal draft feedback" aria-live="polite">{message}</p>}
  </>;
}
