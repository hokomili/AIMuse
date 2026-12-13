import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { HumanVariantSendGainSchema, type HumanVariantRequest, type HumanVariantSendOriginal } from '../common/human-variants';
import { captureVariantSendGainEditDraft, variantSendGainEditDraftContext, variantSendGainEditRequest, type VariantSendGainEditDraftCapture, type VariantReview } from './variant-dialog-model';

type SendGainEditRequest = Extract<HumanVariantRequest, { action: 'edit-send-gain' }>;
interface Draft { capture: VariantSendGainEditDraftCapture; gainDb: string }
function SendOriginals({ row, position }: { row: HumanVariantSendOriginal; position: number }) {
  return <details className="variants-text-detail"><summary>Send {position} · {row.id}</summary>
    <dl className="variants-meter-scope" aria-label={'Captured send originals ' + position}>
      <div><dt>ID</dt><dd>{row.id}</dd></div><div><dt>Revision</dt><dd>{row.revision}</dd></div>
      <div><dt>Created</dt><dd>{row.createdAt}</dd></div><div><dt>Creator</dt><dd>{row.createdBy}</dd></div><div><dt>Updated</dt><dd>{row.updatedAt}</dd></div><div><dt>Editor</dt><dd>{row.updatedBy}</dd></div>
      <div><dt>Source track ID</dt><dd>{row.sourceTrackId}</dd></div><div><dt>Destination track ID</dt><dd>{row.destinationTrackId}</dd></div>
      <div><dt>Gain dB</dt><dd>{row.gainDb}</dd></div><div><dt>Enabled</dt><dd>{row.enabled ? 'On' : 'Off'}</dd></div><div><dt>Pre-fader</dt><dd>{row.preFader ? 'On' : 'Off'}</dd></div>
    </dl>
  </details>;
}
export function VariantSendGainEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant send gain edit proposal draft" summary="Change variant send gain"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SendGainEditRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState('');
  const gainField = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) gainField.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantSendGainEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context, options = originals?.sends ?? [];
  const choice = draft?.capture.send.id ?? (options.some(row => row.id === selectedId) ? selectedId : '');
  const fresh = useDraftCapture(captureVariantSendGainEditDraft, review, project, variant, choice);
  const numeric = draft && draft.gainDb.trim() !== '' ? Number(draft.gainDb) : NaN;
  const proposed = draft ? HumanVariantSendGainSchema.safeParse(numeric) : undefined;
  const validValue = proposed?.success === true, unchanged = Boolean(draft && proposed?.success && proposed.data === draft.capture.send.gainDb);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const missing = unavailable && available.supported && !available.context?.sends.some(row => row.id === choice);
  const changed = originalsChanged(draft?.capture, fresh);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.send.id); setDraft(previous => ({ capture: fresh, gainDb: previous ? previous.gainDb : String(fresh.send.gainDb) })); setMessage('');
    gainField.current?.focus();
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || unchanged || !validValue) return;
    if (changed) { setMessage('The compared send originals or comparison changed. Reload the originals before changing the gain of this send.'); return; }
    let request: SendGainEditRequest;
    try { request = variantSendGainEditRequest(draft.capture, project, variant, numeric); }
    catch { setMessage('Compare this active variant again and reload its complete send originals before changing its gain.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant send gain edit was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Change the gain of one existing recorded send. Enter a number from -120 to 24 dB. Review the proposed gain before saving. Compare again after saving; Undo restores the original gain.</small>
    <label>Compared variant send for gain editing<select aria-label="Compared variant send for gain editing" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded send.' : available.supported ? 'Compared variant has no recorded sends.' : 'Compare to obtain complete recorded send originals.'}</option>
      {options.map((row, index) => <option key={row.id} value={row.id}>{index + 1}. {row.id} · {row.sourceTrackId} → {row.destinationTrackId}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant send gain edit draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant send gain edit</button>}
      <small>Reload refreshes the selected send and all recorded originals, keeping the entered gain, including invalid text. Review the new originals after Reload. Cancel to choose another send.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant send gain edit draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded send</dt><dd>{draft.capture.send.id}</dd><dd>Revision {draft.capture.send.revision}</dd></div>
        <div><dt>Source track ID</dt><dd>{draft.capture.send.sourceTrackId}</dd></div><div><dt>Destination track ID</dt><dd>{draft.capture.send.destinationTrackId}</dd></div><div><dt>Original gain dB</dt><dd>{draft.capture.send.gainDb}</dd></div>
        <div><dt>Proposed gain dB</dt><dd>{proposed?.success ? proposed.data : 'Invalid gain'}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured send gain edit proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.capture.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.capture.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured send originals · {draft.capture.context.sends.length} sends</summary><div aria-label="Captured variant send gain edit content">{draft.capture.context.sends.map((row, index) => <SendOriginals key={row.id} row={row} position={index + 1} />)}</div></details>
      <label>Variant send gain<input ref={gainField} aria-label="Variant send gain (dB)" type="text" inputMode="decimal" value={draft.gainDb} disabled={busy} onChange={event => { const gainDb = event.target.value; setDraft(previous => previous ? { ...previous, gainDb } : previous); setMessage(''); }} /></label>
      {unchanged && <small role="status" aria-label="Send gain edit unchanged">Change the recorded gain before saving.</small>}
      {!validValue && <small role="status" aria-label="Send gain edit input validity">Enter a number from -120 to 24 dB.</small>}
      {unavailable && <small role="status" aria-label="Captured send gain edit availability">{missing ? 'The captured recorded send is absent from this comparison. Cancel to choose another send.' : 'This comparison cannot recapture the complete send originals. Compare again before changing the gain of this send.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || unchanged || !validValue} onClick={() => { void save(); }}>Save variant send gain proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant send gain edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Send gain edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
