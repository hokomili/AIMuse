import { useDraftCapture, useDraftSubmission, reviewChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantDeviceChainMoveEligible, isHumanVariantDeviceChainMoveIndexValid, type HumanVariantRequest } from '../common/human-variants';
import { EntityOriginal, DeviceOriginals } from './VariantRecordedDeviceOriginals';
import { captureVariantDeviceChainMoveDraft, variantDeviceChainMoveDraftContext, variantDeviceChainMoveRequest, type VariantDeviceChainMoveDraftCapture, type VariantReview } from './variant-dialog-model';

type DeviceChainMoveRequest = Extract<HumanVariantRequest, { action: 'move-device-chain' }>;
interface Draft { capture: VariantDeviceChainMoveDraftCapture; index: number }
const optional = (value: string | undefined) => value === undefined ? 'Not set' : value === '' ? 'Empty' : value;
export function VariantDeviceChainMoveDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant device chain move proposal draft" summary="Reorder variant device chain"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: DeviceChainMoveRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState('');
  const positionField = useRef<HTMLSelectElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) positionField.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantDeviceChainMoveDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context;
  const options = originals?.tracks.flatMap(track => track.deviceIds.flatMap(id => { const device = originals.devices.find(row => row.id === id); return device ? [device] : []; })) ?? [];
  const choice = draft?.capture.device.id ?? (options.some(device => device.id === selectedId) ? selectedId : ''), chosenDevice = options.find(device => device.id === choice);
  const fresh = useDraftCapture(captureVariantDeviceChainMoveDraft, review, project, variant, choice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh), unchanged = Boolean(draft && draft.capture.index === draft.index);
  const valid = Boolean(draft && isHumanVariantDeviceChainMoveIndexValid(draft.capture.context, draft.capture.device, draft.index));
  const missingDevice = unavailable && available.supported && !available.context?.devices.some(device => device.id === choice);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.capture.context) !== JSON.stringify(fresh.context)
    || reviewChanged(draft.capture, fresh) || draft.capture.index !== fresh.index));
  const owner = draft?.capture.context.tracks.find(track => track.id === draft?.capture.device.trackId), master = draft?.capture.context.tracks.find(track => track.id === draft?.capture.context.masterId);
  const proposedChain = draft && owner && valid ? (() => { const ids = owner.deviceIds.filter(id => id !== draft.capture.device.id); ids.splice(draft.index, 0, draft.capture.device.id); return ids; })() : undefined;
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.device.id); setDraft(previous => ({ capture: fresh, index: previous ? previous.index : fresh.index })); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || unchanged || !valid) return;
    if (changed) { setMessage('The compared saved device content, owner chain or comparison changed. Reload the originals before reordering this device.'); return; }
    let request: DeviceChainMoveRequest;
    try { request = variantDeviceChainMoveRequest(draft.capture, project, variant, draft.index); }
    catch { setMessage('Compare this active variant again and reload the original device and chain before reordering.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant device chain move was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Reorder one saved device within its current owner chain. Choose its final position and review the proposed order. Its parameters, saved settings and references stay. Compare again after saving; Undo restores the original chain.</small>
    <label>Compared variant device for chain ordering<select aria-label="Compared variant device for chain ordering" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded device.' : available.supported ? 'Compared variant has no recorded devices.' : 'Compare to obtain complete recorded device and owner originals.'}</option>
      {options.map((device, index) => <option key={device.id} value={device.id}>{index + 1}. {originals?.tracks.find(track => track.id === device.trackId)?.name} · {device.name} · {device.id}</option>)}
    </select></label>
    {chosenDevice && originals && !draft && !isHumanVariantDeviceChainMoveEligible(originals, chosenDevice) && <small role="status" aria-label="Device chain move target availability">Choose a recorded device on an audio, instrument, aux or master owner with another device in its chain.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant device chain move draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant device chain move</button>}
      <small>Reload refreshes the same device and owner chain, keeping the chosen final position. Cancel to choose another device. Change the original position before saving and compare again afterward.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant device chain move draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded device</dt><dd>{draft.capture.device.name}</dd><EntityOriginal row={draft.capture.device} /></div><div><dt>Format</dt><dd>{draft.capture.device.format}</dd></div><div><dt>Built-in kind</dt><dd>{optional(draft.capture.device.builtinKind)}</dd></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><dd>{draft.capture.device.trackId}</dd></div><div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner creator</dt><dd>{owner?.createdBy}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Original chain position</dt><dd>{draft.capture.index + 1}</dd></div><div><dt>Owner chain members</dt><dd>{owner?.deviceIds.length}</dd></div>
        <div><dt>Original bypass</dt><dd>{draft.capture.device.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Original degraded</dt><dd>{draft.capture.device.degraded ? 'Yes' : 'No'}</dd></div><div><dt>Latency samples</dt><dd>{draft.capture.device.latencySamples}</dd></div><div><dt>Recorded parameters</dt><dd>{Object.keys(draft.capture.device.parameters).length}</dd></div>
        <div><dt>Plugin ID</dt><dd>{optional(draft.capture.device.pluginId)}</dd></div><div><dt>Plugin version</dt><dd>{optional(draft.capture.device.pluginVersion)}</dd></div><div><dt>Plugin fingerprint</dt><dd>{optional(draft.capture.device.pluginHash)}</dd></div><div><dt>Vendor</dt><dd>{optional(draft.capture.device.vendor)}</dd></div><div><dt>Saved state asset</dt><dd>{optional(draft.capture.device.stateAssetId)}</dd></div><div><dt>Preset</dt><dd>{optional(draft.capture.device.presetName)}</dd></div>
        <div><dt>Project master</dt><dd>{master?.name}</dd><dd>{master?.id}</dd></div><div><dt>Master creation</dt><dd>{master?.createdAt}</dd></div><div><dt>Master revision</dt><dd>{master?.revision}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured device chain move proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured saved device originals · {draft.capture.context.devices.length} devices</summary><div aria-label="Captured variant device chain move content">{draft.capture.context.devices.map((device, index) => <DeviceOriginals key={device.id} device={device} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.tracks.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured variant device chain move owners">{draft.capture.context.tracks.map((track, index) => <div key={track.id}><dt>Track {index + 1}</dt><dd>{track.name}</dd><EntityOriginal row={track} /><dd>{track.kind}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Children: {track.childTrackIds.join(', ') || 'Empty'}</dd><dd>Device chain order: {track.deviceIds.join(', ') || 'Empty'}</dd><dd>Automation lane order: {track.automationLaneIds.join(', ') || 'Empty'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.trackOrder.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured device chain move track order">{draft.capture.context.trackOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd><dd>{draft.capture.context.tracks.find(track => track.id === id)?.name}</dd></div>)}</dl></details>
      <label>Variant device chain move final position<select ref={positionField} aria-label="Variant device chain move final position" value={String(draft.index)} disabled={busy} onChange={event => { const index = Number(event.target.value); setDraft(previous => previous ? { ...previous, index } : previous); setMessage(''); }}>
        {!valid && <option value={String(draft.index)}>Entered position {draft.index + 1} is outside this captured chain</option>}
        {owner?.deviceIds.map((_, index) => <option key={index} value={String(index)}>{index + 1}{index === draft.capture.index ? ' · Current position' : ''}</option>)}
      </select></label>
      {!valid && <small role="status" aria-label="Device chain move position validity">Choose a final position within this captured owner chain.</small>}
      {proposedChain && <details className="variants-text-detail" open><summary>Proposed owner chain · {proposedChain.length} devices</summary><dl className="variants-meter-scope" aria-label="Proposed variant device chain order">{proposedChain.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{draft.capture.context.devices.find(device => device.id === id)?.name}</dd><dd>{id}</dd>{id === draft.capture.device.id && <dd>Selected device</dd>}</div>)}</dl></details>}
      {unavailable && <small role="status" aria-label="Captured device chain move availability">{missingDevice ? 'The captured recorded device is absent from this comparison. Cancel to choose another device.' : 'This comparison cannot recapture the complete saved device and movable owner chain. Compare again before reordering.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || unchanged || !valid} onClick={() => { void save(); }}>Save variant device chain move proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant device chain move draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Device chain move draft feedback" aria-live="polite">{message}</p>}
  </>;
}
