import { useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantAutomationLaneCreationEligible, isHumanVariantSamplerZoneLaneCreationEligible, humanVariantSamplerZoneGainParameter, type HumanVariantAutomationPointEditContext, type HumanVariantAutomationLaneOriginal, type HumanVariantRequest } from '../common/human-variants';
import { captureVariantAutomationLaneCreationDraft, variantAutomationLaneCreationDraftContext, variantAutomationLaneCreationRequest, type VariantAutomationLaneCreationDraftCapture, type VariantReview } from './variant-dialog-model';

import { DeviceOriginals } from './VariantRecordedDeviceOriginals';

type AutomationLaneCreationRequest = Extract<HumanVariantRequest, { action: 'add-automation-lane' }>;
interface Draft { capture: VariantAutomationLaneCreationDraftCapture }
type AutomationTarget = HumanVariantAutomationLaneOriginal['target'];
function targetChoices(context: HumanVariantAutomationPointEditContext | undefined, trackId: string): { target: AutomationTarget; label: string }[] {
  const track = context?.tracks.find(row => row.id === trackId);
  if (!context || !track || track.kind === 'folder') return [];
  const declared: { target: AutomationTarget; label: string }[] = [
    { target: { kind: 'track', parameter: 'gainDb' }, label: 'Track gain (dB)' }, { target: { kind: 'track', parameter: 'pan' }, label: 'Track pan' },
    ...track.deviceIds.flatMap(id => { const device = context.devices.find(row => row.id === id && row.trackId === trackId); return device?.parameters.map(entry => ({ target: { kind: 'device' as const, deviceId: device.id, parameterId: entry.key }, label: device.name + ' · ' + entry.parameter.name + ' · ' + entry.key })) ?? []; }),
  ];
  const scoped: { target: AutomationTarget; label: string }[] = context.samplerZoneDevices?.flatMap(device => device.trackId === trackId && track.deviceIds.includes(device.id) ? (device.sampler?.keyZones ?? []).flatMap(zone => {
    if (!zone.automation) return [];
    const target: AutomationTarget = { kind: 'device', deviceId: device.id, parameterId: 'gain', samplerZoneId: zone.automation.id }, parameter = humanVariantSamplerZoneGainParameter(context, trackId, target);
    return parameter && isHumanVariantSamplerZoneLaneCreationEligible(context, trackId, target) ? [{ target, label: parameter.label + ' · -48 to 12 dB' }] : [];
  }) : []) ?? [];
  return [...declared.filter(choice => isHumanVariantAutomationLaneCreationEligible(context, trackId, choice.target)), ...scoped];
}
function EntityOriginal({ row }: { row: HumanVariantAutomationLaneOriginal | HumanVariantAutomationLaneOriginal['points'][number] | HumanVariantAutomationPointEditContext['tracks'][number] | HumanVariantAutomationPointEditContext['devices'][number] }) {
  return <><dd>{row.id}</dd><dd>Created {row.createdAt}</dd><dd>Creator {row.createdBy}</dd><dd>Updated {row.updatedAt}</dd><dd>Last editor {row.updatedBy}</dd><dd>Revision {row.revision}</dd></>;
}
function TargetOriginal({ target }: { target: AutomationTarget }) {
  return target.kind === 'track' ? <><dd>Track parameter {target.parameter}</dd></> : <><dd>Device {target.deviceId}</dd><dd>Parameter {target.parameterId}</dd>{target.samplerZoneId !== undefined && <dd>Sampler zone {target.samplerZoneId}</dd>}</>;
}
function LaneOriginals({ lane, position }: { lane: HumanVariantAutomationLaneOriginal; position: number }) {
  return <details className="variants-text-detail">
    <summary style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>Automation lane {position} · {lane.id}</summary>
    <dl className="variants-meter-scope" aria-label={'Captured automation lane originals ' + position}>
      <div><dt>Lane</dt><EntityOriginal row={lane} /></div><div><dt>Owner</dt><dd>{lane.trackId}</dd></div><div><dt>Target</dt><TargetOriginal target={lane.target} /></div>
      <div><dt>Armed</dt><dd>{lane.armed ? 'Yes' : 'No'}</dd></div><div><dt>Visible</dt><dd>{lane.visible ? 'Yes' : 'No'}</dd></div><div><dt>Bypassed</dt><dd>{lane.bypassed === undefined ? 'Not set' : lane.bypassed ? 'Yes' : 'No'}</dd></div>
    </dl>
    <details className="variants-text-detail"><summary>Points · {lane.points.length}</summary>
      <dl className="variants-meter-scope" aria-label={'Captured automation point originals ' + position}>{lane.points.length ? lane.points.map((point, index) => <div key={point.id}><dt>Point {index + 1}</dt><EntityOriginal row={point} /><dd>Tick {point.tick}</dd><dd>Value {point.value}</dd><dd>Curve {point.curve}</dd><dd>Tension {point.tension ?? 'Not set'}</dd></div>) : <div><dt>Points</dt><dd>Empty</dd></div>}</dl>
      <dl className="variants-meter-scope" aria-label={'Captured automation point order ' + position}>{lane.pointOrder.length ? lane.pointOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd></div>) : <div><dt>Order</dt><dd>Empty</dd></div>}</dl>
    </details>
  </details>;
}
export function VariantAutomationLaneCreationDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant automation lane creation proposal draft" summary="Create variant automation lane"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: AutomationLaneCreationRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState(''), [selectedTarget, setSelectedTarget] = useState('');
  const createButton = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) createButton.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantAutomationLaneCreationDraftContext(review, project, variant, true), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context;
  const options = originals?.tracks.filter(track => track.kind !== 'folder') ?? [];
  const choice = draft?.capture.track.id ?? (options.some(track => track.id === selectedId) ? selectedId : '');
  const targets = targetChoices(originals, choice);
  const targetChoice = draft ? JSON.stringify(draft.capture.target) : targets.some(row => JSON.stringify(row.target) === selectedTarget) ? selectedTarget : '';
  const chosenTarget = draft?.capture.target ?? targets.find(row => JSON.stringify(row.target) === targetChoice)?.target;
  const fresh = useMemo(() => { try { return chosenTarget ? captureVariantAutomationLaneCreationDraft(review, project, variant, choice, chosenTarget, true) : undefined; } catch { return undefined; } }, [review, project, variant, choice, chosenTarget]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const missingOwner = unavailable && available.supported && !available.context?.tracks.some(track => track.id === choice);
  const changed = originalsChanged(draft?.capture, fresh);
  const scoped = Boolean(draft?.capture.target.kind === 'device' && draft.capture.target.samplerZoneId !== undefined);
  const scopedParameter = draft && humanVariantSamplerZoneGainParameter(draft.capture.context, draft.capture.track.id, draft.capture.target);
  const owner = draft?.capture.track, master = draft?.capture.context.tracks.find(track => track.id === draft?.capture.context.masterId);
  const capturedTarget = draft?.capture.target, device = capturedTarget?.kind === 'device' ? draft?.capture.context.devices.find(row => row.id === capturedTarget.deviceId) : undefined;
  const parameter = capturedTarget?.kind === 'device' ? device?.parameters.find(row => row.key === capturedTarget.parameterId)?.parameter : undefined;
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.track.id); setSelectedTarget(JSON.stringify(fresh.target)); setDraft({ capture: fresh }); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable) return;
    if (changed) { setMessage('The compared automation content, target owner or comparison changed. Reload the originals before creating this lane.'); return; }
    let request: AutomationLaneCreationRequest;
    try { request = variantAutomationLaneCreationRequest(draft.capture, project, variant); }
    catch { setMessage('Compare this active variant again and reload the original owner and target before creating this lane.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant automation lane creation was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Create an empty automation lane for an unused target on a compared owner. It starts unarmed and visible. Add points separately. Undo removes the created lane.</small>
    <label>Compared variant automation owner<select aria-label="Compared variant automation owner" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setSelectedTarget(''); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared non-folder owner.' : available.supported ? 'Compared variant has no eligible owners.' : 'Compare to obtain complete automation and target-owner originals.'}</option>
      {options.map((track, index) => <option key={track.id} value={track.id}>{index + 1}. {track.name} · {track.id} · {track.kind}</option>)}
    </select></label>
    <label>Unused variant automation target<select aria-label="Unused variant automation target" value={targetChoice} disabled={busy || Boolean(draft) || !targets.length} onChange={event => { setSelectedTarget(event.target.value); setMessage(''); }}>
      <option value="">{targets.length ? 'Choose an unused declared automation target.' : choice ? 'This owner has no unused declared automation targets.' : 'Choose a compared owner first.'}</option>
      {targets.map(row => <option key={JSON.stringify(row.target)} value={JSON.stringify(row.target)}>{row.label}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant automation lane creation draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant automation lane creation</button>}
      <small>Reload refreshes the same owner and unused target with all originals. Cancel to choose another owner or target. Compare again after creation.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant automation lane creation draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div>
        <div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>New target</dt><TargetOriginal target={draft.capture.target} /></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><EntityOriginal row={draft.capture.track} /></div><div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Initial points</dt><dd>Empty</dd></div><div><dt>Initial armed</dt><dd>No</dd></div><div><dt>Initial visible</dt><dd>Yes</dd></div>
        <div><dt>Project master</dt><dd>{master?.name}</dd><dd>{master?.id}</dd></div><div><dt>Master creation</dt><dd>{master?.createdAt}</dd></div><div><dt>Master revision</dt><dd>{master?.revision}</dd></div>
        {scopedParameter && <><div><dt>Zone level range</dt><dd>{scopedParameter.min} to {scopedParameter.max} dB</dd></div><div><dt>Zone static level</dt><dd>{scopedParameter.current} dB</dd></div><div><dt>Zone binding</dt><dd>{scopedParameter.label}</dd><dd>{scopedParameter.zone.automation!.id}</dd></div></>}
        {device && parameter && !scoped && <><div><dt>Recorded target device</dt><dd>{device.name}</dd><EntityOriginal row={device} /></div><div><dt>Recorded target parameter</dt><dd>{parameter.name}</dd><dd>{parameter.id}</dd><dd>Range {parameter.min} to {parameter.max}</dd><dd>Unit {parameter.unit === undefined ? 'Not set' : parameter.unit === '' ? 'Empty' : parameter.unit}</dd></div></>}
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured automation lane creation proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured automation originals · {draft.capture.context.lanes.length} lanes</summary><div aria-label="Captured variant automation lane creation content">{draft.capture.context.lanes.map((lane, index) => <LaneOriginals key={lane.id} lane={lane} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.tracks.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured variant automation lane creation owners">{draft.capture.context.tracks.map((track, index) => <div key={track.id}><dt>Track {index + 1}</dt><dd>{track.name}</dd><EntityOriginal row={track} /><dd>{track.kind}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Children: {track.childTrackIds.join(', ') || 'Empty'}</dd><dd>Devices: {track.deviceIds.join(', ') || 'Empty'}</dd><dd>Automation lane order: {track.automationLaneIds.join(', ') || 'Empty'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured recorded targets · {draft.capture.context.devices.length} devices</summary>
        {draft.capture.context.devices.map((target, index) => <details key={target.id} className="variants-text-detail"><summary style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>Device {index + 1} · {target.name} · {target.id}</summary>
          <dl className="variants-meter-scope" aria-label={'Captured automation target device ' + (index + 1)}><div><dt>Device</dt><EntityOriginal row={target} /></div><div><dt>Owner</dt><dd>{target.trackId}</dd></div><div><dt>Recorded format</dt><dd>{target.format}</dd></div><div><dt>Bypassed</dt><dd>{target.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Degraded</dt><dd>{target.degraded ? 'Yes' : 'No'}</dd></div></dl>
          <dl className="variants-meter-scope" aria-label={'Captured automation target parameters ' + (index + 1)}>{target.parameters.length ? target.parameters.map(entry => <div key={entry.key}><dt>Parameter key</dt><dd>{entry.key}</dd><dd>{entry.parameter.id}</dd><dd>{entry.parameter.name}</dd><dd>Value {entry.parameter.value}</dd><dd>Default {entry.parameter.defaultValue}</dd><dd>Range {entry.parameter.min} to {entry.parameter.max}</dd><dd>Unit {entry.parameter.unit === undefined ? 'Not set' : entry.parameter.unit === '' ? 'Empty' : entry.parameter.unit}</dd><dd>Automatable {entry.parameter.automatable ? 'Yes' : 'No'}</dd></div>) : <div><dt>Parameters</dt><dd>Empty</dd></div>}</dl>
        </details>)}
      </details>
      {draft.capture.context.samplerZoneDevices !== undefined && <details className="variants-text-detail"><summary>Captured Sampler zone devices · {draft.capture.context.samplerZoneDevices.length}</summary><div aria-label="Captured Sampler zone lane creation originals">{draft.capture.context.samplerZoneDevices.map((recorded, index) => <DeviceOriginals key={recorded.id} device={recorded} position={index + 1} />)}</div></details>}
      {scoped && <small>The empty zone lane keeps the static zone level. Compare again to add points; shared Sampler gain still adds.</small>}
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.trackOrder.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured automation lane creation track order">{draft.capture.context.trackOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd><dd>{draft.capture.context.tracks.find(track => track.id === id)?.name}</dd></div>)}</dl></details>
      {unavailable && <small role="status" aria-label="Captured automation lane creation availability">{missingOwner ? 'The captured automation owner is absent from this comparison. Cancel to choose another owner.' : 'This comparison cannot recapture the same unused target and complete originals. Compare again or Cancel to choose another target.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={createButton} type="button" className="primary" disabled={busy || !draft || unavailable} onClick={() => { void save(); }}>Create variant automation lane proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant automation lane creation draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Automation lane creation draft feedback" aria-live="polite">{message}</p>}
  </>;
}
