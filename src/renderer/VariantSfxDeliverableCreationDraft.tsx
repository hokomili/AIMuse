import { useDraftSubmission, reviewChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { HumanVariantSfxDeliverableCreationValueSchema, type HumanVariantRequest, type HumanVariantSfxDeliverableOriginal } from '../common/human-variants';
import { captureVariantSfxDeliverableCreationDraft, variantSfxDeliverableCreationRequest, type VariantSfxDeliverableCreationDraftCapture, type VariantReview } from './variant-dialog-model';

type SfxDeliverableCreationRequest = Extract<HumanVariantRequest, { action: 'add-sfx-deliverable' }>;
interface Draft { capture: VariantSfxDeliverableCreationDraftCapture; name: string; startTick: string; endTick: string }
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

export function VariantSfxDeliverableCreationDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant SFX deliverable creation proposal draft" summary="Add variant SFX deliverable"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SfxDeliverableCreationRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>();
  const field = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) { field.current?.focus(); field.current?.select(); } }, [focusCapture]);
  const fresh = useMemo(() => { try { return captureVariantSfxDeliverableCreationDraft(review, project, variant); } catch { return undefined; } }, [review, project, variant]);
  const busy = disabled || saving;
  const startTick = draft && draft.startTick.trim() !== '' ? Number(draft.startTick) : NaN, endTick = draft && draft.endTick.trim() !== '' ? Number(draft.endTick) : NaN;
  const proposed = draft ? HumanVariantSfxDeliverableCreationValueSchema.safeParse({ name: draft.name, startTick, endTick }) : undefined;
  const validFields = proposed?.success === true;
  const unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.capture.context) !== JSON.stringify(fresh.context)
    || JSON.stringify(draft.capture.defaults) !== JSON.stringify(fresh.defaults)
    || reviewChanged(draft.capture, fresh)));
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setDraft(previous => ({ capture: fresh, name: previous ? previous.name : fresh.defaults.name, startTick: previous ? previous.startTick : '', endTick: previous ? previous.endTick : '' })); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || !validFields || unavailable) return;
    if (changed) { setMessage('The compared SFX deliverable originals, defaults or comparison changed. Reload the originals before adding. Your fields are still here.'); return; }
    let request: SfxDeliverableCreationRequest;
    try { request = variantSfxDeliverableCreationRequest(draft.capture, project, variant, { name: draft.name, startTick, endTick }); }
    catch { setMessage('Compare this active variant again and reload complete SFX deliverable originals and defaults before adding. Your fields are still here.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant SFX deliverable addition was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Add one recorded SFX deliverable with an explicit name and range. Review its captured creation defaults before saving. Existing deliverables stay. Compare again after saving; Undo removes the new record.</small>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant SFX deliverable creation draft</button>
        : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant SFX deliverable creation scope</button>}
      <small>Reload refreshes complete originals and creation defaults, keeping your name and range, including invalid text. Review the new defaults after Reload. Compare again after adding.</small>
    </div>
    {!draft && !fresh && <small>Compare to obtain complete recorded SFX deliverable originals and creation defaults.</small>}
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant SFX deliverable creation draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Append position</dt><dd>After {draft.capture.context.deliverables.length} recorded deliverables</dd></div>
        <div><dt>Proposed name</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{proposed?.success ? proposed.data.name : 'Invalid name or range'}</dd></div>
        <div><dt>Proposed Start tick</dt><dd>{proposed?.success ? proposed.data.startTick : 'Invalid name or range'}</dd></div><div><dt>Proposed End tick</dt><dd>{proposed?.success ? proposed.data.endTick : 'Invalid name or range'}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured SFX deliverable creation proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.capture.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.capture.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured SFX deliverable originals · {draft.capture.context.deliverables.length} deliverables</summary><div aria-label="Captured variant SFX deliverable creation content">{draft.capture.context.deliverables.map((row, index) => <DeliverableOriginals key={row.id} row={row} position={index + 1} />)}{!draft.capture.context.deliverables.length && <small>No recorded SFX deliverables.</small>}</div></details>
      <dl className="variants-meter-scope" aria-label="Captured SFX deliverable creation defaults">
        <div><dt>Default name</dt><dd>{draft.capture.defaults.name}</dd></div><div><dt>Variation count</dt><dd>{draft.capture.defaults.variantCount}</dd></div><div><dt>Tags</dt><dd>Empty</dd></div>
        <div><dt>Seamless loop</dt><dd>{draft.capture.defaults.seamlessLoop ? 'On' : 'Off'}</dd></div><div><dt>Loop start sample</dt><dd>Not set</dd></div><div><dt>Loop end sample</dt><dd>Not set</dd></div><div><dt>Tail milliseconds</dt><dd>{draft.capture.defaults.tailMilliseconds}</dd></div>
        <div><dt>Variation seed</dt><dd>{draft.capture.defaults.variation.seed}</dd></div><div><dt>Pitch range semitones</dt><dd>{draft.capture.defaults.variation.pitchRangeSemitones}</dd></div><div><dt>Gain range dB</dt><dd>{draft.capture.defaults.variation.gainRangeDb}</dd></div><div><dt>Timing range milliseconds</dt><dd>{draft.capture.defaults.variation.timingRangeMilliseconds}</dd></div>
        <div><dt>Target LUFS</dt><dd>{draft.capture.defaults.targetLufs}</dd></div><div><dt>Naming template</dt><dd>{draft.capture.defaults.namingTemplate}</dd></div><div><dt>Export format</dt><dd>{draft.capture.defaults.exportFormat}</dd></div>
      </dl>
      <div className="variants-settings-fields" role="group" aria-label="Variant SFX deliverable creation draft fields">
        <label>New SFX deliverable name<input ref={field} type="text" aria-label="New variant SFX deliverable name" value={draft.name} disabled={busy} onChange={event => { const name = event.target.value; setDraft(previous => previous ? { ...previous, name } : previous); setMessage(''); }} /></label>
        <label>New SFX deliverable Start tick<input type="text" inputMode="numeric" aria-label="New variant SFX deliverable Start tick" value={draft.startTick} disabled={busy} onChange={event => { const startTick = event.target.value; setDraft(previous => previous ? { ...previous, startTick } : previous); setMessage(''); }} /></label>
        <label>New SFX deliverable End tick<input type="text" inputMode="numeric" aria-label="New variant SFX deliverable End tick" value={draft.endTick} disabled={busy} onChange={event => { const endTick = event.target.value; setDraft(previous => previous ? { ...previous, endTick } : previous); setMessage(''); }} /></label>
      </div>
      <small>Use a nonblank name of at most 500 characters. Start must be a safe whole tick from 0 to 9007199254740990; End must be a safe whole tick after Start through 9007199254740991. Duplicate names are allowed. The other creation defaults are shown above.</small>
      {!validFields && <small role="status" aria-label="SFX deliverable creation input validity">Enter a valid name and whole Start before End.</small>}
      {unavailable && <p className="variants-lyric-message" role="status" aria-label="SFX deliverable creation availability" aria-live="polite">This comparison cannot recapture complete SFX deliverable originals and creation defaults. The capture and fields remain. Compare again to reload.</p>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || !validFields || unavailable} onClick={() => { void save(); }}>Add variant SFX deliverable proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant SFX deliverable creation draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="SFX deliverable creation draft feedback" aria-live="polite">{message}</p>}
  </>;
}
