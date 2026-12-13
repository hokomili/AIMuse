import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantSamplerLoopEditEligible, type HumanVariantRequest } from '../common/human-variants';
import { EntityOriginal, DeviceOriginals } from './VariantRecordedDeviceOriginals';
import { captureVariantSamplerLoopEditDraft, variantSamplerLoopEditDraftContext, variantSamplerLoopEditRequest, type VariantSamplerLoopEditDraftCapture, type VariantReview } from './variant-dialog-model';

type SamplerLoopEditRequest = Extract<HumanVariantRequest, { action: 'edit-sampler-loop' }>;
interface Draft { capture: VariantSamplerLoopEditDraftCapture; loopEnabled: boolean }
const optional = (value: string | undefined) => value === undefined ? 'Not set' : value === '' ? 'Empty' : value;
export function VariantSamplerLoopEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant Sampler loop edit proposal draft" summary="Edit variant base Sampler loop"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SamplerLoopEditRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState('');
  const loopField = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) loopField.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantSamplerLoopEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context;
  const deviceMap = new Map(originals?.devices.map(device => [device.id, device]) ?? []), ownerMap = new Map(originals?.tracks.map(owner => [owner.id, owner]) ?? []);
  const options = originals?.tracks.flatMap(track => track.deviceIds.flatMap(id => { const device = deviceMap.get(id); return device ? [device] : []; })) ?? [];
  const choice = draft?.capture.device.id ?? (options.some(device => device.id === selectedId) ? selectedId : ''), chosenDevice = options.find(device => device.id === choice);
  const fresh = useDraftCapture(captureVariantSamplerLoopEditDraft, review, project, variant, choice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh), unchanged = Boolean(draft && (draft.capture.device.sampler!.loopEnabled ?? false) === draft.loopEnabled);
  const missingDevice = unavailable && available.supported && !available.context?.devices.some(device => device.id === choice);
  const changed = originalsChanged(draft?.capture, fresh);
  const owner = draft?.capture.context.tracks.find(track => track.id === draft?.capture.device.trackId), master = draft?.capture.context.tracks.find(track => track.id === draft?.capture.context.masterId);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.device.id); setDraft(previous => ({ capture: fresh, loopEnabled: previous ? previous.loopEnabled : (fresh.device.sampler!.loopEnabled ?? false) })); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || unchanged) return;
    if (changed) { setMessage('The compared recorded device content, ownership or comparison changed. Reload the originals before editing this Sampler loop.'); return; }
    let request: SamplerLoopEditRequest;
    try { request = variantSamplerLoopEditRequest(draft.capture, project, variant, draft.loopEnabled); }
    catch { setMessage('Compare this active variant again and reload the original device before editing its base loop.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant Sampler loop edit was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Change looping for one saved Sampler base sample. Saved key zones keep their own loop choices; source references, ranges, reverse, crossfades, envelopes, parameters and owner chains stay. Compare again after saving; Undo restores the original base setting.</small>
    <label>Compared variant device for Sampler loop<select aria-label="Compared variant device for Sampler loop" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded device.' : available.supported ? 'Compared variant has no recorded devices.' : 'Compare to obtain complete recorded device and owner originals.'}</option>
      {options.map((device, index) => <option key={device.id} value={device.id}>{index + 1}. {ownerMap.get(device.trackId)?.name} · {device.name} · {device.id}</option>)}
    </select></label>
    {chosenDevice && originals && !draft && !isHumanVariantSamplerLoopEditEligible(originals, chosenDevice) && <small role="status" aria-label="Sampler loop edit target availability">Choose a recorded configured Sampler on its captured audio, instrument, aux or master owner.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant Sampler loop edit draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant Sampler loop edit</button>}
      <small>Reload refreshes the same device and owners, keeping the entered Loop choice. Cancel to choose another device. Change the original choice before saving and compare again after editing.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant Sampler loop edit draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded device</dt><dd>{draft.capture.device.name}</dd><EntityOriginal row={draft.capture.device} /></div><div><dt>Format</dt><dd>{draft.capture.device.format}</dd></div><div><dt>Built-in kind</dt><dd>{optional(draft.capture.device.builtinKind)}</dd></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><dd>{draft.capture.device.trackId}</dd></div><div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner creator</dt><dd>{owner?.createdBy}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Original base loop</dt><dd>{draft.capture.device.sampler!.loopEnabled === undefined ? 'Not set (loop off)' : draft.capture.device.sampler!.loopEnabled ? 'Yes' : 'No'}</dd></div><div><dt>Proposed base loop</dt><dd>{draft.loopEnabled ? 'Yes' : 'No'}</dd></div>
        <div><dt>Saved base reverse</dt><dd>{draft.capture.device.sampler!.reverse === undefined ? 'Not set (forward)' : draft.capture.device.sampler!.reverse ? 'Yes' : 'No'}</dd></div>
        <div><dt>Base source asset</dt><dd>{draft.capture.device.sampler!.assetId}</dd></div><div><dt>Base root MIDI note</dt><dd>{draft.capture.device.sampler!.rootNote}</dd></div><div><dt>Saved key zones</dt><dd>{draft.capture.device.sampler!.keyZones?.length ?? 0}</dd></div><div><dt>Base setting applies to</dt><dd>{draft.capture.device.sampler!.keyZones?.length ? 'Keys outside saved key zones' : 'All notes'}</dd></div>
        <div><dt>Original bypass</dt><dd>{draft.capture.device.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Original degraded</dt><dd>{draft.capture.device.degraded ? 'Yes' : 'No'}</dd></div><div><dt>Latency samples</dt><dd>{draft.capture.device.latencySamples}</dd></div><div><dt>Recorded parameters</dt><dd>{Object.keys(draft.capture.device.parameters).length}</dd></div>
        <div><dt>Plugin ID</dt><dd>{optional(draft.capture.device.pluginId)}</dd></div><div><dt>Plugin version</dt><dd>{optional(draft.capture.device.pluginVersion)}</dd></div><div><dt>Plugin fingerprint</dt><dd>{optional(draft.capture.device.pluginHash)}</dd></div><div><dt>Vendor</dt><dd>{optional(draft.capture.device.vendor)}</dd></div><div><dt>Saved state asset</dt><dd>{optional(draft.capture.device.stateAssetId)}</dd></div><div><dt>Preset</dt><dd>{optional(draft.capture.device.presetName)}</dd></div>
        <div><dt>Project master</dt><dd>{master?.name}</dd><dd>{master?.id}</dd></div><div><dt>Master creation</dt><dd>{master?.createdAt}</dd></div><div><dt>Master revision</dt><dd>{master?.revision}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured Sampler loop edit proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured saved device originals · {draft.capture.context.devices.length} devices</summary><div aria-label="Captured variant Sampler loop edit content">{draft.capture.context.devices.map((device, index) => <DeviceOriginals key={device.id} device={device} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.tracks.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured variant Sampler loop edit owners">{draft.capture.context.tracks.map((track, index) => <div key={track.id}><dt>Track {index + 1}</dt><dd>{track.name}</dd><EntityOriginal row={track} /><dd>{track.kind}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Children: {track.childTrackIds.join(', ') || 'Empty'}</dd><dd>Device chain order: {track.deviceIds.join(', ') || 'Empty'}</dd><dd>Automation lane order: {track.automationLaneIds.join(', ') || 'Empty'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.trackOrder.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured Sampler loop edit track order">{draft.capture.context.trackOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd><dd>{ownerMap.get(id)?.name}</dd></div>)}</dl></details>
      <label>Variant Sampler base loop<input ref={loopField} aria-label="Variant Sampler base loop" type="checkbox" checked={draft.loopEnabled} disabled={busy} onChange={event => { const loopEnabled = event.target.checked; setDraft(previous => previous ? { ...previous, loopEnabled } : previous); setMessage(''); }} /></label>
      {unavailable && <small role="status" aria-label="Captured Sampler loop edit availability">{missingDevice ? 'The captured recorded device is absent from this comparison. Cancel to choose another device.' : 'This comparison cannot recapture the complete device and owner originals. Compare again before editing this base loop.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || unchanged} onClick={() => { void save(); }}>Save variant Sampler loop proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant Sampler loop edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Sampler loop edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
