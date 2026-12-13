import { useDraftCapture, useDraftSubmission, reviewChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantTrackOutputEditEligible, type HumanVariantRequest } from '../common/human-variants';
import { captureVariantTrackOutputEditDraft, variantTrackOutputEditDraftContext, variantTrackOutputEditRequest, type VariantTrackOutputEditDraftCapture, type VariantReview } from './variant-dialog-model';

type TrackOutputEditRequest = Extract<HumanVariantRequest, { action: 'edit-track-output' }>;
interface Draft { capture: VariantTrackOutputEditDraftCapture }
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  return <details className="variants-text-detail" open={open}><summary>{label}</summary>
    <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>
  </details>;
}
export function VariantTrackOutputEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant track output edit proposal draft" summary="Change a variant track output"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: TrackOutputEditRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [sourceId, setSourceId] = useState(''), [destinationId, setDestinationId] = useState('');
  const saveButton = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) saveButton.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantTrackOutputEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context;
  const sources = originals ? Object.values(originals.tracks).filter(row => Object.values(originals.tracks).some(destination => isHumanVariantTrackOutputEditEligible(originals, row, destination))) : [];
  const choice = draft?.capture.source.id ?? (sources.some(row => row.id === sourceId) ? sourceId : '');
  const source = originals?.tracks[choice];
  const destinations = originals && source ? Object.values(originals.tracks).filter(row => isHumanVariantTrackOutputEditEligible(originals, source, row)) : [];
  const destinationChoice = draft?.capture.destination.id ?? (destinations.some(row => row.id === destinationId) ? destinationId : '');
  const fresh = useDraftCapture(captureVariantTrackOutputEditDraft, review, project, variant, choice, destinationChoice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.capture.context) !== JSON.stringify(fresh.context)
    || JSON.stringify(draft.capture.source) !== JSON.stringify(fresh.source) || JSON.stringify(draft.capture.destination) !== JSON.stringify(fresh.destination)
    || reviewChanged(draft.capture, fresh)));
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSourceId(fresh.source.id); setDestinationId(fresh.destination.id); setDraft({ capture: fresh }); setMessage('');
  };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setSourceId(''); setDestinationId(''); setMessage(''); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The recorded track, output, routing originals or comparison changed. Reload the complete routing originals before routing this output.'); return; }
    let request: TrackOutputEditRequest;
    try { request = variantTrackOutputEditRequest(draft.capture, project, variant); }
    catch { setMessage('Compare this active variant again and reload its complete routing originals before changing this track output.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant track output edit was not confirmed. Compare again before drafting another proposal.');
  };
  const currentOutputId = draft && (draft.capture.source.routing.outputTrackId ?? draft.capture.context.trackOrder.find(id => draft.capture.context.tracks[id]?.kind === 'master'));
  const currentOutput = draft && currentOutputId ? draft.capture.context.tracks[currentOutputId] : undefined;
  return <>
    <small>Choose a recorded source track and a different valid aux or Master output. Review the complete source, current output, new destination and routing originals. An unstored output uses the captured Master; the proposal preserves all other routing and track values. Compare again after saving; Undo restores the previous output.</small>
    <label>Compared variant track for output routing<select aria-label="Compared variant track for output routing" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !sources.length} onChange={event => { setSourceId(event.target.value); setDestinationId(''); setMessage(''); }}>
      <option value="">{sources.length ? 'Choose a compared source track.' : available.supported ? 'Compared variant has no eligible source tracks.' : 'Compare to obtain complete routing originals.'}</option>
      {sources.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <label>Compared variant output destination<select aria-label="Compared variant output destination" value={destinationChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !destinations.length} onChange={event => { setDestinationId(event.target.value); setMessage(''); }}>
      <option value="">{!source ? 'Choose a compared track first.' : destinations.length ? 'Choose a different valid recorded output.' : 'No different recorded output has a valid route.'}</option>
      {destinations.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant track output edit draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant track output edit</button>}
      <small>Reload recaptures the same source, new destination and complete routing originals. Cancel clears both choices.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant track output edit draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen source</dt><dd>{draft.capture.source.name}</dd><dd>{draft.capture.source.id}</dd><dd>{draft.capture.source.kind} · revision {draft.capture.source.revision}</dd></div>
        <div><dt>Recorded output</dt><dd>{draft.capture.source.routing.outputTrackId ?? 'Unstored — uses captured Master'}</dd></div>
        <div><dt>Current output</dt><dd>{currentOutput?.name}</dd><dd>{currentOutput?.id}</dd><dd>{currentOutput?.kind} · revision {currentOutput?.revision}</dd></div>
        <div><dt>New output</dt><dd>{draft.capture.destination.name}</dd><dd>{draft.capture.destination.id}</dd><dd>{draft.capture.destination.kind} · revision {draft.capture.destination.revision}</dd></div>
      </dl>
      <div aria-label="Chosen variant track output edit originals">
        <RecordedOriginal row={draft.capture.source} label="Chosen recorded output source" open />
        <RecordedOriginal row={currentOutput} label="Chosen recorded current output" />
        <RecordedOriginal row={draft.capture.destination} label="Chosen recorded new output destination" open />
      </div>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured track output edit proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.capture.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.capture.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured routing originals</summary><div aria-label="Captured variant track output edit content">
        <RecordedOriginal row={draft.capture.context.trackOrder} label="Captured top-level track order" />
        {(['tracks', 'devices', 'sends', 'sidechains'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.capture.context[kind]).length} originals</summary>
          {Object.values(draft.capture.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured track output edit availability">This comparison cannot recapture the chosen source, destination and complete valid routing originals. Compare again, or Cancel to choose another route.</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={saveButton} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Save captured variant track output proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant track output edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Track output edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
