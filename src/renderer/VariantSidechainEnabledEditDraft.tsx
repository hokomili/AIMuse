import { useDraftCapture, useDraftSubmission, reviewChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { canEnableHumanVariantSidechain, isHumanVariantSidechainEnabledEditEligible, type HumanVariantRequest } from '../common/human-variants';
import { captureVariantSidechainEnabledEditDraft, variantSidechainEnabledEditDraftContext, variantSidechainEnabledEditRequest, type VariantSidechainEnabledEditDraftCapture, type VariantReview } from './variant-dialog-model';

type SidechainEnabledEditRequest = Extract<HumanVariantRequest, { action: 'edit-sidechain-enabled' }>;
interface Draft { capture: VariantSidechainEnabledEditDraftCapture; enabled: boolean }
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  return <details className="variants-text-detail" open={open}><summary>{label}</summary>
    <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>
  </details>;
}
export function VariantSidechainEnabledEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant Compressor key enabled edit proposal draft" summary="Edit a variant Compressor key enabled state"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SidechainEnabledEditRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [routeId, setRouteId] = useState('');
  const field = useRef<HTMLInputElement>(null), cancelButton = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) { if (field.current && !field.current.disabled) field.current.focus(); else cancelButton.current?.focus(); } }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantSidechainEnabledEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context;
  const routes = originals ? Object.values(originals.sidechains).filter(row => isHumanVariantSidechainEnabledEditEligible(originals, row)) : [];
  const choice = draft?.capture.route.id ?? (routes.some(row => row.id === routeId) ? routeId : '');
  const fresh = useDraftCapture(captureVariantSidechainEnabledEditDraft, review, project, variant, choice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.capture.context) !== JSON.stringify(fresh.context)
    || JSON.stringify(draft.capture.route) !== JSON.stringify(fresh.route)
    || reviewChanged(draft.capture, fresh)));
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setRouteId(fresh.route.id); setDraft({ capture: fresh, enabled: draft?.enabled ?? fresh.route.enabled }); setMessage('');
  };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setRouteId(''); setMessage(''); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || draft.enabled === draft.capture.route.enabled || (draft.enabled && !canEnableHumanVariantSidechain(draft.capture.context, draft.capture.route))) return;
    if (changed) { setMessage('The recorded Compressor key, routing originals or comparison changed. Reload the complete routing originals before changing this key.'); return; }
    let request: SidechainEnabledEditRequest;
    try { request = variantSidechainEnabledEditRequest(draft.capture, project, variant, draft.enabled); }
    catch { setMessage('Compare this active variant again and reload its complete routing originals before changing this Compressor key.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant Compressor key enabled edit was not confirmed. Compare again before drafting another proposal.');
  };
  const canEnable = Boolean(draft && canEnableHumanVariantSidechain(draft.capture.context, draft.capture.route));
  const source = draft && draft.capture.context.tracks[draft.capture.route.sourceTrackId], device = draft && draft.capture.context.devices[draft.capture.route.destinationDeviceId];
  const owner = device && draft?.capture.context.tracks[device.trackId];
  return <>
    <small>Choose a recorded built-in Compressor key. Review its complete route, source, insert, owner and routing originals. An external key controls compression without being mixed into the target track. Disabling uses the Compressor's own detector when no other key is enabled. The proposal preserves the source, insert and bus; Undo restores its previous enabled state.</small>
    <label>Compared variant Compressor key<select aria-label="Compared variant Compressor key" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !routes.length} onChange={event => { setRouteId(event.target.value); setMessage(''); }}>
      <option value="">{routes.length ? 'Choose a compared Compressor key.' : available.supported ? 'Compared variant has no eligible Compressor keys.' : 'Compare to obtain complete routing originals.'}</option>
      {routes.map(row => <option key={row.id} value={row.id}>{originals?.devices[row.destinationDeviceId].name} · bus {row.busIndex} · {row.id}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant Compressor key enabled edit draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant Compressor key enabled edit</button>}
      <small>Reload recaptures the same key and complete routing originals while retaining the chosen enabled state. Cancel clears the key selection.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant Compressor key enabled edit draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen key</dt><dd>{draft.capture.route.id}</dd><dd>Revision {draft.capture.route.revision}</dd></div>
        <div><dt>Source</dt><dd>{source?.name}</dd><dd>{source?.id}</dd><dd>{source?.kind} · revision {source?.revision}</dd></div>
        <div><dt>Compressor insert</dt><dd>{device?.name}</dd><dd>{device?.id}</dd><dd>Revision {device?.revision}</dd></div>
        <div><dt>Compressor owner</dt><dd>{owner?.name}</dd><dd>{owner?.id}</dd><dd>{owner?.kind} · revision {owner?.revision}</dd></div>
        <div><dt>Recorded key bus</dt><dd>{draft.capture.route.busIndex}</dd></div><div><dt>Recorded key enabled</dt><dd>{draft.capture.route.enabled ? 'On' : 'Off'}</dd></div>
      </dl>
      <label><input ref={field} type="checkbox" aria-label="Variant Compressor key enabled" style={{ width: 'auto', justifySelf: 'start', margin: 0 }} checked={draft.enabled} disabled={busy || (!draft.enabled && !canEnable)} onChange={event => { setDraft({ ...draft, enabled: event.target.checked }); setMessage(''); }} />Enabled</label>
      {!canEnable && <small role="status" aria-label="Captured Compressor key enable limit">This recorded key cannot be enabled. Enabling requires bus 0, an audio-producing non-master source, no other enabled key on this insert and no output, send or detector feedback. An enabled original can still be disabled.</small>}
      <div aria-label="Chosen variant Compressor key originals">
        <RecordedOriginal row={draft.capture.route} label="Chosen recorded Compressor key route" open />
        <RecordedOriginal row={source} label="Chosen recorded Compressor key source" open />
        <RecordedOriginal row={device} label="Chosen recorded Compressor key insert" />
        <RecordedOriginal row={owner} label="Chosen recorded Compressor key owner" />
      </div>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured Compressor key enabled edit proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.capture.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.capture.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.capture.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured routing originals</summary><div aria-label="Captured variant Compressor key enabled edit content">
        <RecordedOriginal row={draft.capture.context.trackOrder} label="Captured top-level track order" />
        {(['tracks', 'devices', 'sends', 'sidechains'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.capture.context[kind]).length} originals</summary>
          {Object.values(draft.capture.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured Compressor key enabled edit availability">This comparison cannot recapture the chosen Compressor key and complete valid routing originals. Compare again, or Cancel to choose another key.</small>}
    </>}
    <div className="variants-meter-actions">
      <button  type="button" className="primary" disabled={busy || !draft || unavailable || draft.enabled === draft.capture.route.enabled || (draft.enabled && !canEnable)} onClick={() => { void save(); }}>Save captured variant Compressor key enabled proposal</button>
      <button ref={cancelButton} type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant Compressor key enabled edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Compressor key enabled edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
