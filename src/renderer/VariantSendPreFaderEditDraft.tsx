import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest, HumanVariantSendOriginal } from '../common/human-variants';
import { captureVariantSendPreFaderEditDraft, variantSendPreFaderEditDraftContext, variantSendPreFaderEditRequest, type VariantSendPreFaderEditDraftCapture, type VariantReview } from './variant-dialog-model';

type SendPreFaderEditRequest = Extract<HumanVariantRequest, { action: 'edit-send-pre-fader' }>;
interface Draft { capture: VariantSendPreFaderEditDraftCapture; preFader: boolean }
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
export function VariantSendPreFaderEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant send pre-fader edit proposal draft" summary="Change variant send pre-fader"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SendPreFaderEditRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState('');
  const preFaderField = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) preFaderField.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantSendPreFaderEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context, options = originals?.sends ?? [];
  const choice = draft?.capture.send.id ?? (options.some(row => row.id === selectedId) ? selectedId : '');
  const fresh = useDraftCapture(captureVariantSendPreFaderEditDraft, review, project, variant, choice);
  const unchanged = Boolean(draft && draft.preFader === draft.capture.send.preFader);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const missing = unavailable && available.supported && !available.context?.sends.some(row => row.id === choice);
  const changed = originalsChanged(draft?.capture, fresh);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.send.id); setDraft(previous => ({ capture: fresh, preFader: previous ? previous.preFader : fresh.send.preFader })); setMessage('');
    preFaderField.current?.focus();
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || unchanged) return;
    if (changed) { setMessage('The compared send originals or comparison changed. Reload the originals before changing the pre-fader setting of this send.'); return; }
    let request: SendPreFaderEditRequest;
    try { request = variantSendPreFaderEditRequest(draft.capture, project, variant, draft.preFader); }
    catch { setMessage('Compare this active variant again and reload its complete send originals before changing its pre-fader setting.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant send pre-fader edit was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Change the pre-fader setting of one existing recorded send. Review the original and proposed settings before saving. Compare again after saving; Undo restores the original setting.</small>
    <label>Compared variant send for pre-fader editing<select aria-label="Compared variant send for pre-fader editing" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded send.' : available.supported ? 'Compared variant has no recorded sends.' : 'Compare to obtain complete recorded send originals.'}</option>
      {options.map((row, index) => <option key={row.id} value={row.id}>{index + 1}. {row.id} · {row.sourceTrackId} → {row.destinationTrackId}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant send pre-fader edit draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant send pre-fader edit</button>}
      <small>Reload refreshes the selected send and all recorded originals, keeping the chosen pre-fader setting. Review the new originals after Reload. Cancel to choose another send.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant send pre-fader edit draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded send</dt><dd>{draft.capture.send.id}</dd><dd>Revision {draft.capture.send.revision}</dd></div>
        <div><dt>Source track ID</dt><dd>{draft.capture.send.sourceTrackId}</dd></div><div><dt>Destination track ID</dt><dd>{draft.capture.send.destinationTrackId}</dd></div><div><dt>Original gain dB</dt><dd>{draft.capture.send.gainDb}</dd></div>
        <div><dt>Original pre-fader</dt><dd>{draft.capture.send.preFader ? 'On' : 'Off'}</dd></div><div><dt>Proposed pre-fader</dt><dd>{draft.preFader ? 'On' : 'Off'}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured send pre-fader edit proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.capture.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.capture.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured send originals · {draft.capture.context.sends.length} sends</summary><div aria-label="Captured variant send pre-fader edit content">{draft.capture.context.sends.map((row, index) => <SendOriginals key={row.id} row={row} position={index + 1} />)}</div></details>
      <label>Variant send pre-fader<input ref={preFaderField} aria-label="Variant send pre-fader" type="checkbox" style={{ width: 'auto', justifySelf: 'start', margin: 0 }} checked={draft.preFader} disabled={busy} onChange={event => { const preFader = event.target.checked; setDraft(previous => previous ? { ...previous, preFader } : previous); setMessage(''); }} /></label>
      {unchanged && <small role="status" aria-label="Send pre-fader edit unchanged">Change the recorded pre-fader setting before saving.</small>}
      {unavailable && <small role="status" aria-label="Captured send pre-fader edit availability">{missing ? 'The captured recorded send is absent from this comparison. Cancel to choose another send.' : 'This comparison cannot recapture the complete send originals. Compare again before changing the pre-fader setting of this send.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || unchanged} onClick={() => { void save(); }}>Save variant send pre-fader proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant send pre-fader edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Send pre-fader edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
