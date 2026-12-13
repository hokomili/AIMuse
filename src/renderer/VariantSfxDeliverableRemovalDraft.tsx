import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { type HumanVariantRequest, type HumanVariantSfxDeliverableOriginal } from '../common/human-variants';
import { captureVariantSfxDeliverableRemovalDraft, variantSfxDeliverableRemovalDraftContext, variantSfxDeliverableRemovalRequest, type VariantSfxDeliverableRemovalDraftCapture, type VariantReview } from './variant-dialog-model';

type SfxDeliverableRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-sfx-deliverable' }>;
interface Draft { capture: VariantSfxDeliverableRemovalDraftCapture }
const optional = (value: number | undefined) => value === undefined ? 'Not set' : value;
function DeliverableOriginals({ row, position, open = false }: { row: HumanVariantSfxDeliverableOriginal; position: number; open?: boolean }) {
  return <details className="variants-text-detail" open={open}><summary>Deliverable {position} · {row.name} · {row.id}</summary>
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
export function VariantSfxDeliverableRemovalDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant SFX deliverable deletion proposal draft" summary="Delete recorded variant SFX deliverable"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SfxDeliverableRemovalRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState('');
  const remove = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) remove.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantSfxDeliverableRemovalDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context, options = originals?.deliverables ?? [];
  const choice = draft?.capture.deliverable.id ?? (options.some(row => row.id === selectedId) ? selectedId : '');
  const fresh = useDraftCapture(captureVariantSfxDeliverableRemovalDraft, review, project, variant, choice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const missing = unavailable && available.supported && !available.context?.deliverables.some(row => row.id === choice);
  const changed = originalsChanged(draft?.capture, fresh);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.deliverable.id); setDraft({ capture: fresh }); setMessage('');
    remove.current?.focus();
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The compared SFX deliverable originals or comparison changed. Reload the originals before deleting this deliverable.'); return; }
    let request: SfxDeliverableRemovalRequest;
    try { request = variantSfxDeliverableRemovalRequest(draft.capture, project, variant); }
    catch { setMessage('Compare this active variant again and reload its complete SFX deliverable originals before deleting it.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant SFX deliverable deletion was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Delete one existing recorded SFX deliverable from this variant proposal. Review the complete selected original before deleting it. Compare again after deletion; Undo restores the recorded deliverable.</small>
    <label>Compared variant SFX deliverable for deletion<select aria-label="Compared variant SFX deliverable for deletion" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded SFX deliverable.' : available.supported ? 'Compared variant has no recorded SFX deliverables.' : 'Compare to obtain complete recorded SFX deliverable originals.'}</option>
      {options.map((row, index) => <option key={row.id} value={row.id}>{index + 1}. {row.name} · {row.id}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant SFX deliverable deletion draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant SFX deliverable deletion</button>}
      <small>Reload refreshes the complete selected deliverable and all recorded originals. Review the new originals after Reload. Cancel to choose another deliverable.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant SFX deliverable deletion draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded deliverable</dt><dd>{draft.capture.deliverable.id}</dd><dd>Revision {draft.capture.deliverable.revision}</dd></div>
        <div><dt>Original deliverable name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{draft.capture.deliverable.name}</dd></div>
      </dl>
      <div aria-label="Selected recorded SFX deliverable to delete"><DeliverableOriginals row={draft.capture.deliverable} position={draft.capture.context.deliverables.findIndex(row => row.id === draft.capture.deliverable.id) + 1} open /></div>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured SFX deliverable deletion proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.capture.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.capture.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured SFX deliverable originals · {draft.capture.context.deliverables.length} deliverables</summary><div aria-label="Captured variant SFX deliverable deletion content">{draft.capture.context.deliverables.map((row, index) => <DeliverableOriginals key={row.id} row={row} position={index + 1} />)}</div></details>
      {unavailable && <small role="status" aria-label="Captured SFX deliverable deletion availability">{missing ? 'The captured recorded deliverable is absent from this comparison. Cancel to choose another deliverable.' : 'This comparison cannot recapture the complete SFX deliverable originals. Compare again before deleting this deliverable.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={remove} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Delete variant SFX deliverable proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant SFX deliverable deletion draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="SFX deliverable deletion draft feedback" aria-live="polite">{message}</p>}
  </>;
}
