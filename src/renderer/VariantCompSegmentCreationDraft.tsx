import { useDraftCapture, useDraftSubmission } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { captureVariantCompSegmentCreationDraft, variantCompSegmentCreationDraftOptions, variantCompSegmentCreationRequest, variantTempoDraftTick, type VariantCompSegmentCreationDraftCapture, type VariantReview } from './variant-dialog-model';

type CompSegmentCreationRequest = Extract<HumanVariantRequest, { action: 'add-comp-segment' }>;
interface Draft { capture: VariantCompSegmentCreationDraftCapture; startTick: string; endTick: string }
const draftRange = (draft: Draft | undefined) => {
  if (!draft) return undefined;
  const startTick = /^\d+$/.test(draft.startTick) ? variantTempoDraftTick(draft.startTick) : undefined;
  const endTick = /^\d+$/.test(draft.endTick) ? variantTempoDraftTick(draft.endTick) : undefined;
  return startTick !== undefined && endTick !== undefined && endTick > startTick ? { startTick, endTick } : undefined;
};

export function VariantCompSegmentCreationDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant audio comp segment creation proposal draft" summary="Add variant audio comp segment"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: CompSegmentCreationRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [selectedId, setSelectedId] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const [comparedReview, setComparedReview] = useState<VariantReview>();
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) { field.current?.focus(); field.current?.select(); } }, [focusCapture]);
  const available = useMemo(() => {
    try { return { lanes: variantCompSegmentCreationDraftOptions(review, project, variant), supported: true }; }
    catch { return { lanes: [], supported: false }; }
  }, [review, project, variant]);
  const options = draft?.capture.review.comparison.variantAudioCompTakeLanes ?? available.lanes;
  const choice = draft?.capture.expectedTakeLane.takeLaneId ?? (selectedId || available.lanes[0]?.takeLaneId || '');
  const fresh = useDraftCapture(captureVariantCompSegmentCreationDraft, review, project, variant, choice);
  const busy = disabled || saving, range = draftRange(draft);
  const unavailable = Boolean(draft && review && review !== comparedReview && !fresh);
  const missing = unavailable && available.supported;
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.capture.lane) !== JSON.stringify(fresh.lane)
    || JSON.stringify(draft.capture.review.comparison.comparisonCapture) !== JSON.stringify(fresh.review.comparison.comparisonCapture)));
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setComparedReview(review); setSelectedId(fresh.expectedTakeLane.takeLaneId);
    setDraft({ capture: fresh, startTick: draft?.startTick ?? '', endTick: draft?.endTick ?? '' }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || !range || unavailable) return;
    if (changed) { setMessage('The compared take lane, track or comparison changed. Reload its originals before adding. Your tick fields are still here.'); return; }
    let request: CompSegmentCreationRequest;
    try { request = variantCompSegmentCreationRequest(draft.capture, project, variant, range.startTick, range.endTick); }
    catch { setMessage('Compare this active variant again and reload the compared audio take lane before adding. Your tick fields are still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant addition was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Add one segment on an existing audio take in the variant proposal. Existing segments and clips stay. Undo removes the new segment.</small>
    <label>Compared variant audio take for a new comp segment<select aria-label="Compared variant audio take for a new comp segment" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      {!options.length && <option value="">{available.supported ? 'Compared variant has no audio take lanes.' : 'Compare to obtain complete variant audio take lanes.'}</option>}
      {choice && !options.some(lane => lane.takeLaneId === choice) && <option value={choice}>Unavailable take lane · {choice}</option>}
      {options.map((lane, index) => <option key={lane.takeLaneId} value={lane.takeLaneId}>{index + 1}. {lane.track.name} · {lane.name} · {lane.takeLaneId}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant audio comp segment creation draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant audio comp creation scope</button>}
      <small>Reload refreshes the take and track originals and keeps both tick fields. Cancel to choose another take. Compare again after adding.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant audio comp creation draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div>
        <div><dt>Compared audio take</dt><dd>{draft.capture.lane.name}</dd></div>
        <div><dt>Take lane identifier</dt><dd>{draft.capture.lane.takeLaneId}</dd></div>
        <div><dt>Take creation</dt><dd>{draft.capture.lane.createdAt}</dd></div>
        <div><dt>Take revision</dt><dd>{draft.capture.lane.revision}</dd></div>
        <div><dt>Take active</dt><dd>{String(draft.capture.lane.active)}</dd></div>
        <div><dt>Ordered take clip identifiers</dt><dd><ol>{draft.capture.lane.clipIds.map((id, index) => <li key={index}>{id}</li>)}</ol>{!draft.capture.lane.clipIds.length && 'Empty take lane'}</dd></div>
        <div><dt>Owning audio track</dt><dd>{draft.capture.lane.track.name}</dd></div>
        <div><dt>Track identifier</dt><dd>{draft.capture.lane.trackId}</dd></div>
        <div><dt>Track creation</dt><dd>{draft.capture.lane.track.createdAt}</dd></div>
        <div><dt>Track revision</dt><dd>{draft.capture.lane.track.revision}</dd></div>
        <div><dt>Track kind</dt><dd>{draft.capture.lane.track.kind}</dd></div>
      </dl>
      <div className="variants-settings-fields" role="group" aria-label="Variant audio comp creation draft fields">
        <label>New audio comp start (ticks)<input ref={field} type="text" inputMode="numeric" aria-label="New variant audio comp start ticks" value={draft.startTick} disabled={busy} onChange={event => setDraft({ ...draft, startTick: event.target.value })} /></label>
        <label>New audio comp end (ticks)<input type="text" inputMode="numeric" aria-label="New variant audio comp end ticks" value={draft.endTick} disabled={busy} onChange={event => setDraft({ ...draft, endTick: event.target.value })} /></label>
      </div>
      <small>Enter whole start/end ticks with the end after the start. Overlapping segments are refused. An empty take or uncovered range plays silence.</small>
      {unavailable && <p className="variants-lyric-message" role="status" aria-label="Audio comp creation availability" aria-live="polite">{missing ? 'The captured audio take is unavailable in this comparison. Its originals and tick fields remain; cancel to choose another take.' : 'This comparison has incomplete take or track originals. The capture and tick fields remain. Compare again to reload.'}</p>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !range || unavailable} onClick={() => { void save(); }}>Add variant audio comp segment proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant audio comp segment creation draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Audio comp creation draft feedback" aria-live="polite">{message}</p>}
  </>;
}
