import { useDraftCapture, useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantCompSegmentRemovalDraft, variantCompSegmentRemovalDraftOptions, variantCompSegmentRemovalRequest, type VariantCompSegmentRemovalDraftCapture, type VariantReview } from './variant-dialog-model';

type CompSegmentRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-comp-segment' }>;
const originalFields = ['segmentId', 'createdAt', 'revision', 'trackId', 'takeLaneId', 'startTick', 'endTick'] as const;

export function VariantCompSegmentRemovalDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant audio comp segment removal proposal draft" summary="Remove variant audio comp segment"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: CompSegmentRemovalRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantCompSegmentRemovalDraftCapture>();
  const [selectedId, setSelectedId] = useState('');
  const remove = useRef<HTMLButtonElement>(null);
  const [comparedReview, setComparedReview] = useState<VariantReview>();
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) remove.current?.focus(); }, [draft]);
  const available = useMemo(() => {
    try { return { segments: variantCompSegmentRemovalDraftOptions(review, project, variant), supported: true }; }
    catch { return { segments: [], supported: false }; }
  }, [review, project, variant]);
  const options = draft?.review.comparison.variantCompSegments ?? available.segments;
  const choice = draft?.expectedCompSegment.segmentId ?? (available.segments.some(segment => segment.segmentId === selectedId) ? selectedId : available.segments[0]?.segmentId ?? '');
  const fresh = useDraftCapture(captureVariantCompSegmentRemovalDraft, review, project, variant, choice);
  const busy = disabled || saving;
  const unavailable = Boolean(draft && review && review !== comparedReview && !fresh);
  const missing = unavailable && available.supported;
  const changed = Boolean(draft && fresh && (originalFields.some(field => !Object.is(draft.segment[field], fresh.segment[field]))
    || JSON.stringify(draft.review.comparison.comparisonCapture) !== JSON.stringify(fresh.review.comparison.comparisonCapture)));
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setComparedReview(review);
    setSelectedId(fresh.expectedCompSegment.segmentId); setDraft(fresh); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The compared segment or comparison changed. Reload its originals before removing it. Your draft is still here.'); return; }
    let request: CompSegmentRemovalRequest;
    try { request = variantCompSegmentRemovalRequest(draft, project, variant); }
    catch { setMessage('Compare this active variant again and reload the compared audio comp segment before removing it. Your draft is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant removal was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Review this segment before removing it from the variant proposal. Its take lane and clips stay available. Undo restores the segment. Uncovered ranges play silence.</small>
    <label>Compared variant audio comp segment to remove<select aria-label="Compared variant audio comp segment to remove" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">{available.supported ? 'Compared variant has no audio comp segments.' : 'Compare to obtain complete variant audio comp segments.'}</option>}
      {options.map((segment, index) => <option key={segment.segmentId} value={segment.segmentId}>{index + 1}. {segment.segmentId} · {segment.trackId} · {segment.takeLaneId}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant audio comp segment removal draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant audio comp segment removal</button>}
      <small>Reload refreshes the captured originals for this segment. Cancel to choose another segment. Compare again after removing it.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant audio comp segment removal draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div>
        <div><dt>Compared audio comp segment identifier</dt><dd>{draft.expectedCompSegment.segmentId}</dd></div>
        <div><dt>Track identifier</dt><dd>{draft.segment.trackId}</dd></div>
        <div><dt>Original take lane identifier</dt><dd>{draft.segment.takeLaneId}</dd></div>
        <div><dt>Start</dt><dd>{Object.is(draft.segment.startTick, -0) ? '-0' : String(draft.segment.startTick)} ticks</dd></div>
        <div><dt>End</dt><dd>{String(draft.segment.endTick)} ticks</dd></div>
        <div><dt>Creation</dt><dd>{draft.expectedCompSegment.createdAt}</dd></div>
        <div><dt>Revision</dt><dd>{draft.expectedCompSegment.revision}</dd></div>
      </dl>
      {unavailable && <small role="status">{missing ? 'The captured segment is absent from this comparison. Cancel to choose another segment.' : 'This comparison cannot recapture the segment. Compare again before removing it.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={remove} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Remove variant audio comp segment proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant audio comp segment removal draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Audio comp segment removal draft feedback" aria-live="polite">{message}</p>}
  </>;
}
