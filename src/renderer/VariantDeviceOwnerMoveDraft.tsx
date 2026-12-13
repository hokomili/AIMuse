import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { HumanVariantDeviceChainIndexSchema, isHumanVariantDeviceOwnerMoveEligible, isHumanVariantDeviceOwnerMoveIndexValid, type HumanVariantAutomationLaneOriginal, type HumanVariantSidechainOriginal, type HumanVariantRequest } from '../common/human-variants';
import { EntityOriginal, DeviceOriginals } from './VariantRecordedDeviceOriginals';
import { captureVariantDeviceOwnerMoveDraft, variantDeviceOwnerMoveDraftContext, variantDeviceOwnerMoveRequest, type VariantDeviceOwnerMoveDraftCapture, type VariantReview } from './variant-dialog-model';

type DeviceOwnerMoveRequest = Extract<HumanVariantRequest, { action: 'move-device-owner' }>;
interface Draft { capture: VariantDeviceOwnerMoveDraftCapture; position: string }
const optional = (value: string | undefined) => value === undefined ? 'Not set' : value === '' ? 'Empty' : value;
function CascadeEntityOriginal({ row }: { row: HumanVariantAutomationLaneOriginal | HumanVariantAutomationLaneOriginal['points'][number] | HumanVariantSidechainOriginal }) {
  return <><dd>{row.id}</dd><dd>Created {row.createdAt}</dd><dd>Creator {row.createdBy}</dd><dd>Updated {row.updatedAt}</dd><dd>Last editor {row.updatedBy}</dd><dd>Revision {row.revision}</dd></>;
}
function TargetOriginal({ lane }: { lane: HumanVariantAutomationLaneOriginal }) {
  return lane.target.kind === 'track' ? <><dd>Track parameter {lane.target.parameter}</dd></> : <><dd>Device {lane.target.deviceId}</dd><dd>Parameter {lane.target.parameterId}</dd></>;
}
function LaneOriginals({ lane, position }: { lane: HumanVariantAutomationLaneOriginal; position: number }) {
  return <details className="variants-text-detail">
    <summary style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>Automation lane {position} · {lane.id}</summary>
    <dl className="variants-meter-scope" aria-label={'Captured automation lane originals ' + position}>
      <div><dt>Lane</dt><CascadeEntityOriginal row={lane} /></div><div><dt>Owner</dt><dd>{lane.trackId}</dd></div><div><dt>Target</dt><TargetOriginal lane={lane} /></div>
      <div><dt>Armed</dt><dd>{lane.armed ? 'Yes' : 'No'}</dd></div><div><dt>Visible</dt><dd>{lane.visible ? 'Yes' : 'No'}</dd></div><div><dt>Bypassed</dt><dd>{lane.bypassed === undefined ? 'Not set' : lane.bypassed ? 'Yes' : 'No'}</dd></div>
    </dl>
    <details className="variants-text-detail"><summary>Points · {lane.points.length}</summary>
      <dl className="variants-meter-scope" aria-label={'Captured automation point originals ' + position}>{lane.points.length ? lane.points.map((point, index) => <div key={point.id}><dt>Point {index + 1}</dt><CascadeEntityOriginal row={point} /><dd>Tick {point.tick}</dd><dd>Value {point.value}</dd><dd>Curve {point.curve}</dd><dd>Tension {point.tension ?? 'Not set'}</dd></div>) : <div><dt>Points</dt><dd>Empty</dd></div>}</dl>
      <dl className="variants-meter-scope" aria-label={'Captured automation point order ' + position}>{lane.pointOrder.length ? lane.pointOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd></div>) : <div><dt>Order</dt><dd>Empty</dd></div>}</dl>
    </details>
  </details>;
}

export function VariantDeviceOwnerMoveDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant device owner move proposal draft" summary="Move variant device to another owner"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: DeviceOwnerMoveRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState(''), [selectedDestination, setSelectedDestination] = useState('');
  const positionField = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) positionField.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantDeviceOwnerMoveDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context;
  const deviceMap = new Map(originals?.devices.map(device => [device.id, device]) ?? []), ownerMap = new Map(originals?.tracks.map(owner => [owner.id, owner]) ?? []);
  const options = originals?.tracks.flatMap(owner => owner.deviceIds.flatMap(id => { const device = deviceMap.get(id); return device ? [device] : []; })) ?? [], destinations = originals?.tracks ?? [];
  const choice = draft?.capture.device.id ?? (deviceMap.has(selectedId) ? selectedId : ''), destinationChoice = draft?.capture.destinationOwner.id ?? (ownerMap.has(selectedDestination) ? selectedDestination : '');
  const chosenDevice = deviceMap.get(choice), chosenDestination = ownerMap.get(destinationChoice);
  const fresh = useDraftCapture(captureVariantDeviceOwnerMoveDraft, review, project, variant, choice, destinationChoice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const position = draft && draft.position.trim() !== '' ? Number(draft.position) : NaN, index = position - 1;
  const valid = Boolean(draft && HumanVariantDeviceChainIndexSchema.safeParse(index).success && isHumanVariantDeviceOwnerMoveIndexValid(draft.capture.context, draft.capture.device, draft.capture.destinationOwner, index));
  const missingDevice = unavailable && available.supported && !available.context?.devices.some(device => device.id === choice);
  const missingDestination = unavailable && available.supported && !available.context?.tracks.some(owner => owner.id === destinationChoice);
  const changed = originalsChanged(draft?.capture, fresh);
  const source = draft?.capture.sourceOwner, destination = draft?.capture.destinationOwner, master = draft?.capture.context.tracks.find(owner => owner.id === draft?.capture.context.masterId);
  const sourceChain = draft && valid ? draft.capture.sourceOwner.deviceIds.filter(id => id !== draft.capture.device.id) : undefined;
  const destinationChain = draft && valid ? (() => { const ids = [...draft.capture.destinationOwner.deviceIds]; ids.splice(index, 0, draft.capture.device.id); return ids; })() : undefined;
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.device.id); setSelectedDestination(fresh.destinationOwner.id); setDraft(previous => ({ capture: fresh, position: previous?.position ?? '1' })); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !valid) return;
    if (changed) { setMessage('The compared saved devices, owners, automation, routes or comparison changed. Reload the originals before moving this device.'); return; }
    let request: DeviceOwnerMoveRequest;
    try { request = variantDeviceOwnerMoveRequest(draft.capture, project, variant, index); }
    catch { setMessage('Compare this active variant again and reload the original device and both owner chains before moving it.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant device owner move was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Move one saved device to a different owner and choose its final position. Its settings, references and bypass state stay. Automation lanes keep their saved owners and targets; sidechain routes and other instrument bypass states stay. Compare again after saving; Undo restores both chains.</small>
    <label>Compared variant device for owner movement<select aria-label="Compared variant device for owner movement" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded device.' : available.supported ? 'Compared variant has no recorded devices.' : 'Compare to obtain complete saved device, owner and dependency originals.'}</option>
      {options.map((device, order) => <option key={device.id} value={device.id}>{order + 1}. {ownerMap.get(device.trackId)?.name} · {device.name} · {device.id}</option>)}
    </select></label>
    <label>Compared variant destination owner<select aria-label="Compared variant destination owner" value={destinationChoice} disabled={busy || Boolean(draft) || !destinations.length} onChange={event => { setSelectedDestination(event.target.value); setMessage(''); }}>
      <option value="">Choose a different compared owner.</option>{destinations.map((owner, order) => <option key={owner.id} value={owner.id}>{order + 1}. {owner.name} · {owner.kind} · {owner.id}</option>)}
    </select></label>
    {chosenDevice && chosenDestination && originals && !draft && !isHumanVariantDeviceOwnerMoveEligible(originals, chosenDevice, chosenDestination) && <small role="status" aria-label="Device owner move target availability">Choose a recorded device and a different audio, instrument, aux or master destination owner.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant device owner move draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant device owner move</button>}
      <small>Reload refreshes the same device and destination while keeping the typed position. Cancel to choose another device or owner.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant device owner move draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded device</dt><dd>{draft.capture.device.name}</dd><EntityOriginal row={draft.capture.device} /></div><div><dt>Format</dt><dd>{draft.capture.device.format}</dd></div><div><dt>Built-in kind</dt><dd>{optional(draft.capture.device.builtinKind)}</dd></div>
        <div><dt>Source owner</dt><dd>{source?.name}</dd>{source && <EntityOriginal row={source} />}</div><div><dt>Source kind</dt><dd>{source?.kind}</dd></div><div><dt>Source parent</dt><dd>{source?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Destination owner</dt><dd>{destination?.name}</dd>{destination && <EntityOriginal row={destination} />}</div><div><dt>Destination kind</dt><dd>{destination?.kind}</dd></div><div><dt>Destination parent</dt><dd>{destination?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Original source position</dt><dd>{draft.capture.sourceOwner.deviceIds.indexOf(draft.capture.device.id) + 1}</dd></div><div><dt>Source chain members</dt><dd>{source?.deviceIds.length}</dd></div><div><dt>Destination chain members</dt><dd>{destination?.deviceIds.length}</dd></div>
        <div><dt>Saved automation lanes retained</dt><dd>{draft.capture.context.lanes.length}</dd></div><div><dt>Saved automation points retained</dt><dd>{draft.capture.context.lanes.reduce((count, lane) => count + lane.points.length, 0)}</dd></div><div><dt>Saved sidechain routes retained</dt><dd>{draft.capture.context.sidechains.length}</dd></div>
        <div><dt>Original bypass</dt><dd>{draft.capture.device.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Original degraded</dt><dd>{draft.capture.device.degraded ? 'Yes' : 'No'}</dd></div><div><dt>Latency samples</dt><dd>{draft.capture.device.latencySamples}</dd></div><div><dt>Recorded parameters</dt><dd>{Object.keys(draft.capture.device.parameters).length}</dd></div>
        <div><dt>Plugin ID</dt><dd>{optional(draft.capture.device.pluginId)}</dd></div><div><dt>Plugin version</dt><dd>{optional(draft.capture.device.pluginVersion)}</dd></div><div><dt>Plugin fingerprint</dt><dd>{optional(draft.capture.device.pluginHash)}</dd></div><div><dt>Vendor</dt><dd>{optional(draft.capture.device.vendor)}</dd></div><div><dt>Saved state asset</dt><dd>{optional(draft.capture.device.stateAssetId)}</dd></div><div><dt>Preset</dt><dd>{optional(draft.capture.device.presetName)}</dd></div>
        <div><dt>Project master</dt><dd>{master?.name}</dd><dd>{master?.id}</dd></div><div><dt>Master creation</dt><dd>{master?.createdAt}</dd></div><div><dt>Master revision</dt><dd>{master?.revision}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured device owner move proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured saved device originals · {draft.capture.context.devices.length} devices</summary><div aria-label="Captured variant device owner move content">{draft.capture.context.devices.map((device, index) => <DeviceOriginals key={device.id} device={device} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.tracks.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured variant device owner move owners">{draft.capture.context.tracks.map((track, index) => <div key={track.id}><dt>Track {index + 1}</dt><dd>{track.name}</dd><EntityOriginal row={track} /><dd>{track.kind}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Children: {track.childTrackIds.join(', ') || 'Empty'}</dd><dd>Device chain order: {track.deviceIds.join(', ') || 'Empty'}</dd><dd>Automation lane order: {track.automationLaneIds.join(', ') || 'Empty'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.trackOrder.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured device owner move track order">{draft.capture.context.trackOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd><dd>{ownerMap.get(id)?.name}</dd></div>)}</dl></details>
      <small role="status" aria-label="Retained device owner move dependencies">Automation lanes keep their saved owners, targets and point order. Sidechain routes and every saved instrument bypass state stay unchanged.</small>
      <details className="variants-text-detail"><summary>Retained automation originals · {draft.capture.context.lanes.length} lanes</summary><div aria-label="Captured variant device owner move automation">{draft.capture.context.lanes.map((lane, order) => <LaneOriginals key={lane.id} lane={lane} position={order + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Retained sidechain originals · {draft.capture.context.sidechains.length} routes</summary><dl className="variants-meter-scope" aria-label="Captured variant device owner move sidechains">{draft.capture.context.sidechains.length ? draft.capture.context.sidechains.map((route, order) => <div key={route.id}><dt>Route {order + 1}</dt><CascadeEntityOriginal row={route} /><dd>Source {ownerMap.get(route.sourceTrackId)?.name}</dd><dd>{route.sourceTrackId}</dd><dd>Destination {deviceMap.get(route.destinationDeviceId)?.name}</dd><dd>{route.destinationDeviceId}</dd><dd>Bus index {route.busIndex}</dd><dd>Enabled {route.enabled ? 'Yes' : 'No'}</dd></div>) : <div><dt>Routes</dt><dd>Empty</dd></div>}</dl></details>
      <details className="variants-text-detail"><summary>Original source device chain · {draft.capture.sourceOwner.deviceIds.length} devices</summary><dl className="variants-meter-scope" aria-label="Original variant source device chain">{draft.capture.sourceOwner.deviceIds.map((id, order) => <div key={id}><dt>Position {order + 1}</dt><dd>{deviceMap.get(id)?.name}</dd><dd>{id}</dd><dd>{deviceMap.get(id)?.bypassed ? 'Bypassed' : 'Active'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Original destination device chain · {draft.capture.destinationOwner.deviceIds.length} devices</summary><dl className="variants-meter-scope" aria-label="Original variant destination device chain">{draft.capture.destinationOwner.deviceIds.length ? draft.capture.destinationOwner.deviceIds.map((id, order) => <div key={id}><dt>Position {order + 1}</dt><dd>{deviceMap.get(id)?.name}</dd><dd>{id}</dd><dd>{deviceMap.get(id)?.bypassed ? 'Bypassed' : 'Active'}</dd></div>) : <div><dt>Destination chain</dt><dd>Empty</dd></div>}</dl></details>
      <label>Final destination position<input ref={positionField} type="number" min={1} max={Math.min(100000, draft.capture.destinationOwner.deviceIds.length + 1)} step={1} aria-label="Variant device owner move final position" value={draft.position} disabled={busy} onChange={event => { const position = event.target.value; setDraft(previous => previous ? { ...previous, position } : previous); setMessage(''); }} /></label>
      {!valid && <small role="status" aria-label="Device owner move position availability">Choose a whole position from 1 to {Math.min(100000, draft.capture.destinationOwner.deviceIds.length + 1)}.</small>}
      {sourceChain && destinationChain && <>
        <details className="variants-text-detail" open><summary>Source chain after move · {sourceChain.length} devices</summary><dl className="variants-meter-scope" aria-label="Proposed variant source device chain">{sourceChain.length ? sourceChain.map((id, order) => <div key={id}><dt>Position {order + 1}</dt><dd>{deviceMap.get(id)?.name}</dd><dd>{id}</dd><dd>{deviceMap.get(id)?.bypassed ? 'Bypassed' : 'Active'}</dd></div>) : <div><dt>Source chain</dt><dd>Empty</dd></div>}</dl></details>
        <details className="variants-text-detail" open><summary>Destination chain after move · {destinationChain.length} devices</summary><dl className="variants-meter-scope" aria-label="Proposed variant destination device chain">{destinationChain.map((id, order) => <div key={id}><dt>Position {order + 1}</dt><dd>{deviceMap.get(id)?.name}</dd><dd>{id}</dd><dd>{deviceMap.get(id)?.bypassed ? 'Bypassed' : 'Active'}</dd>{id === draft.capture.device.id && <dd>Moved device</dd>}</div>)}</dl></details>
      </>}
      {unavailable && <small role="status" aria-label="Captured device owner move availability">{missingDevice ? 'The captured recorded device is absent from this comparison. Cancel to choose another device.' : missingDestination ? 'The captured destination owner is absent from this comparison. Cancel to choose another owner.' : 'This comparison cannot recapture the complete saved device, both eligible owners, automation and sidechain originals. Compare again before moving it.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || !valid} onClick={() => { void save(); }}>Save variant device owner move proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant device owner move draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Device owner move draft feedback" aria-live="polite">{message}</p>}
  </>;
}
