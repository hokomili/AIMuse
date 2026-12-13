import { useDraftCapture, useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantCompSegmentRangeDraft, variantCompSegmentRangeDraftOptions, variantCompSegmentRangeEditRequest, variantTempoDraftTick, type VariantCompSegmentRangeDraftCapture, type VariantReview } from './variant-dialog-model';

type CompSegmentRangeRequest = Extract<HumanVariantRequest, { action: 'edit-comp-segment-range' }>;
interface Draft { capture: VariantCompSegmentRangeDraftCapture; startTick: string; endTick: string }
const draftRange = (draft: Draft | undefined) => {
  if (!draft) return undefined;
  const startTick = /^\d+$/.test(draft.startTick) ? variantTempoDraftTick(draft.startTick) : undefined;
  const endTick = /^\d+$/.test(draft.endTick) ? variantTempoDraftTick(draft.endTick) : undefined;
  return startTick !== undefined && endTick !== undefined && endTick > startTick ? { startTick, endTick } : undefined;
};
const unchanged = (draft: Draft | undefined) => {
  const range = draftRange(draft);
  return !draft || !range || (range.startTick === draft.capture.segment.startTick && range.endTick === draft.capture.segment.endTick);
};

export function VariantCompSegmentRangeDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant audio comp range proposal draft" summary="Edit variant audio comp range"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: CompSegmentRangeRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [selectedId, setSelectedId] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) { field.current?.focus(); field.current?.select(); } }, [focusCapture]);
  const available = useMemo(() => {
    try { return { segments: variantCompSegmentRangeDraftOptions(review, project, variant), supported: true }; }
    catch { return { segments: [], supported: false }; }
  }, [review, project, variant]);
  const options = draft?.capture.review.comparison.variantCompSegments ?? available.segments;
  const choice = draft?.capture.expectedCompSegment.segmentId ?? (available.segments.some(segment => segment.segmentId === selectedId) ? selectedId : available.segments[0]?.segmentId ?? '');
  const fresh = useDraftCapture(captureVariantCompSegmentRangeDraft, review, project, variant, choice);
  const busy = disabled || saving;
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.expectedCompSegment.segmentId);
    setDraft({ capture: fresh, startTick: draft?.startTick ?? String(fresh.segment.startTick), endTick: draft?.endTick ?? String(fresh.segment.endTick) });
    setMessage('');
  };
  const save = async () => {
    const range = draftRange(draft);
    if (busy || pending.current || !draft || !range || unchanged(draft)) return;
    let request: CompSegmentRangeRequest;
    try { request = variantCompSegmentRangeEditRequest(draft.capture, project, variant, range.startTick, range.endTick); }
    catch { setMessage('Compare this active variant again and reload the compared audio comp segment before saving. Your draft is still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant save was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Edit this existing audio comp segment start and end in the variant proposal. Undo restores the prior proposal.</small>
    <label>Compared variant audio comp segment to move<select aria-label="Compared variant audio comp segment to move" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">{available.supported ? 'Compared variant has no audio comp segments.' : 'Compare to obtain complete variant audio comp segments.'}</option>}
      {options.map((segment, index) => <option key={segment.segmentId} value={segment.segmentId}>{index + 1}. {segment.segmentId} · {segment.trackId} · {segment.takeLaneId}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant audio comp range draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant audio comp range</button>}
      <small>Reload refreshes the captured segment and keeps both draft fields. Cancel to choose another segment. Compare again after saving.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant audio comp range draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Compared audio comp segment identifier</dt><dd>{draft.capture.expectedCompSegment.segmentId}</dd></div>
        <div><dt>Track identifier</dt><dd>{draft.capture.segment.trackId}</dd></div>
        <div><dt>Take lane identifier</dt><dd>{draft.capture.segment.takeLaneId}</dd></div>
        <div><dt>Start</dt><dd>{Object.is(draft.capture.segment.startTick, -0) ? '-0' : String(draft.capture.segment.startTick)} ticks</dd></div>
        <div><dt>End</dt><dd>{String(draft.capture.segment.endTick)} ticks</dd></div>
        <div><dt>Creation</dt><dd>{draft.capture.expectedCompSegment.createdAt}</dd></div>
        <div><dt>Revision</dt><dd>{draft.capture.expectedCompSegment.revision}</dd></div>
      </dl>
      <div className="variants-settings-fields" role="group" aria-label="Variant audio comp range draft fields">
        <label>Audio comp start (ticks)<input ref={field} type="text" inputMode="numeric" aria-label="Variant audio comp start draft ticks" value={draft.startTick} disabled={busy} onChange={event => setDraft({ ...draft, startTick: event.target.value })} /></label>
        <label>Audio comp end (ticks)<input type="text" inputMode="numeric" aria-label="Variant audio comp end draft ticks" value={draft.endTick} disabled={busy} onChange={event => setDraft({ ...draft, endTick: event.target.value })} /></label>
      </div>
      <small>Enter both values as whole ticks. The end must follow the start.</small>
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draftRange(draft) || unchanged(draft)} onClick={() => { void save(); }}>Save variant audio comp range proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant audio comp range draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Audio comp range draft feedback" aria-live="polite">{message}</p>}
  </>;
}
