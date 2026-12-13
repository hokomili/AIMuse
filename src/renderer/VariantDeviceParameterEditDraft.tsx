import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantDeviceBypassEditEligible, isHumanVariantDeviceParameterEditEligible, isHumanVariantDeviceParameterValueValid, type HumanVariantRequest } from '../common/human-variants';
import { EntityOriginal, DeviceOriginals } from './VariantRecordedDeviceOriginals';
import { captureVariantDeviceParameterEditDraft, variantDeviceParameterEditDraftContext, variantDeviceParameterEditRequest, type VariantDeviceParameterEditDraftCapture, type VariantReview } from './variant-dialog-model';

type DeviceParameterEditRequest = Extract<HumanVariantRequest, { action: 'edit-device-parameter' }>;
interface Draft { capture: VariantDeviceParameterEditDraftCapture; value: string }
const optional = (value: string | undefined) => value === undefined ? 'Not set' : value === '' ? 'Empty' : value;
export function VariantDeviceParameterEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant device parameter edit proposal draft" summary="Edit variant device parameter"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: DeviceParameterEditRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState(''), [selectedParameterId, setSelectedParameterId] = useState('');
  const valueField = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) valueField.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantDeviceParameterEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context;
  const options = originals?.tracks.flatMap(track => track.deviceIds.flatMap(id => { const device = originals.devices.find(row => row.id === id); return device ? [device] : []; })) ?? [];
  const choice = draft?.capture.device.id ?? (options.some(device => device.id === selectedId) ? selectedId : ''), chosenDevice = options.find(device => device.id === choice);
  const parameters = chosenDevice ? Object.values(chosenDevice.parameters) : [], parameterChoice = draft?.capture.parameter.id ?? (parameters.some(parameter => parameter.id === selectedParameterId) ? selectedParameterId : ''), chosenParameter = parameters.find(parameter => parameter.id === parameterChoice);
  const fresh = useDraftCapture(captureVariantDeviceParameterEditDraft, review, project, variant, choice, parameterChoice);
  const numeric = draft && draft.value.trim() !== '' ? Number(draft.value) : NaN, validValue = Boolean(draft && isHumanVariantDeviceParameterValueValid(draft.capture.device, draft.capture.parameter, numeric));
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh), unchanged = Boolean(draft && draft.capture.parameter.value === numeric);
  const missingDevice = unavailable && available.supported && !available.context?.devices.some(device => device.id === choice);
  const missingParameter = unavailable && available.supported && !missingDevice && !Object.hasOwn(available.context?.devices.find(device => device.id === choice)?.parameters ?? {}, parameterChoice);
  const changed = originalsChanged(draft?.capture, fresh);
  const owner = draft?.capture.context.tracks.find(track => track.id === draft?.capture.device.trackId), master = draft?.capture.context.tracks.find(track => track.id === draft?.capture.context.masterId);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.device.id); setSelectedParameterId(fresh.parameter.id); setDraft(previous => ({ capture: fresh, value: previous ? previous.value : String(fresh.parameter.value) })); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || unchanged || !validValue) return;
    if (changed) { setMessage('The compared recorded device content, ownership or comparison changed. Reload the originals before editing this parameter value.'); return; }
    let request: DeviceParameterEditRequest;
    try { request = variantDeviceParameterEditRequest(draft.capture, project, variant, numeric); }
    catch { setMessage('Compare this active variant again and reload the original saved parameter before editing its value.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant device parameter edit was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Change one existing saved variant device parameter value. Its descriptor, automation flag, other values, saved plugin and instrument settings, references and owner chain stay. Compare again after editing; Undo restores the original device state.</small>
    <label>Compared variant device for parameter editing<select aria-label="Compared variant device for parameter editing" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setSelectedParameterId(''); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded device.' : available.supported ? 'Compared variant has no recorded devices.' : 'Compare to obtain complete recorded device and owner originals.'}</option>
      {options.map((device, index) => <option key={device.id} value={device.id}>{index + 1}. {originals?.tracks.find(track => track.id === device.trackId)?.name} · {device.name} · {device.id}</option>)}
    </select></label>
    {chosenDevice && originals && !draft && !isHumanVariantDeviceBypassEditEligible(originals, chosenDevice) && <small role="status" aria-label="Device parameter edit owner availability">This recorded device needs its captured audio, instrument, aux or master owner before editing.</small>}
    <label>Compared variant parameter for value editing<select aria-label="Compared variant parameter for value editing" value={parameterChoice} disabled={busy || Boolean(draft) || !parameters.length} onChange={event => { setSelectedParameterId(event.target.value); setMessage(''); }}>
      <option value="">{parameters.length ? 'Choose an own saved parameter.' : chosenDevice ? 'This saved device has no own parameters.' : 'Choose a compared saved device first.'}</option>
      {parameters.map((parameter, index) => <option key={parameter.id} value={parameter.id}>{index + 1}. {parameter.name} · {parameter.id}</option>)}
    </select></label>
    {chosenDevice && chosenParameter && originals && !draft && !isHumanVariantDeviceParameterEditEligible(originals, chosenDevice, chosenParameter) && <small role="status" aria-label="Device parameter edit target availability">This saved parameter needs its exact device, captured owner and an editable own recorded range.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant device parameter edit draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant device parameter edit</button>}
      <small>Reload refreshes the same device and parameter, keeping the entered value. Cancel to choose another device or parameter. Change the original value before saving and compare again after editing.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant device parameter edit draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded device</dt><dd>{draft.capture.device.name}</dd><EntityOriginal row={draft.capture.device} /></div><div><dt>Format</dt><dd>{draft.capture.device.format}</dd></div><div><dt>Built-in kind</dt><dd>{optional(draft.capture.device.builtinKind)}</dd></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><dd>{draft.capture.device.trackId}</dd></div><div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner creator</dt><dd>{owner?.createdBy}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Original bypass</dt><dd>{draft.capture.device.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Original degraded</dt><dd>{draft.capture.device.degraded ? 'Yes' : 'No'}</dd></div><div><dt>Latency samples</dt><dd>{draft.capture.device.latencySamples}</dd></div><div><dt>Recorded parameters</dt><dd>{Object.keys(draft.capture.device.parameters).length}</dd></div>
        <div><dt>Plugin ID</dt><dd>{optional(draft.capture.device.pluginId)}</dd></div><div><dt>Plugin version</dt><dd>{optional(draft.capture.device.pluginVersion)}</dd></div><div><dt>Plugin fingerprint</dt><dd>{optional(draft.capture.device.pluginHash)}</dd></div><div><dt>Vendor</dt><dd>{optional(draft.capture.device.vendor)}</dd></div><div><dt>Saved state asset</dt><dd>{optional(draft.capture.device.stateAssetId)}</dd></div><div><dt>Preset</dt><dd>{optional(draft.capture.device.presetName)}</dd></div>
        <div><dt>Selected parameter</dt><dd>{draft.capture.parameter.name}</dd><dd>{draft.capture.parameter.id}</dd></div><div><dt>Original value</dt><dd>{draft.capture.parameter.value}</dd></div><div><dt>Default value</dt><dd>{draft.capture.parameter.defaultValue}</dd></div><div><dt>Recorded value range</dt><dd>{draft.capture.parameter.min} to {draft.capture.parameter.max}</dd></div><div><dt>Parameter unit</dt><dd>{optional(draft.capture.parameter.unit)}</dd></div><div><dt>Original automatable</dt><dd>{draft.capture.parameter.automatable ? 'Yes' : 'No'}</dd></div>
        <div><dt>Project master</dt><dd>{master?.name}</dd><dd>{master?.id}</dd></div><div><dt>Master creation</dt><dd>{master?.createdAt}</dd></div><div><dt>Master revision</dt><dd>{master?.revision}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured device parameter edit proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured saved device originals · {draft.capture.context.devices.length} devices</summary><div aria-label="Captured variant device parameter edit content">{draft.capture.context.devices.map((device, index) => <DeviceOriginals key={device.id} device={device} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.tracks.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured variant device parameter edit owners">{draft.capture.context.tracks.map((track, index) => <div key={track.id}><dt>Track {index + 1}</dt><dd>{track.name}</dd><EntityOriginal row={track} /><dd>{track.kind}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Children: {track.childTrackIds.join(', ') || 'Empty'}</dd><dd>Device chain order: {track.deviceIds.join(', ') || 'Empty'}</dd><dd>Automation lane order: {track.automationLaneIds.join(', ') || 'Empty'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.trackOrder.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured device parameter edit track order">{draft.capture.context.trackOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd><dd>{draft.capture.context.tracks.find(track => track.id === id)?.name}</dd></div>)}</dl></details>
      <label>Variant device parameter edit value<input ref={valueField} aria-label="Variant device parameter edit value" type="text" inputMode="decimal" value={draft.value} disabled={busy} onChange={event => { const value = event.target.value; setDraft(previous => previous ? { ...previous, value } : previous); setMessage(''); }} /></label>
      {draft.capture.device.format === 'builtin' && draft.capture.device.builtinKind === 'subtractive-synth' && ['waveform', 'oscillator2Waveform'].includes(draft.capture.parameter.id) && <small>Saved Synth waveform selectors accept the integers 0, 1 and 2.</small>}
      {!validValue && <small role="status" aria-label="Device parameter value validity">Enter a finite value within the saved parameter range and supported device bounds.</small>}
      {unavailable && <small role="status" aria-label="Captured device parameter edit availability">{missingDevice ? 'The captured recorded device is absent from this comparison. Cancel to choose another device.' : missingParameter ? 'The captured saved parameter is absent from this comparison. Cancel to choose another parameter.' : 'This comparison cannot recapture the complete device, parameter and owner originals. Compare again before editing this value.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || unchanged || !validValue} onClick={() => { void save(); }}>Save variant device parameter proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant device parameter edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Device parameter edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
