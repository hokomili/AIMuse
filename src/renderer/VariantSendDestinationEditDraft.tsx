import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantSendDestinationEditEligible, type HumanVariantRequest } from '../common/human-variants';
import { captureVariantSendDestinationEditDraft, variantSendDestinationEditDraftContext, variantSendDestinationEditRequest, type VariantSendDestinationEditDraftCapture, type VariantReview } from './variant-dialog-model';

type SendDestinationEditRequest = Extract<HumanVariantRequest, { action: 'edit-send-destination' }>;
interface Draft { capture: VariantSendDestinationEditDraftCapture }
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  return <details className="variants-text-detail" open={open}><summary>{label}</summary>
    <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>
  </details>;
}
export function VariantSendDestinationEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant send destination edit proposal draft" summary="Change a recorded send destination"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SendDestinationEditRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [sendId, setSendId] = useState(''), [destinationId, setDestinationId] = useState('');
  const add = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) add.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantSendDestinationEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context;
  const sends = Object.values(originals?.sends ?? {});
  const sendChoice = draft?.capture.send.id ?? (sends.some(row => row.id === sendId) ? sendId : '');
  const send = originals?.sends[sendChoice];
  const destinations = originals && send ? Object.values(originals.tracks).filter(row => isHumanVariantSendDestinationEditEligible(originals, send, row)) : [];
  const destinationChoice = draft?.capture.destination.id ?? (destinations.some(row => row.id === destinationId) ? destinationId : '');
  const fresh = useDraftCapture(captureVariantSendDestinationEditDraft, review, project, variant, sendChoice, destinationChoice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = originalsChanged(draft?.capture, fresh);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSendId(fresh.send.id); setDestinationId(fresh.destination.id); setDraft({ capture: fresh }); setMessage('');
    add.current?.focus();
  };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setSendId(''); setDestinationId(''); setMessage(''); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The compared routing originals or comparison changed. Reload the send and new aux originals before changing this destination.'); return; }
    let request: SendDestinationEditRequest;
    try { request = variantSendDestinationEditRequest(draft.capture, project, variant); }
    catch { setMessage('Compare this active variant again and reload its complete routing originals before changing this destination.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant send destination edit was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Choose an existing send and a different valid aux from this compared variant. Review the complete send and new aux originals. Its source, gain and both flags stay. Compare again after changing it; Undo restores the original route.</small>
    <label>Compared variant send for destination editing<select aria-label="Compared variant send for destination editing" value={sendChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !sends.length} onChange={event => { setSendId(event.target.value); setDestinationId(''); setMessage(''); }}>
      <option value="">{sends.length ? 'Choose a compared recorded send.' : available.supported ? 'Compared variant has no recorded sends.' : 'Compare to obtain complete routing originals.'}</option>
      {sends.map(row => <option key={row.id} value={row.id}>{row.id} · {row.sourceTrackId} → {row.destinationTrackId}</option>)}
    </select></label>
    <label>Compared variant send new aux destination<select aria-label="Compared variant send new aux destination" value={destinationChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !destinations.length} onChange={event => { setDestinationId(event.target.value); setMessage(''); }}>
      <option value="">{!send ? 'Choose a compared send first.' : destinations.length ? 'Choose a different valid compared aux.' : 'No different aux has a valid route from this send source.'}</option>
      {destinations.map(row => <option key={row.id} value={row.id}>{row.name} · {row.id}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant send destination edit draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant send destination edit</button>}
      <small>Reload recaptures the same send and new aux and complete routing originals. Cancel clears both selections so another route requires an explicit choice.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant send destination edit draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded send</dt><dd>{draft.capture.send.id}</dd><dd>Revision {draft.capture.send.revision}</dd></div>
        <div><dt>Source track</dt><dd>{draft.capture.context.tracks[draft.capture.send.sourceTrackId]?.name}</dd><dd>{draft.capture.send.sourceTrackId}</dd></div>
        <div><dt>Original destination</dt><dd>{draft.capture.context.tracks[draft.capture.send.destinationTrackId]?.name}</dd><dd>{draft.capture.send.destinationTrackId}</dd></div>
        <div><dt>Chosen new aux</dt><dd>{draft.capture.destination.name}</dd><dd>{draft.capture.destination.id}</dd><dd>Revision {draft.capture.destination.revision}</dd></div>
        <div><dt>Retained gain dB</dt><dd>{draft.capture.send.gainDb}</dd></div><div><dt>Retained enabled</dt><dd>{draft.capture.send.enabled ? 'On' : 'Off'}</dd></div><div><dt>Retained pre-fader</dt><dd>{draft.capture.send.preFader ? 'On' : 'Off'}</dd></div>
      </dl>
      <div aria-label="Chosen variant send destination originals">
        <RecordedOriginal row={draft.capture.send} label="Chosen recorded send to reroute" open />
        <RecordedOriginal row={draft.capture.destination} label="Chosen recorded send new aux" open />
      </div>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured send destination edit proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.capture.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.capture.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured routing originals</summary><div aria-label="Captured variant send destination edit content">
        <RecordedOriginal row={draft.capture.context.trackOrder} label="Captured top-level track order" />
        {(['tracks', 'devices', 'sends', 'sidechains'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.capture.context[kind]).length} originals</summary>
          {Object.values(draft.capture.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured send destination edit availability">This comparison cannot recapture the chosen send and new aux and complete valid routing originals. Compare again, or Cancel to choose another valid aux.</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={add} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Save captured variant send destination proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant send destination edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Send destination edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
