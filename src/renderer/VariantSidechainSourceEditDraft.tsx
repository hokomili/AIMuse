import { useDraftCapture, useDraftSubmission, reviewChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantSidechainSourceEditEligible, isHumanVariantSidechainEnabledEditEligible, type HumanVariantRequest } from '../common/human-variants';
import { captureVariantSidechainSourceEditDraft, variantSidechainSourceEditDraftContext, variantSidechainSourceEditRequest, type VariantSidechainSourceEditDraftCapture, type VariantReview } from './variant-dialog-model';

type SidechainSourceEditRequest = Extract<HumanVariantRequest, { action: 'edit-sidechain-source' }>;
interface Draft { capture: VariantSidechainSourceEditDraftCapture }
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  return <details className="variants-text-detail" open={open}><summary>{label}</summary>
    <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>
  </details>;
}
export function VariantSidechainSourceEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant Compressor key source edit proposal draft" summary="Change a variant Compressor key source"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SidechainSourceEditRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [routeId, setRouteId] = useState(''), [sourceId, setSourceId] = useState('');
  const saveButton = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) saveButton.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantSidechainSourceEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context;
  const routes = originals ? Object.values(originals.sidechains).filter(row => row.busIndex === 0 && isHumanVariantSidechainEnabledEditEligible(originals, row)) : [];
  const choice = draft?.capture.route.id ?? (routes.some(row => row.id === routeId) ? routeId : '');
  const route = originals?.sidechains[choice];
  const sources = originals && route ? Object.values(originals.tracks).filter(row => isHumanVariantSidechainSourceEditEligible(originals, route, row)) : [];
  const sourceChoice = draft?.capture.source.id ?? (sources.some(row => row.id === sourceId) ? sourceId : '');
  const fresh = useDraftCapture(captureVariantSidechainSourceEditDraft, review, project, variant, choice, sourceChoice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.capture.context) !== JSON.stringify(fresh.context)
    || JSON.stringify(draft.capture.route) !== JSON.stringify(fresh.route) || JSON.stringify(draft.capture.source) !== JSON.stringify(fresh.source)
    || reviewChanged(draft.capture, fresh)));
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setRouteId(fresh.route.id); setSourceId(fresh.source.id); setDraft({ capture: fresh }); setMessage('');
  };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setRouteId(''); setSourceId(''); setMessage(''); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The recorded Compressor key, routing originals or comparison changed. Reload the complete routing originals before changing this source.'); return; }
    let request: SidechainSourceEditRequest;
    try { request = variantSidechainSourceEditRequest(draft.capture, project, variant); }
    catch { setMessage('Compare this active variant again and reload its complete routing originals before changing this Compressor key source.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant Compressor key source edit was not confirmed. Compare again before drafting another proposal.');
  };
  const source = draft && draft.capture.context.tracks[draft.capture.route.sourceTrackId], device = draft && draft.capture.context.devices[draft.capture.route.destinationDeviceId];
  const owner = device && draft?.capture.context.tracks[device.trackId];
  return <>
    <small>Choose a recorded bus 0 Compressor key and a different source. Review the complete original key, both source records, insert, owner and routing originals. The proposal changes only the source; the insert, bus, enabled state and other keys stay recorded. Compare again after saving; Undo restores the previous source.</small>
    <label>Compared variant Compressor key for source editing<select aria-label="Compared variant Compressor key for source editing" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !routes.length} onChange={event => { setRouteId(event.target.value); setSourceId(''); setMessage(''); }}>
      <option value="">{routes.length ? 'Choose a compared Compressor key.' : available.supported ? 'Compared variant has no eligible Compressor keys.' : 'Compare to obtain complete routing originals.'}</option>
      {routes.map(row => <option key={row.id} value={row.id}>{originals?.devices[row.destinationDeviceId].name} · bus {row.busIndex} · {row.id}</option>)}
    </select></label>
    <label>Compared variant Compressor key new source<select aria-label="Compared variant Compressor key new source" value={sourceChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !sources.length} onChange={event => { setSourceId(event.target.value); setMessage(''); }}>
      <option value="">{!route ? 'Choose a compared key first.' : sources.length ? 'Choose a different valid recorded source.' : 'No different recorded source has a valid route.'}</option>
      {sources.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant Compressor key source edit draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant Compressor key source edit</button>}
      <small>Reload recaptures the same original key, new source and complete routing originals. Cancel clears both choices.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant Compressor key source edit draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen key</dt><dd>{draft.capture.route.id}</dd><dd>Revision {draft.capture.route.revision}</dd></div>
        <div><dt>Source</dt><dd>{source?.name}</dd><dd>{source?.id}</dd><dd>{source?.kind} · revision {source?.revision}</dd></div>
        <div><dt>New source</dt><dd>{draft.capture.source.name}</dd><dd>{draft.capture.source.id}</dd><dd>{draft.capture.source.kind} · revision {draft.capture.source.revision}</dd></div>
        <div><dt>Compressor insert</dt><dd>{device?.name}</dd><dd>{device?.id}</dd><dd>Revision {device?.revision}</dd></div>
        <div><dt>Compressor owner</dt><dd>{owner?.name}</dd><dd>{owner?.id}</dd><dd>{owner?.kind} · revision {owner?.revision}</dd></div>
        <div><dt>Recorded key bus</dt><dd>{draft.capture.route.busIndex}</dd></div><div><dt>Recorded key enabled</dt><dd>{draft.capture.route.enabled ? 'On' : 'Off'}</dd></div>
      </dl>
      <div aria-label="Chosen variant Compressor key source edit originals">
        <RecordedOriginal row={draft.capture.route} label="Chosen recorded Compressor key route" open />
        <RecordedOriginal row={source} label="Chosen recorded Compressor key source" open />
        <RecordedOriginal row={draft.capture.source} label="Chosen recorded Compressor key new source" open />
        <RecordedOriginal row={device} label="Chosen recorded Compressor key insert" />
        <RecordedOriginal row={owner} label="Chosen recorded Compressor key owner" />
      </div>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured Compressor key source edit proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.capture.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.capture.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured routing originals</summary><div aria-label="Captured variant Compressor key source edit content">
        <RecordedOriginal row={draft.capture.context.trackOrder} label="Captured top-level track order" />
        {(['tracks', 'devices', 'sends', 'sidechains'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.capture.context[kind]).length} originals</summary>
          {Object.values(draft.capture.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured Compressor key source edit availability">This comparison cannot recapture the chosen Compressor key and complete valid routing originals. Compare again, or Cancel to choose another key.</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={saveButton} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Save captured variant Compressor key source proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant Compressor key source edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Compressor key source edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
