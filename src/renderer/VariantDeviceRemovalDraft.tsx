import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantDeviceBypassEditEligible, type HumanVariantAutomationLaneOriginal, type HumanVariantSidechainOriginal, type HumanVariantRequest } from '../common/human-variants';
import { EntityOriginal, DeviceOriginals } from './VariantRecordedDeviceOriginals';
import { captureVariantDeviceRemovalDraft, variantDeviceRemovalDraftContext, variantDeviceRemovalRequest, type VariantDeviceRemovalDraftCapture, type VariantReview } from './variant-dialog-model';

type DeviceChainMoveRequest = Extract<HumanVariantRequest, { action: 'delete-device' }>;
interface Draft { capture: VariantDeviceRemovalDraftCapture; confirmed: boolean }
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
export function VariantDeviceRemovalDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant device removal proposal draft" summary="Remove variant recorded device"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: DeviceChainMoveRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState('');
  const confirmationField = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) confirmationField.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantDeviceRemovalDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context;
  const options = originals?.tracks.flatMap(track => track.deviceIds.flatMap(id => { const device = originals.devices.find(row => row.id === id); return device ? [device] : []; })) ?? [];
  const choice = draft?.capture.device.id ?? (options.some(device => device.id === selectedId) ? selectedId : ''), chosenDevice = options.find(device => device.id === choice);
  const fresh = useDraftCapture(captureVariantDeviceRemovalDraft, review, project, variant, choice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const missingDevice = unavailable && available.supported && !available.context?.devices.some(device => device.id === choice);
  const changed = originalsChanged(draft?.capture, fresh);
  const owner = draft?.capture.context.tracks.find(track => track.id === draft?.capture.device.trackId), master = draft?.capture.context.tracks.find(track => track.id === draft?.capture.context.masterId);
  const affectedLanes = draft?.capture.context.lanes.filter(lane => lane.target.kind === 'device' && lane.target.deviceId === choice) ?? [];
  const affectedRoutes = draft?.capture.context.sidechains.filter(route => route.destinationDeviceId === choice) ?? [];
  const affectedPointCount = affectedLanes.reduce((count, lane) => count + lane.points.length, 0);
  const remainingChain = draft && owner ? owner.deviceIds.filter(id => id !== draft.capture.device.id) : [];
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.device.id); setDraft({ capture: fresh, confirmed: false }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !draft.confirmed) return;
    if (changed) { setMessage('The compared saved device, automation, sidechains or comparison changed. Reload the originals and confirm removal again.'); return; }
    let request: DeviceChainMoveRequest;
    try { request = variantDeviceRemovalRequest(draft.capture, project, variant); }
    catch { setMessage('Compare this active variant again and reload the original device and removal dependencies.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant device removal was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Remove one saved device, its targeted automation lanes and points, and its destination sidechain routes. Source media and other records stay. Review the affected records and confirm this proposal. Compare again after saving; Undo restores the device and its dependencies.</small>
    <label>Compared variant device for removal<select aria-label="Compared variant device for removal" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded device.' : available.supported ? 'Compared variant has no recorded devices.' : 'Compare to obtain complete recorded device and owner originals.'}</option>
      {options.map((device, index) => <option key={device.id} value={device.id}>{index + 1}. {originals?.tracks.find(track => track.id === device.trackId)?.name} · {device.name} · {device.id}</option>)}
    </select></label>
    {chosenDevice && originals && !draft && !isHumanVariantDeviceBypassEditEligible(originals, chosenDevice) && <small role="status" aria-label="Device removal target availability">Choose a recorded device on an audio, instrument, aux or master owner.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant device removal draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant device removal</button>}
      <small>Reload refreshes the same device and its dependencies and clears confirmation. Review the refreshed records and confirm again. Cancel to choose another device; compare again after saving.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant device removal draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded device</dt><dd>{draft.capture.device.name}</dd><EntityOriginal row={draft.capture.device} /></div><div><dt>Format</dt><dd>{draft.capture.device.format}</dd></div><div><dt>Built-in kind</dt><dd>{optional(draft.capture.device.builtinKind)}</dd></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><dd>{draft.capture.device.trackId}</dd></div><div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner creator</dt><dd>{owner?.createdBy}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Original owner chain position</dt><dd>{owner ? owner.deviceIds.indexOf(draft.capture.device.id) + 1 : 'Unavailable'}</dd></div><div><dt>Owner chain members</dt><dd>{owner?.deviceIds.length}</dd></div>
        <div><dt>Automation lanes to remove</dt><dd>{affectedLanes.length}</dd></div><div><dt>Automation points to remove</dt><dd>{affectedPointCount}</dd></div><div><dt>Sidechain routes to remove</dt><dd>{affectedRoutes.length}</dd></div>
        <div><dt>Original bypass</dt><dd>{draft.capture.device.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Original degraded</dt><dd>{draft.capture.device.degraded ? 'Yes' : 'No'}</dd></div><div><dt>Latency samples</dt><dd>{draft.capture.device.latencySamples}</dd></div><div><dt>Recorded parameters</dt><dd>{Object.keys(draft.capture.device.parameters).length}</dd></div>
        <div><dt>Plugin ID</dt><dd>{optional(draft.capture.device.pluginId)}</dd></div><div><dt>Plugin version</dt><dd>{optional(draft.capture.device.pluginVersion)}</dd></div><div><dt>Plugin fingerprint</dt><dd>{optional(draft.capture.device.pluginHash)}</dd></div><div><dt>Vendor</dt><dd>{optional(draft.capture.device.vendor)}</dd></div><div><dt>Saved state asset</dt><dd>{optional(draft.capture.device.stateAssetId)}</dd></div><div><dt>Preset</dt><dd>{optional(draft.capture.device.presetName)}</dd></div>
        <div><dt>Project master</dt><dd>{master?.name}</dd><dd>{master?.id}</dd></div><div><dt>Master creation</dt><dd>{master?.createdAt}</dd></div><div><dt>Master revision</dt><dd>{master?.revision}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured device removal proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured saved device originals · {draft.capture.context.devices.length} devices</summary><div aria-label="Captured variant device removal content">{draft.capture.context.devices.map((device, index) => <DeviceOriginals key={device.id} device={device} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.tracks.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured variant device removal owners">{draft.capture.context.tracks.map((track, index) => <div key={track.id}><dt>Track {index + 1}</dt><dd>{track.name}</dd><EntityOriginal row={track} /><dd>{track.kind}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Children: {track.childTrackIds.join(', ') || 'Empty'}</dd><dd>Device chain order: {track.deviceIds.join(', ') || 'Empty'}</dd><dd>Automation lane order: {track.automationLaneIds.join(', ') || 'Empty'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.trackOrder.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured device removal track order">{draft.capture.context.trackOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd><dd>{draft.capture.context.tracks.find(track => track.id === id)?.name}</dd></div>)}</dl></details>
      <details className="variants-text-detail" open><summary>Affected automation lanes · {affectedLanes.length} lanes · {affectedPointCount} points</summary><dl className="variants-meter-scope" aria-label="Variant device removal affected lanes">{affectedLanes.length ? affectedLanes.map((lane,index) => <div key={lane.id}><dt>Lane {index + 1}</dt><CascadeEntityOriginal row={lane} /><dd>Owner {draft.capture.context.tracks.find(track => track.id === lane.trackId)?.name}</dd><dd>{lane.trackId}</dd><TargetOriginal lane={lane} /><dd>Points {lane.points.length}</dd></div>) : <div><dt>Lanes</dt><dd>None</dd></div>}</dl></details>
      <details className="variants-text-detail" open><summary>Affected sidechain routes · {affectedRoutes.length}</summary><dl className="variants-meter-scope" aria-label="Variant device removal affected routes">{affectedRoutes.length ? affectedRoutes.map((route,index) => <div key={route.id}><dt>Route {index + 1}</dt><CascadeEntityOriginal row={route} /><dd>Source {draft.capture.context.tracks.find(track => track.id === route.sourceTrackId)?.name}</dd><dd>{route.sourceTrackId}</dd><dd>Destination {route.destinationDeviceId}</dd><dd>Bus index {route.busIndex}</dd><dd>Enabled {route.enabled ? 'Yes' : 'No'}</dd></div>) : <div><dt>Routes</dt><dd>None</dd></div>}</dl></details>
      <details className="variants-text-detail"><summary>Captured automation originals · {draft.capture.context.lanes.length} lanes</summary><div aria-label="Captured variant device removal automation">{draft.capture.context.lanes.map((lane,index) => <LaneOriginals key={lane.id} lane={lane} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured sidechain originals · {draft.capture.context.sidechains.length} routes</summary><dl className="variants-meter-scope" aria-label="Captured variant device removal sidechains">{draft.capture.context.sidechains.length ? draft.capture.context.sidechains.map((route,index) => <div key={route.id}><dt>Route {index + 1}</dt><CascadeEntityOriginal row={route} /><dd>Source {draft.capture.context.tracks.find(track => track.id === route.sourceTrackId)?.name}</dd><dd>{route.sourceTrackId}</dd><dd>Destination {draft.capture.context.devices.find(device => device.id === route.destinationDeviceId)?.name}</dd><dd>{route.destinationDeviceId}</dd><dd>Bus index {route.busIndex}</dd><dd>Enabled {route.enabled ? 'Yes' : 'No'}</dd></div>) : <div><dt>Routes</dt><dd>Empty</dd></div>}</dl></details>
      <details className="variants-text-detail" open><summary>Owner device chain after removal · {remainingChain.length} devices</summary><dl className="variants-meter-scope" aria-label="Proposed variant device chain after removal">{remainingChain.length ? remainingChain.map((id,index) => <div key={id}><dt>Position {index + 1}</dt><dd>{draft.capture.context.devices.find(device => device.id === id)?.name}</dd><dd>{id}</dd></div>) : <div><dt>Owner device chain</dt><dd>Empty</dd></div>}</dl></details>
      <label className="variants-toggle-row"><input ref={confirmationField} type="checkbox" aria-label="Confirm variant device removal" checked={draft.confirmed} disabled={busy} onChange={event => { const confirmed = event.target.checked; setDraft(previous => previous ? { ...previous, confirmed } : previous); setMessage(''); }} />Remove this saved device, {affectedLanes.length} automation lanes ({affectedPointCount} points) and {affectedRoutes.length} sidechain routes.</label>
      {unavailable && <small role="status" aria-label="Captured device removal availability">{missingDevice ? 'The captured recorded device is absent from this comparison. Cancel to choose another device.' : 'This comparison cannot recapture the complete saved device, automation and sidechain originals. Compare again before removal.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || !draft.confirmed} onClick={() => { void save(); }}>Remove variant device proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant device removal draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Device removal draft feedback" aria-live="polite">{message}</p>}
  </>;
}
