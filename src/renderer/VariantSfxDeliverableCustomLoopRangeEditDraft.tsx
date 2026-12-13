import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { HumanVariantSfxDeliverableCustomLoopRangeSchema, type HumanVariantRequest, type HumanVariantSfxDeliverableOriginal } from '../common/human-variants';
import { captureVariantSfxDeliverableCustomLoopRangeEditDraft, variantSfxDeliverableCustomLoopRangeEditDraftContext, variantSfxDeliverableCustomLoopRangeEditRequest, type VariantSfxDeliverableCustomLoopRangeEditDraftCapture, type VariantReview } from './variant-dialog-model';

type SfxDeliverableCustomLoopRangeEditRequest = Extract<HumanVariantRequest, { action: 'edit-sfx-deliverable-custom-loop-range' }>;
interface Draft { capture: VariantSfxDeliverableCustomLoopRangeEditDraftCapture; customLoopRange: boolean }
const optional = (value: number | undefined) => value === undefined ? 'Not set' : value;
function DeliverableOriginals({ row, position }: { row: HumanVariantSfxDeliverableOriginal; position: number }) {
  return <details className="variants-text-detail"><summary>Deliverable {position} · {row.name} · {row.id}</summary>
    <dl className="variants-meter-scope" aria-label={'Captured SFX deliverable originals ' + position}>
      <div><dt>Name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{row.name}</dd></div><div><dt>ID</dt><dd>{row.id}</dd></div><div><dt>Revision</dt><dd>{row.revision}</dd></div>
      <div><dt>Created</dt><dd>{row.createdAt}</dd></div><div><dt>Creator</dt><dd>{row.createdBy}</dd></div><div><dt>Updated</dt><dd>{row.updatedAt}</dd></div><div><dt>Editor</dt><dd>{row.updatedBy}</dd></div>
      <div><dt>Start tick</dt><dd>{row.startTick}</dd></div><div><dt>End tick</dt><dd>{row.endTick}</dd></div><div><dt>Variation count</dt><dd>{row.variantCount}</dd></div>
      <div><dt>Seamless loop</dt><dd>{row.seamlessLoop ? 'On' : 'Off'}</dd></div><div><dt>Loop start sample</dt><dd>{optional(row.loopStartSample)}</dd></div><div><dt>Loop end sample</dt><dd>{optional(row.loopEndSample)}</dd></div>
      <div><dt>Tail milliseconds</dt><dd>{row.tailMilliseconds}</dd></div><div><dt>Target LUFS</dt><dd>{row.targetLufs}</dd></div>
      <div><dt>Variation seed</dt><dd>{row.variation.seed}</dd></div><div><dt>Pitch range semitones</dt><dd>{row.variation.pitchRangeSemitones}</dd></div><div><dt>Gain range dB</dt><dd>{row.variation.gainRangeDb}</dd></div><div><dt>Timing range milliseconds</dt><dd>{row.variation.timingRangeMilliseconds}</dd></div>
      <div><dt>Naming template</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{row.namingTemplate}</dd></div><div><dt>Export format</dt><dd>{row.exportFormat}</dd></div>
    </dl><dl className="variants-meter-scope" aria-label={'Captured SFX deliverable tags ' + position}>
      {row.tags.length ? row.tags.map((tag, index) => <div key={index}><dt>Tag {index + 1}</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{tag === '' ? 'Empty' : tag}</dd></div>) : <div><dt>Tags</dt><dd>Empty</dd></div>}
    </dl>
  </details>;
}
function customLoopRangeActive(row: HumanVariantSfxDeliverableOriginal) {
  return row.loopStartSample !== undefined && row.loopEndSample !== undefined;
}
function customBoundsAvailable(row: HumanVariantSfxDeliverableOriginal | undefined) {
  return Boolean(row && ((row.loopStartSample === undefined && row.loopEndSample === undefined)
    || (Number.isSafeInteger(row.loopStartSample) && Number.isSafeInteger(row.loopEndSample) && row.loopStartSample !== undefined && row.loopEndSample !== undefined && row.loopStartSample < row.loopEndSample)));
}
export function VariantSfxDeliverableCustomLoopRangeEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant SFX deliverable Custom loop range edit proposal draft" summary="Change variant SFX deliverable Custom loop range"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SfxDeliverableCustomLoopRangeEditRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState('');
  const customLoopRangeField = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) customLoopRangeField.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantSfxDeliverableCustomLoopRangeEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context, options = originals?.deliverables ?? [];
  const choice = draft?.capture.deliverable.id ?? (options.some(row => row.id === selectedId) ? selectedId : '');
  const fresh = useDraftCapture(captureVariantSfxDeliverableCustomLoopRangeEditDraft, review, project, variant, choice);
  const boundsUnavailable = Boolean((fresh && !customBoundsAvailable(fresh.deliverable)) || (draft && !customBoundsAvailable(draft.capture.deliverable)));
  const capturedFrameCount = draft?.capture.context.frameRanges.find(row => row.deliverableId === choice)?.initializationFrameCount ?? null;
  const currentFrameCount = fresh?.context.frameRanges.find(row => row.deliverableId === choice)?.initializationFrameCount ?? null;
  const initializationUnavailable = Boolean(draft?.customLoopRange && (capturedFrameCount === null || currentFrameCount === null));
  const proposed = draft ? HumanVariantSfxDeliverableCustomLoopRangeSchema.safeParse(draft.customLoopRange) : undefined;
  const validValue = proposed?.success === true, unchanged = Boolean(draft && proposed?.success && proposed.data === customLoopRangeActive(draft.capture.deliverable));
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const missing = unavailable && available.supported && !available.context?.deliverables.some(row => row.id === choice);
  const changed = originalsChanged(draft?.capture, fresh);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.deliverable.id); setDraft(previous => ({ capture: fresh, customLoopRange: previous ? previous.customLoopRange : customLoopRangeActive(fresh.deliverable) })); setMessage('');
    customLoopRangeField.current?.focus();
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || boundsUnavailable || initializationUnavailable || unchanged || !validValue) return;
    if (changed) { setMessage('The compared SFX deliverable originals or comparison changed. Reload the originals before changing the Custom loop range of this deliverable.'); return; }
    let request: SfxDeliverableCustomLoopRangeEditRequest;
    try { request = variantSfxDeliverableCustomLoopRangeEditRequest(draft.capture, project, variant, draft.customLoopRange); }
    catch { setMessage('Compare this active variant again and reload its complete SFX deliverable originals before changing its Custom loop range.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant SFX deliverable Custom loop range edit was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Initialize or remove the paired custom loop points of one existing recorded SFX deliverable. On sets Start to zero and End to the observed frame count of the compared range. Off removes both points. Seamless loop and Tail stay unchanged. Review the proposed points before saving. Compare again after saving; Undo restores the original points.</small>
    <label>Compared variant SFX deliverable for Custom loop range editing<select aria-label="Compared variant SFX deliverable for Custom loop range editing" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded SFX deliverable.' : available.supported ? 'Compared variant has no recorded SFX deliverables.' : 'Compare to obtain complete recorded SFX deliverable originals.'}</option>
      {options.map((row, index) => <option key={row.id} value={row.id}>{index + 1}. {row.name} · {row.id}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant SFX deliverable Custom loop range edit draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant SFX deliverable Custom loop range edit</button>}
      <small>Reload refreshes the selected deliverable and all recorded originals, keeping the proposed Custom loop range setting and refreshing its observed initialization frames. Review the new originals after Reload. Cancel to choose another deliverable.</small>
    </div>
    {boundsUnavailable && <small role="status" aria-label="SFX deliverable Custom loop range edit custom bounds availability">Custom loop points must both be absent or form a complete safe interval with Start before End. Reload to review current bounds or Cancel to choose another deliverable.</small>}
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant SFX deliverable Custom loop range edit draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded deliverable</dt><dd>{draft.capture.deliverable.id}</dd><dd>Revision {draft.capture.deliverable.revision}</dd></div>
        <div><dt>Original deliverable name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.capture.deliverable.name}</dd></div><div><dt>Original Custom loop range</dt><dd>{customLoopRangeActive(draft.capture.deliverable) ? 'On' : 'Off'}</dd></div>
        <div><dt>Proposed Custom loop range</dt><dd>{proposed?.success ? proposed.data ? 'On' : 'Off' : 'Invalid Custom loop range'}</dd></div>
        <div><dt>Captured initialization frame count</dt><dd>{capturedFrameCount ?? 'Unavailable'}</dd></div>
        <div><dt>Proposed Loop start frame</dt><dd>{draft.customLoopRange ? capturedFrameCount === null ? 'Unavailable' : 0 : 'Not set'}</dd></div>
        <div><dt>Proposed Loop end frame</dt><dd>{draft.customLoopRange ? capturedFrameCount ?? 'Unavailable' : 'Not set'}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured SFX deliverable Custom loop range edit proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.capture.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.capture.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured SFX deliverable originals · {draft.capture.context.deliverables.length} deliverables</summary><div aria-label="Captured variant SFX deliverable Custom loop range edit content">{draft.capture.context.deliverables.map((row, index) => <DeliverableOriginals key={row.id} row={row} position={index + 1} />)}<dl className="variants-meter-scope" aria-label="Captured SFX deliverable initialization frames">{draft.capture.context.frameRanges.map((row, index) => <div key={row.deliverableId}><dt>Deliverable {index + 1} initialization frames</dt><dd>{row.deliverableId}</dd><dd>{row.initializationFrameCount ?? 'Unavailable'}</dd></div>)}</dl></div></details>
      <label>Variant SFX deliverable Custom loop range<input ref={customLoopRangeField} aria-label="Variant SFX deliverable Custom loop range" type="checkbox" style={{ width: 'auto', justifySelf: 'start', padding: 0 }} checked={draft.customLoopRange} disabled={busy || boundsUnavailable} onChange={event => { const customLoopRange = event.target.checked; setDraft(previous => previous ? { ...previous, customLoopRange } : previous); setMessage(''); }} /></label>
      {initializationUnavailable && <small role="status" aria-label="SFX deliverable Custom loop range edit initialization availability">The compared range cannot provide a safe positive frame count for initialization. You can remove a valid existing custom range.</small>}
      {unavailable && <small role="status" aria-label="Captured SFX deliverable Custom loop range edit availability">{missing ? 'The captured recorded deliverable is absent from this comparison. Cancel to choose another deliverable.' : 'This comparison cannot recapture the complete SFX deliverable originals. Compare again before changing the Custom loop range of this deliverable.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || boundsUnavailable || initializationUnavailable || unchanged || !validValue} onClick={() => { void save(); }}>Save variant SFX deliverable Custom loop range proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant SFX deliverable Custom loop range edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="SFX deliverable Custom loop range edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
