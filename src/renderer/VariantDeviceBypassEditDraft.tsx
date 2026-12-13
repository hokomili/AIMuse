import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantDeviceBypassEditEligible, type HumanVariantRequest } from '../common/human-variants';
import { EntityOriginal, DeviceOriginals } from './VariantRecordedDeviceOriginals';
import { captureVariantDeviceBypassEditDraft, variantDeviceBypassEditDraftContext, variantDeviceBypassEditRequest, type VariantDeviceBypassEditDraftCapture, type VariantReview } from './variant-dialog-model';

type DeviceBypassEditRequest = Extract<HumanVariantRequest, { action: 'edit-device-bypass' }>;
interface Draft { capture: VariantDeviceBypassEditDraftCapture; bypassed: boolean }
const optional = (value: string | undefined) => value === undefined ? 'Not set' : value === '' ? 'Empty' : value;
export function VariantDeviceBypassEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant device bypass edit proposal draft" summary="Edit variant device bypass"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: DeviceBypassEditRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState('');
  const bypassField = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) bypassField.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantDeviceBypassEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context;
  const options = originals?.tracks.flatMap(track => track.deviceIds.flatMap(id => { const device = originals.devices.find(row => row.id === id); return device ? [device] : []; })) ?? [];
  const choice = draft?.capture.device.id ?? (options.some(device => device.id === selectedId) ? selectedId : ''), chosenDevice = options.find(device => device.id === choice);
  const fresh = useDraftCapture(captureVariantDeviceBypassEditDraft, review, project, variant, choice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh), unchanged = Boolean(draft && draft.capture.device.bypassed === draft.bypassed);
  const missingDevice = unavailable && available.supported && !available.context?.devices.some(device => device.id === choice);
  const changed = originalsChanged(draft?.capture, fresh);
  const owner = draft?.capture.context.tracks.find(track => track.id === draft?.capture.device.trackId), master = draft?.capture.context.tracks.find(track => track.id === draft?.capture.context.masterId);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.device.id); setDraft(previous => ({ capture: fresh, bypassed: previous ? previous.bypassed : fresh.device.bypassed })); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || unchanged) return;
    if (changed) { setMessage('The compared recorded device content, ownership or comparison changed. Reload the originals before editing this device bypass.'); return; }
    let request: DeviceBypassEditRequest;
    try { request = variantDeviceBypassEditRequest(draft.capture, project, variant, draft.bypassed); }
    catch { setMessage('Compare this active variant again and reload the original device before editing its bypass.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant device bypass edit was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Change bypass on one existing recorded variant device. Its parameters, saved plugin and instrument settings, state/source references and owner chain stay. Compare again after editing; Undo restores the original device state.</small>
    <label>Compared variant device for bypass editing<select aria-label="Compared variant device for bypass editing" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded device.' : available.supported ? 'Compared variant has no recorded devices.' : 'Compare to obtain complete recorded device and owner originals.'}</option>
      {options.map((device, index) => <option key={device.id} value={device.id}>{index + 1}. {originals?.tracks.find(track => track.id === device.trackId)?.name} · {device.name} · {device.id}</option>)}
    </select></label>
    {chosenDevice && originals && !draft && !isHumanVariantDeviceBypassEditEligible(originals, chosenDevice) && <small role="status" aria-label="Device bypass edit target availability">This recorded device needs its captured audio, instrument, aux or master owner before editing.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant device bypass edit draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant device bypass edit</button>}
      <small>Reload refreshes the same device and owners, keeping the entered Bypassed choice. Cancel to choose another device. Change the original choice before saving and compare again after editing.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant device bypass edit draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded device</dt><dd>{draft.capture.device.name}</dd><EntityOriginal row={draft.capture.device} /></div><div><dt>Format</dt><dd>{draft.capture.device.format}</dd></div><div><dt>Built-in kind</dt><dd>{optional(draft.capture.device.builtinKind)}</dd></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><dd>{draft.capture.device.trackId}</dd></div><div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner creator</dt><dd>{owner?.createdBy}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Original bypass</dt><dd>{draft.capture.device.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Original degraded</dt><dd>{draft.capture.device.degraded ? 'Yes' : 'No'}</dd></div><div><dt>Latency samples</dt><dd>{draft.capture.device.latencySamples}</dd></div><div><dt>Recorded parameters</dt><dd>{Object.keys(draft.capture.device.parameters).length}</dd></div>
        <div><dt>Plugin ID</dt><dd>{optional(draft.capture.device.pluginId)}</dd></div><div><dt>Plugin version</dt><dd>{optional(draft.capture.device.pluginVersion)}</dd></div><div><dt>Plugin fingerprint</dt><dd>{optional(draft.capture.device.pluginHash)}</dd></div><div><dt>Vendor</dt><dd>{optional(draft.capture.device.vendor)}</dd></div><div><dt>Saved state asset</dt><dd>{optional(draft.capture.device.stateAssetId)}</dd></div><div><dt>Preset</dt><dd>{optional(draft.capture.device.presetName)}</dd></div>
        <div><dt>Project master</dt><dd>{master?.name}</dd><dd>{master?.id}</dd></div><div><dt>Master creation</dt><dd>{master?.createdAt}</dd></div><div><dt>Master revision</dt><dd>{master?.revision}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured device bypass edit proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured saved device originals · {draft.capture.context.devices.length} devices</summary><div aria-label="Captured variant device bypass edit content">{draft.capture.context.devices.map((device, index) => <DeviceOriginals key={device.id} device={device} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.tracks.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured variant device bypass edit owners">{draft.capture.context.tracks.map((track, index) => <div key={track.id}><dt>Track {index + 1}</dt><dd>{track.name}</dd><EntityOriginal row={track} /><dd>{track.kind}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Children: {track.childTrackIds.join(', ') || 'Empty'}</dd><dd>Device chain order: {track.deviceIds.join(', ') || 'Empty'}</dd><dd>Automation lane order: {track.automationLaneIds.join(', ') || 'Empty'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.trackOrder.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured device bypass edit track order">{draft.capture.context.trackOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd><dd>{draft.capture.context.tracks.find(track => track.id === id)?.name}</dd></div>)}</dl></details>
      <label>Variant device bypass edit bypassed<input ref={bypassField} aria-label="Variant device bypass edit bypassed" type="checkbox" checked={draft.bypassed} disabled={busy} onChange={event => { const bypassed = event.target.checked; setDraft(previous => previous ? { ...previous, bypassed } : previous); setMessage(''); }} /></label>
      {unavailable && <small role="status" aria-label="Captured device bypass edit availability">{missingDevice ? 'The captured recorded device is absent from this comparison. Cancel to choose another device.' : 'This comparison cannot recapture the complete device and owner originals. Compare again before editing this bypass.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || unchanged} onClick={() => { void save(); }}>Save variant device bypass proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant device bypass edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Device bypass edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
