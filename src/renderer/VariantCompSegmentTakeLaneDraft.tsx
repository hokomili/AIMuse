import { useDraftCapture, useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantCompSegmentTakeLaneDraft, variantCompSegmentRangeDraftOptions, variantCompSegmentTakeLaneEditRequest, type VariantCompSegmentTakeLaneDraftCapture, type VariantReview } from './variant-dialog-model';

type CompSegmentTakeLaneRequest = Extract<HumanVariantRequest, { action: 'edit-comp-segment-take-lane' }>;
interface Draft { capture: VariantCompSegmentTakeLaneDraftCapture; takeLaneId: string }
const unchanged = (draft: Draft | undefined) => !draft || draft.takeLaneId === draft.capture.segment.takeLaneId || !draft.capture.lanes.some(lane => lane.takeLaneId === draft.takeLaneId);

export function VariantCompSegmentTakeLaneDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant audio comp take lane proposal draft" summary="Edit variant audio comp take lane"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: CompSegmentTakeLaneRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [selectedId, setSelectedId] = useState('');
  const field = useRef<HTMLSelectElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) field.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => {
    try { return { segments: variantCompSegmentRangeDraftOptions(review, project, variant), supported: true }; }
    catch { return { segments: [], supported: false }; }
  }, [review, project, variant]);
  const options = draft?.capture.review.comparison.variantCompSegments ?? available.segments;
  const choice = draft?.capture.expectedCompSegment.segmentId ?? (available.segments.some(segment => segment.segmentId === selectedId) ? selectedId : available.segments[0]?.segmentId ?? '');
  const fresh = useDraftCapture(captureVariantCompSegmentTakeLaneDraft, review, project, variant, choice);
  const busy = disabled || saving;
  const target = draft?.capture.lanes.find(lane => lane.takeLaneId === draft.takeLaneId);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.expectedCompSegment.segmentId);
    setDraft({ capture: fresh, takeLaneId: draft?.takeLaneId ?? fresh.segment.takeLaneId });
    setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || unchanged(draft)) return;
    let request: CompSegmentTakeLaneRequest;
    try { request = variantCompSegmentTakeLaneEditRequest(draft.capture, project, variant, draft.takeLaneId); }
    catch { setMessage('Compare this active variant again and reload the compared audio comp segment and take lanes before saving. Your draft is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant save was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Choose an existing take lane on this audio track for the variant comp segment. Its start and end stay the same. Undo restores the prior proposal.</small>
    <label>Compared variant audio comp segment to retarget<select aria-label="Compared variant audio comp segment to retarget" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">{available.supported ? 'Compared variant has no audio comp segments.' : 'Compare to obtain complete variant audio comp segments.'}</option>}
      {options.map((segment, index) => <option key={segment.segmentId} value={segment.segmentId}>{index + 1}. {segment.segmentId} · {segment.trackId} · {segment.takeLaneId}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant audio comp take lane draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant audio comp take lane</button>}
      <small>Reload refreshes the captured originals and keeps the chosen take lane identifier. Cancel to choose another segment. Compare again after saving.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant audio comp take lane draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Compared audio comp segment identifier</dt><dd>{draft.capture.expectedCompSegment.segmentId}</dd></div>
        <div><dt>Track identifier</dt><dd>{draft.capture.segment.trackId}</dd></div>
        <div><dt>Original take lane identifier</dt><dd>{draft.capture.segment.takeLaneId}</dd></div>
        <div><dt>Start</dt><dd>{Object.is(draft.capture.segment.startTick, -0) ? '-0' : String(draft.capture.segment.startTick)} ticks</dd></div>
        <div><dt>End</dt><dd>{String(draft.capture.segment.endTick)} ticks</dd></div>
        <div><dt>Creation</dt><dd>{draft.capture.expectedCompSegment.createdAt}</dd></div>
        <div><dt>Revision</dt><dd>{draft.capture.expectedCompSegment.revision}</dd></div>
      </dl>
      <label>Compared take lane for this audio comp segment<select ref={field} aria-label="Variant audio comp take lane draft choice" value={draft.takeLaneId} disabled={busy} onChange={event => setDraft({ ...draft, takeLaneId: event.target.value })}>
        {!target && <option value={draft.takeLaneId}>Unavailable compared take lane: {draft.takeLaneId}</option>}
        {draft.capture.lanes.map((lane, index) => <option key={lane.takeLaneId} value={lane.takeLaneId}>{index + 1}. {lane.name} · {lane.takeLaneId}</option>)}
      </select></label>
      {target ? <dl className="variants-meter-scope" aria-label="Compared target take lane originals">
        <div><dt>Take lane identifier</dt><dd>{target.takeLaneId}</dd></div>
        <div><dt>Name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{target.name}</dd></div>
        <div><dt>Track identifier</dt><dd>{target.trackId}</dd></div>
        <div><dt>Creation</dt><dd>{target.createdAt}</dd></div>
        <div><dt>Revision</dt><dd>{target.revision}</dd></div>
        <div><dt>Active</dt><dd>{String(target.active)}</dd></div>
        <div><dt>Ordered clip identifiers</dt><dd>{target.clipIds.length ? <ol>{target.clipIds.map((id, index) => <li key={JSON.stringify([id, index])}>{id}</li>)}</ol> : 'No clips.'}</dd></div>
      </dl> : <small role="status">The chosen take lane is absent from this comparison. Choose an available lane before saving.</small>}
      <small>An empty take lane plays silence in this segment.</small>
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || unchanged(draft)} onClick={() => { void save(); }}>Save variant audio comp take lane proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant audio comp take lane draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Audio comp take lane draft feedback" aria-live="polite">{message}</p>}
  </>;
}
