import { useDraftCapture, useDraftSubmission, reviewChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantSidechainCreationEligible, type HumanVariantRequest } from '../common/human-variants';
import { captureVariantSidechainCreationDraft, variantSidechainCreationDraftContext, variantSidechainCreationRequest, type VariantSidechainCreationDraftCapture, type VariantReview } from './variant-dialog-model';

type SidechainCreationRequest = Extract<HumanVariantRequest, { action: 'add-sidechain' }>;
interface Draft { capture: VariantSidechainCreationDraftCapture }
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  return <details className="variants-text-detail" open={open}><summary>{label}</summary>
    <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>
  </details>;
}
export function VariantSidechainCreationDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant Compressor key creation proposal draft" summary="Add a variant Compressor key"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SidechainCreationRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [deviceId, setDeviceId] = useState(''), [sourceId, setSourceId] = useState('');
  const addButton = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) addButton.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantSidechainCreationDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context;
  const devices = originals ? Object.values(originals.devices).filter(row => Object.values(originals.tracks).some(source => isHumanVariantSidechainCreationEligible(originals, row, source))) : [];
  const choice = draft?.capture.device.id ?? (devices.some(row => row.id === deviceId) ? deviceId : '');
  const device = originals?.devices[choice];
  const sources = originals && device ? Object.values(originals.tracks).filter(row => isHumanVariantSidechainCreationEligible(originals, device, row)) : [];
  const sourceChoice = draft?.capture.source.id ?? (sources.some(row => row.id === sourceId) ? sourceId : '');
  const fresh = useDraftCapture(captureVariantSidechainCreationDraft, review, project, variant, choice, sourceChoice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.capture.context) !== JSON.stringify(fresh.context)
    || JSON.stringify(draft.capture.device) !== JSON.stringify(fresh.device) || JSON.stringify(draft.capture.source) !== JSON.stringify(fresh.source)
    || reviewChanged(draft.capture, fresh)));
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setDeviceId(fresh.device.id); setSourceId(fresh.source.id); setDraft({ capture: fresh }); setMessage('');
  };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setDeviceId(''); setSourceId(''); setMessage(''); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The recorded Compressor, source, routing originals or comparison changed. Reload the complete routing originals before adding this key.'); return; }
    let request: SidechainCreationRequest;
    try { request = variantSidechainCreationRequest(draft.capture, project, variant); }
    catch { setMessage('Compare this active variant again and reload its complete routing originals before adding this Compressor key.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant Compressor key creation was not confirmed. Compare again before drafting another proposal.');
  };
  const owner = draft && draft.capture.context.tracks[draft.capture.device.trackId];
  return <>
    <small>Choose a recorded Compressor with no bus 0 key and no enabled key, then a valid recorded source. Review the complete source, insert, owner and routing originals. The new key uses bus 0 and starts enabled. Compare again after saving; Undo restores the previous keys.</small>
    <label>Compared variant Compressor for key creation<select aria-label="Compared variant Compressor for key creation" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !devices.length} onChange={event => { setDeviceId(event.target.value); setSourceId(''); setMessage(''); }}>
      <option value="">{devices.length ? 'Choose a compared Compressor.' : available.supported ? 'Compared variant has no eligible Compressors.' : 'Compare to obtain complete routing originals.'}</option>
      {devices.map(row => <option key={row.id} value={row.id}>{row.name} · {originals?.tracks[row.trackId].name} · {row.id}</option>)}
    </select></label>
    <label>Compared variant Compressor key source<select aria-label="Compared variant Compressor key source" value={sourceChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !sources.length} onChange={event => { setSourceId(event.target.value); setMessage(''); }}>
      <option value="">{!device ? 'Choose a compared Compressor first.' : sources.length ? 'Choose a valid recorded source.' : 'No recorded source has a valid route.'}</option>
      {sources.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant Compressor key creation draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant Compressor key creation</button>}
      <small>Reload recaptures the same original Compressor, source and complete routing originals. Cancel clears both choices.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant Compressor key creation draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen Compressor</dt><dd>{draft.capture.device.name}</dd><dd>{draft.capture.device.id}</dd><dd>Revision {draft.capture.device.revision}</dd></div>
        <div><dt>Source</dt><dd>{draft.capture.source.name}</dd><dd>{draft.capture.source.id}</dd><dd>{draft.capture.source.kind} · revision {draft.capture.source.revision}</dd></div>
        <div><dt>Compressor owner</dt><dd>{owner?.name}</dd><dd>{owner?.id}</dd><dd>{owner?.kind} · revision {owner?.revision}</dd></div>
        <div><dt>New key bus</dt><dd>0</dd></div><div><dt>New key enabled</dt><dd>On</dd></div>
      </dl>
      <div aria-label="Chosen variant Compressor key creation originals">
        <RecordedOriginal row={draft.capture.source} label="Chosen recorded Compressor key source" open />
        <RecordedOriginal row={draft.capture.device} label="Chosen recorded Compressor key insert" open />
        <RecordedOriginal row={owner} label="Chosen recorded Compressor key owner" />
      </div>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured Compressor key creation proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.capture.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.capture.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured routing originals</summary><div aria-label="Captured variant Compressor key creation content">
        <RecordedOriginal row={draft.capture.context.trackOrder} label="Captured top-level track order" />
        {(['tracks', 'devices', 'sends', 'sidechains'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.capture.context[kind]).length} originals</summary>
          {Object.values(draft.capture.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured Compressor key creation availability">This comparison cannot recapture the chosen Compressor, source and complete valid routing originals. Compare again, or Cancel to choose another insert or source.</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={addButton} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Add captured variant Compressor key proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant Compressor key creation draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Compressor key creation draft feedback" aria-live="polite">{message}</p>}
  </>;
}
