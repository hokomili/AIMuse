import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantSendCreationEligible, type HumanVariantRequest } from '../common/human-variants';
import { captureVariantSendCreationDraft, variantSendCreationDraftContext, variantSendCreationRequest, type VariantSendCreationDraftCapture, type VariantReview } from './variant-dialog-model';

type SendCreationRequest = Extract<HumanVariantRequest, { action: 'add-send' }>;
interface Draft { capture: VariantSendCreationDraftCapture }
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  return <details className="variants-text-detail" open={open}><summary>{label}</summary>
    <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>
  </details>;
}
export function VariantSendCreationDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant send creation proposal draft" summary="Add a send to a recorded variant aux"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SendCreationRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [sourceId, setSourceId] = useState(''), [destinationId, setDestinationId] = useState('');
  const add = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) add.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantSendCreationDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context;
  const sources = Object.values(originals?.tracks ?? {}).filter(row => !['folder', 'master'].includes(row.kind));
  const sourceChoice = draft?.capture.source.id ?? (sources.some(row => row.id === sourceId) ? sourceId : '');
  const source = originals?.tracks[sourceChoice];
  const destinations = originals && source ? Object.values(originals.tracks).filter(row => isHumanVariantSendCreationEligible(originals, source, row)) : [];
  const destinationChoice = draft?.capture.destination.id ?? (destinations.some(row => row.id === destinationId) ? destinationId : '');
  const fresh = useDraftCapture(captureVariantSendCreationDraft, review, project, variant, sourceChoice, destinationChoice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = originalsChanged(draft?.capture, fresh);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSourceId(fresh.source.id); setDestinationId(fresh.destination.id); setDraft({ capture: fresh }); setMessage('');
    add.current?.focus();
  };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setSourceId(''); setDestinationId(''); setMessage(''); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The compared routing originals or comparison changed. Reload both endpoint originals before adding this send.'); return; }
    let request: SendCreationRequest;
    try { request = variantSendCreationRequest(draft.capture, project, variant); }
    catch { setMessage('Compare this active variant again and reload its complete routing originals before adding this send.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant send creation was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Choose a source and an unused aux from this compared variant. Review both complete originals and the routing context. The new send starts at -12 dB, post-fader and enabled. Compare again after adding it; Undo removes the new send.</small>
    <label>Compared variant send source<select aria-label="Compared variant send source" value={sourceChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !sources.length} onChange={event => { setSourceId(event.target.value); setDestinationId(''); setMessage(''); }}>
      <option value="">{sources.length ? 'Choose a compared source.' : available.supported ? 'Compared variant has no send sources.' : 'Compare to obtain complete routing originals.'}</option>
      {sources.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <label>Compared variant send aux destination<select aria-label="Compared variant send aux destination" value={destinationChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !destinations.length} onChange={event => { setDestinationId(event.target.value); setMessage(''); }}>
      <option value="">{!source ? 'Choose a compared source first.' : destinations.length ? 'Choose an unused compared aux.' : 'No unused aux has a valid route from this source.'}</option>
      {destinations.map(row => <option key={row.id} value={row.id}>{row.name} · {row.id}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant send creation draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant send creation</button>}
      <small>Reload recaptures the same endpoints and complete routing originals. Cancel clears both selections so another route requires an explicit choice.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant send creation draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen source</dt><dd>{draft.capture.source.name}</dd><dd>{draft.capture.source.id}</dd><dd>{draft.capture.source.kind} · revision {draft.capture.source.revision}</dd></div>
        <div><dt>Chosen aux</dt><dd>{draft.capture.destination.name}</dd><dd>{draft.capture.destination.id}</dd><dd>Revision {draft.capture.destination.revision}</dd></div>
        <div><dt>New send gain dB</dt><dd>-12</dd></div><div><dt>New send enabled</dt><dd>On</dd></div><div><dt>New send pre-fader</dt><dd>Off</dd></div>
      </dl>
      <div aria-label="Chosen variant send endpoint originals">
        <RecordedOriginal row={draft.capture.source} label="Chosen recorded send source" open />
        <RecordedOriginal row={draft.capture.destination} label="Chosen recorded send aux" open />
      </div>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured send creation proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.capture.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.capture.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured routing originals</summary><div aria-label="Captured variant send creation content">
        <RecordedOriginal row={draft.capture.context.trackOrder} label="Captured top-level track order" />
        {(['tracks', 'devices', 'sends', 'sidechains'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.capture.context[kind]).length} originals</summary>
          {Object.values(draft.capture.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured send creation availability">This comparison cannot recapture the chosen endpoints and complete valid routing originals. Compare again, or Cancel to choose another unused aux.</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={add} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Add captured variant send proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant send creation draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Send creation draft feedback" aria-live="polite">{message}</p>}
  </>;
}
