import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantAutomationPointEditEligible, isHumanVariantSamplerZonePointEditEligible, humanVariantSamplerZoneGainParameter, type HumanVariantAutomationPointEditContext, type HumanVariantAutomationLaneOriginal, type HumanVariantRequest } from '../common/human-variants';
import { captureVariantAutomationPointRemovalDraft, variantAutomationPointRemovalDraftContext, variantAutomationPointRemovalRequest, type VariantAutomationPointRemovalDraftCapture, type VariantReview } from './variant-dialog-model';

import { DeviceOriginals } from './VariantRecordedDeviceOriginals';

type AutomationPointRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-automation-point' }>;
interface Draft { capture: VariantAutomationPointRemovalDraftCapture }
function EntityOriginal({ row }: { row: HumanVariantAutomationLaneOriginal | HumanVariantAutomationLaneOriginal['points'][number] | HumanVariantAutomationPointEditContext['tracks'][number] | HumanVariantAutomationPointEditContext['devices'][number] }) {
  return <><dd>{row.id}</dd><dd>Created {row.createdAt}</dd><dd>Creator {row.createdBy}</dd><dd>Updated {row.updatedAt}</dd><dd>Last editor {row.updatedBy}</dd><dd>Revision {row.revision}</dd></>;
}
function TargetOriginal({ lane }: { lane: HumanVariantAutomationLaneOriginal }) {
  return lane.target.kind === 'track' ? <><dd>Track parameter {lane.target.parameter}</dd></> : <><dd>Device {lane.target.deviceId}</dd><dd>Parameter {lane.target.parameterId}</dd>{lane.target.samplerZoneId !== undefined && <dd>Sampler zone {lane.target.samplerZoneId}</dd>}</>;
}
function LaneOriginals({ lane, position }: { lane: HumanVariantAutomationLaneOriginal; position: number }) {
  return <details className="variants-text-detail">
    <summary style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>Automation lane {position} · {lane.id}</summary>
    <dl className="variants-meter-scope" aria-label={'Captured automation lane originals ' + position}>
      <div><dt>Lane</dt><EntityOriginal row={lane} /></div><div><dt>Owner</dt><dd>{lane.trackId}</dd></div><div><dt>Target</dt><TargetOriginal lane={lane} /></div>
      <div><dt>Armed</dt><dd>{lane.armed ? 'Yes' : 'No'}</dd></div><div><dt>Visible</dt><dd>{lane.visible ? 'Yes' : 'No'}</dd></div><div><dt>Bypassed</dt><dd>{lane.bypassed === undefined ? 'Not set' : lane.bypassed ? 'Yes' : 'No'}</dd></div>
    </dl>
    <details className="variants-text-detail"><summary>Points · {lane.points.length}</summary>
      <dl className="variants-meter-scope" aria-label={'Captured automation point originals ' + position}>{lane.points.length ? lane.points.map((point, index) => <div key={point.id}><dt>Point {index + 1}</dt><EntityOriginal row={point} /><dd>Tick {point.tick}</dd><dd>Value {point.value}</dd><dd>Curve {point.curve}</dd><dd>Tension {point.tension ?? 'Not set'}</dd></div>) : <div><dt>Points</dt><dd>Empty</dd></div>}</dl>
      <dl className="variants-meter-scope" aria-label={'Captured automation point order ' + position}>{lane.pointOrder.length ? lane.pointOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd></div>) : <div><dt>Order</dt><dd>Empty</dd></div>}</dl>
    </details>
  </details>;
}
export function VariantAutomationPointRemovalDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant automation point removal proposal draft" summary="Remove variant automation point"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: AutomationPointRemovalRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState(''), [selectedPointId, setSelectedPointId] = useState('');
  const removeButton = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) removeButton.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantAutomationPointRemovalDraftContext(review, project, variant, true), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context;
  const options = originals?.tracks.flatMap(track => track.automationLaneIds.flatMap(id => { const lane = originals.lanes.find(row => row.id === id); return lane ? [lane] : []; })) ?? [];
  const choice = draft?.capture.lane.id ?? (options.some(lane => lane.id === selectedId) ? selectedId : ''), chosenLane = options.find(lane => lane.id === choice);
  const points = chosenLane?.pointOrder.flatMap(id => { const point = chosenLane.points.find(row => row.id === id); return point ? [point] : []; }) ?? [];
  const pointChoice = draft?.capture.pointId ?? (points.some(point => point.id === selectedPointId) ? selectedPointId : '');
  const fresh = useDraftCapture(captureVariantAutomationPointRemovalDraft, review, project, variant, choice, pointChoice, true);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const missingLane = unavailable && available.supported && !available.context?.lanes.some(lane => lane.id === choice);
  const missingPoint = unavailable && available.supported && !missingLane && !available.context?.lanes.find(lane => lane.id === choice)?.points.some(point => point.id === pointChoice);
  const changed = originalsChanged(draft?.capture, fresh);
  const scoped = Boolean(draft?.capture.lane.target.kind === 'device' && draft.capture.lane.target.samplerZoneId !== undefined);
  const scopedParameter = draft && humanVariantSamplerZoneGainParameter(draft.capture.context, draft.capture.lane.trackId, draft.capture.lane.target);
  const owner = draft?.capture.context.tracks.find(track => track.id === draft?.capture.lane.trackId), master = draft?.capture.context.tracks.find(track => track.id === draft?.capture.context.masterId);
  const capturedTarget = draft?.capture.lane.target, device = capturedTarget?.kind === 'device' ? draft?.capture.context.devices.find(row => row.id === capturedTarget.deviceId) : undefined;
  const parameter = capturedTarget?.kind === 'device' ? device?.parameters.find(row => row.key === capturedTarget.parameterId)?.parameter : undefined;
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.lane.id); setSelectedPointId(fresh.pointId); setDraft({ capture: fresh }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The compared automation content, target owner or comparison changed. Reload the originals before removing this point.'); return; }
    let request: AutomationPointRemovalRequest;
    try { request = variantAutomationPointRemovalRequest(draft.capture, project, variant); }
    catch { setMessage('Compare this active variant again and reload the original point before removing it.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant automation point removal was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Remove one existing point from this variant proposal. Its lane, target and other points stay, including an empty lane after its final point. Undo restores the original point and order.</small>
    <label>Compared variant automation lane for point removal<select aria-label="Compared variant automation lane for point removal" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setSelectedPointId(''); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared automation lane.' : available.supported ? 'Compared variant has no automation lanes.' : 'Compare to obtain complete automation and target-owner originals.'}</option>
      {options.map((lane, index) => <option key={lane.id} value={lane.id}>{index + 1}. {originals?.tracks.find(track => track.id === lane.trackId)?.name} · {lane.id} · {lane.target.kind === 'track' ? lane.target.parameter : lane.target.samplerZoneId === undefined ? lane.target.parameterId : humanVariantSamplerZoneGainParameter(originals!, lane.trackId, lane.target)?.label ?? 'Unavailable sampler zone ' + lane.target.samplerZoneId}</option>)}
    </select></label>
    <label>Compared variant automation point for removal<select aria-label="Compared variant automation point for removal" value={pointChoice} disabled={busy || Boolean(draft) || !points.length} onChange={event => { setSelectedPointId(event.target.value); setMessage(''); }}>
      <option value="">{points.length ? 'Choose a compared automation point.' : chosenLane ? 'Compared lane has no points.' : 'Choose a compared automation lane first.'}</option>
      {points.map((original, index) => <option key={original.id} value={original.id}>{index + 1}. {original.id} · Tick {original.tick} · Value {original.value} · {original.curve}</option>)}
    </select></label>
    {chosenLane && originals && !draft && !(isHumanVariantAutomationPointEditEligible(originals, chosenLane) || isHumanVariantSamplerZonePointEditEligible(originals, chosenLane)) && <small role="status" aria-label="Automation point removal target availability">This lane needs its captured owner and declared automatable target before removal.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant automation point removal draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant automation point removal</button>}
      <small>Reload refreshes the same point, lane, owners and recorded targets. Cancel to choose another lane or point. Compare again after removal.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant automation point removal draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Lane</dt><EntityOriginal row={draft.capture.lane} /></div><div><dt>Target</dt><TargetOriginal lane={draft.capture.lane} /></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><dd>{draft.capture.lane.trackId}</dd></div><div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner creator</dt><dd>{owner?.createdBy}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Existing point</dt><EntityOriginal row={draft.capture.point} /></div><div><dt>Point position</dt><dd>Position {draft.capture.lane.pointOrder.indexOf(draft.capture.pointId) + 1} of {draft.capture.lane.pointOrder.length} existing points in this lane</dd></div>
        <div><dt>Original point tick</dt><dd>{draft.capture.point.tick}</dd></div><div><dt>Original point value</dt><dd>{draft.capture.point.value}</dd></div><div><dt>Original point curve</dt><dd>{draft.capture.point.curve}</dd></div><div><dt>Original point tension</dt><dd>{draft.capture.point.tension ?? 'Not set'}</dd></div>
        <div><dt>Project master</dt><dd>{master?.name}</dd><dd>{master?.id}</dd></div><div><dt>Master creation</dt><dd>{master?.createdAt}</dd></div><div><dt>Master revision</dt><dd>{master?.revision}</dd></div>
        {scopedParameter && <><div><dt>Zone level range</dt><dd>{scopedParameter.min} to {scopedParameter.max} dB</dd></div><div><dt>Original point level</dt><dd>{scopedParameter.min + draft.capture.point.value * (scopedParameter.max - scopedParameter.min)} dB</dd></div><div><dt>Zone static level</dt><dd>{scopedParameter.current} dB</dd></div><div><dt>Zone binding</dt><dd>{scopedParameter.label}</dd><dd>{scopedParameter.zone.automation!.id}</dd></div></>}
        {device && parameter && !scoped && <><div><dt>Recorded target device</dt><dd>{device.name}</dd><EntityOriginal row={device} /></div><div><dt>Recorded target parameter</dt><dd>{parameter.name}</dd><dd>{parameter.id}</dd><dd>Range {parameter.min} to {parameter.max}</dd><dd>Unit {parameter.unit === undefined ? 'Not set' : parameter.unit === '' ? 'Empty' : parameter.unit}</dd></div></>}
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured automation point removal proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured automation originals · {draft.capture.context.lanes.length} lanes</summary><div aria-label="Captured variant automation point removal content">{draft.capture.context.lanes.map((lane, index) => <LaneOriginals key={lane.id} lane={lane} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.tracks.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured variant automation point removal owners">{draft.capture.context.tracks.map((track, index) => <div key={track.id}><dt>Track {index + 1}</dt><dd>{track.name}</dd><EntityOriginal row={track} /><dd>{track.kind}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Children: {track.childTrackIds.join(', ') || 'Empty'}</dd><dd>Devices: {track.deviceIds.join(', ') || 'Empty'}</dd><dd>Automation lane order: {track.automationLaneIds.join(', ') || 'Empty'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured recorded targets · {draft.capture.context.devices.length} devices</summary>
        {draft.capture.context.devices.map((target, index) => <details key={target.id} className="variants-text-detail"><summary style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>Device {index + 1} · {target.name} · {target.id}</summary>
          <dl className="variants-meter-scope" aria-label={'Captured automation target device ' + (index + 1)}><div><dt>Device</dt><EntityOriginal row={target} /></div><div><dt>Owner</dt><dd>{target.trackId}</dd></div><div><dt>Recorded format</dt><dd>{target.format}</dd></div><div><dt>Bypassed</dt><dd>{target.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Degraded</dt><dd>{target.degraded ? 'Yes' : 'No'}</dd></div></dl>
          <dl className="variants-meter-scope" aria-label={'Captured automation target parameters ' + (index + 1)}>{target.parameters.length ? target.parameters.map(entry => <div key={entry.key}><dt>Parameter key</dt><dd>{entry.key}</dd><dd>{entry.parameter.id}</dd><dd>{entry.parameter.name}</dd><dd>Value {entry.parameter.value}</dd><dd>Default {entry.parameter.defaultValue}</dd><dd>Range {entry.parameter.min} to {entry.parameter.max}</dd><dd>Unit {entry.parameter.unit === undefined ? 'Not set' : entry.parameter.unit === '' ? 'Empty' : entry.parameter.unit}</dd><dd>Automatable {entry.parameter.automatable ? 'Yes' : 'No'}</dd></div>) : <div><dt>Parameters</dt><dd>Empty</dd></div>}</dl>
        </details>)}
      </details>
      {draft.capture.context.samplerZoneDevices !== undefined && <details className="variants-text-detail"><summary>Captured Sampler zone devices · {draft.capture.context.samplerZoneDevices.length}</summary><div aria-label="Captured Sampler zone point removal originals">{draft.capture.context.samplerZoneDevices.map((recorded, index) => <DeviceOriginals key={recorded.id} device={recorded} position={index + 1} />)}</div></details>}
      {scoped && <small>Removing this point changes the zone level automation. If no points remain, the zone uses its static level; the lane and zone opt-in stay.</small>}
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.trackOrder.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured automation point removal track order">{draft.capture.context.trackOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd><dd>{draft.capture.context.tracks.find(track => track.id === id)?.name}</dd></div>)}</dl></details>
      {unavailable && <small role="status" aria-label="Captured automation point removal availability">{missingLane ? 'The captured automation lane is absent from this comparison. Cancel to choose another lane.' : missingPoint ? 'The captured point is absent from this comparison. Cancel to choose another point.' : 'This comparison cannot recapture the complete point and target originals. Compare again before removing this point.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={removeButton} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Remove variant automation point proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant automation point removal draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Automation point removal draft feedback" aria-live="polite">{message}</p>}
  </>;
}
