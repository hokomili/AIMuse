import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { humanVariantSamplerZoneRegion, isHumanVariantSamplerZoneCrossfadeValid, isHumanVariantSamplerZoneCrossfadeEditEligible, type HumanVariantRequest } from '../common/human-variants';
import { EntityOriginal, DeviceOriginals } from './VariantRecordedDeviceOriginals';
import { captureVariantSamplerZoneCrossfadeEditDraft, variantSamplerZoneCrossfadeEditDraftContext, variantSamplerZoneCrossfadeEditRequest, type VariantSamplerZoneCrossfadeEditDraftCapture, type VariantReview } from './variant-dialog-model';

type SamplerZoneCrossfadeEditRequest = Extract<HumanVariantRequest, { action: 'edit-sampler-zone-crossfade' }>;
interface Draft { capture: VariantSamplerZoneCrossfadeEditDraftCapture; crossfade: string }
const optional = (value: string | undefined) => value === undefined ? 'Not set' : value === '' ? 'Empty' : value;
export function VariantSamplerZoneCrossfadeEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant Sampler key-zone source crossfade edit proposal draft" summary="Edit variant Sampler key-zone source crossfade"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SamplerZoneCrossfadeEditRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState(''), [selectedZoneIndex, setSelectedZoneIndex] = useState('');
  const crossfadeField = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) crossfadeField.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantSamplerZoneCrossfadeEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const sourceContext = draft?.capture.context ?? available.context, originals = sourceContext?.deviceContext;
  const deviceMap = new Map(originals?.devices.map(device => [device.id, device]) ?? []), ownerMap = new Map(originals?.tracks.map(owner => [owner.id, owner]) ?? []);
  const options = originals?.tracks.flatMap(track => track.deviceIds.flatMap(id => { const device = deviceMap.get(id); return device ? [device] : []; })) ?? [];
  const choice = draft?.capture.device.id ?? (options.some(device => device.id === selectedId) ? selectedId : ''), chosenDevice = options.find(device => device.id === choice);
  const zones = chosenDevice?.sampler?.keyZones ?? [], zoneChoice = draft ? String(draft.capture.zoneIndex) : zones.some((_, index) => String(index) === selectedZoneIndex) ? selectedZoneIndex : '';
  const fresh = useDraftCapture(captureVariantSamplerZoneCrossfadeEditDraft, review, project, variant, choice, zoneChoice === '' ? NaN : Number(zoneChoice));
  const crossfade = draft ? Number(draft.crossfade) : NaN;
  const validValue = Boolean(draft && draft.crossfade.trim() && isHumanVariantSamplerZoneCrossfadeValid(draft.capture.context, draft.capture.device, draft.capture.zoneIndex, crossfade));
  const originalRegion = draft && humanVariantSamplerZoneRegion(draft.capture.context, draft.capture.device, draft.capture.zoneIndex);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh), unchanged = Boolean(draft && (draft.capture.zone.loopCrossfadeSamples ?? 0) === crossfade);
  const missingDevice = unavailable && available.supported && !available.context?.deviceContext.devices.some(device => device.id === choice);
  const missingZone = unavailable && available.supported && !missingDevice && !available.context?.deviceContext.devices.find(device => device.id === choice)?.sampler?.keyZones?.[draft!.capture.zoneIndex];
  const changed = originalsChanged(draft?.capture, fresh);
  const owner = draft?.capture.context.deviceContext.tracks.find(track => track.id === draft?.capture.device.trackId), master = draft?.capture.context.deviceContext.tracks.find(track => track.id === draft?.capture.context.deviceContext.masterId);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.device.id); setSelectedZoneIndex(String(fresh.zoneIndex)); setDraft(previous => ({ capture: fresh, crossfade: previous ? previous.crossfade : String(fresh.zone.loopCrossfadeSamples ?? 0) })); setMessage('');
    crossfadeField.current?.focus();
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || unchanged || !validValue) return;
    if (changed) { setMessage('The compared recorded device content, ownership or comparison changed. Reload the originals before editing this Sampler key-zone source crossfade.'); return; }
    let request: SamplerZoneCrossfadeEditRequest;
    try { request = variantSamplerZoneCrossfadeEditRequest(draft.capture, project, variant, crossfade); }
    catch { setMessage('Compare this active variant again and reload the original device before editing its zone source crossfade.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant Sampler key-zone source crossfade edit was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Set loop crossfade source frames for one existing saved Sampler key-zone slot, from zero to half its selected source region. Compare again after saving; Undo restores the original crossfade.</small>
    <label>Compared variant device for Sampler key-zone source crossfade<select aria-label="Compared variant device for Sampler key-zone source crossfade" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setSelectedZoneIndex(''); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded device.' : available.supported ? 'Compared variant has no recorded devices.' : 'Compare to obtain complete recorded device and owner originals.'}</option>
      {options.map((device, index) => <option key={device.id} value={device.id}>{index + 1}. {ownerMap.get(device.trackId)?.name} · {device.name} · {device.id}</option>)}
    </select></label>
    <label>Compared Sampler key-zone slot<select aria-label="Compared Sampler key-zone slot" value={zoneChoice} disabled={busy || Boolean(draft) || !zones.length} onChange={event => { setSelectedZoneIndex(event.target.value); setMessage(''); }}>
      <option value="">{zones.length ? 'Choose a recorded key-zone slot.' : 'Choose a configured Sampler with recorded key zones.'}</option>
      {zones.map((zone, index) => <option key={index} value={String(index)}>{index + 1}. {zone.name ?? 'Unnamed zone'} · keys {zone.lowerKey}–{zone.upperKey} · {zone.assetId}</option>)}
    </select></label>
    {chosenDevice && originals && !draft && (!chosenDevice.sampler?.keyZones?.length || !chosenDevice.sampler.keyZones.some((_, index) => isHumanVariantSamplerZoneCrossfadeEditEligible(sourceContext!, chosenDevice, index))) && <small role="status" aria-label="Sampler key-zone source crossfade edit target availability">Choose a recorded configured Sampler with key zones on its captured audio, instrument, aux or master owner.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant Sampler key-zone source crossfade edit draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant Sampler key-zone source crossfade edit</button>}
      <small>Reload refreshes the selected device and recorded slot, keeping the entered crossfade frames. Review the new originals after Reload. Cancel to choose another slot. Change the saved choice before saving and compare again after editing.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant Sampler key-zone source crossfade edit draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded device</dt><dd>{draft.capture.device.name}</dd><EntityOriginal row={draft.capture.device} /></div><div><dt>Format</dt><dd>{draft.capture.device.format}</dd></div><div><dt>Built-in kind</dt><dd>{optional(draft.capture.device.builtinKind)}</dd></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><dd>{draft.capture.device.trackId}</dd></div><div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner creator</dt><dd>{owner?.createdBy}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Recorded key-zone slot</dt><dd>{draft.capture.zoneIndex + 1}</dd></div><div><dt>Zone name</dt><dd>{optional(draft.capture.zone.name)}</dd></div><div><dt>Zone source asset</dt><dd>{draft.capture.zone.assetId}</dd></div><div><dt>Saved key range</dt><dd>{draft.capture.zone.lowerKey}–{draft.capture.zone.upperKey} inclusive</dd></div><div><dt>Saved velocity band</dt><dd>{draft.capture.zone.lowerVelocity === undefined ? 'Not set (0)' : draft.capture.zone.lowerVelocity} to {draft.capture.zone.upperVelocity === undefined ? 'Not set (1)' : draft.capture.zone.upperVelocity}</dd></div><div><dt>Saved zone root MIDI note</dt><dd>{draft.capture.zone.rootNote}</dd></div><div><dt>Saved zone tuning semitones</dt><dd>{draft.capture.zone.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.zone.tuneSemitones}</dd></div><div><dt>Saved zone gain dB</dt><dd>{draft.capture.zone.gainDb === undefined ? 'Not set (0)' : draft.capture.zone.gainDb}</dd></div><div><dt>Saved zone envelope mode</dt><dd>{draft.capture.zone.envelope ? 'Zone' : 'Shared'}</dd></div><div><dt>Original zone loop</dt><dd>{draft.capture.zone.loopEnabled === undefined ? 'Not set (loop off)' : draft.capture.zone.loopEnabled ? 'Yes' : 'No'}</dd></div><div><dt>Original zone start frame</dt><dd>{draft.capture.zone.sourceStartSample === undefined ? 'Not set (0)' : draft.capture.zone.sourceStartSample}</dd></div><div><dt>Original zone duration frames</dt><dd>{draft.capture.zone.sourceDurationSamples === undefined ? 'Not set (remaining source frames)' : draft.capture.zone.sourceDurationSamples}</dd></div><div><dt>Proposed zone crossfade frames</dt><dd>{draft.crossfade || 'Empty'}</dd></div><div><dt>Saved zone crossfade frames</dt><dd>{draft.capture.zone.loopCrossfadeSamples === undefined ? 'Not set (0)' : draft.capture.zone.loopCrossfadeSamples}</dd></div>
        <div><dt>Saved base root MIDI note</dt><dd>{draft.capture.device.sampler!.rootNote}</dd></div><div><dt>Base source asset</dt><dd>{draft.capture.device.sampler!.assetId}</dd></div><div><dt>Saved base reverse</dt><dd>{draft.capture.device.sampler!.reverse === undefined ? 'Not set (forward)' : draft.capture.device.sampler!.reverse ? 'Yes' : 'No'}</dd></div><div><dt>Saved base loop</dt><dd>{draft.capture.device.sampler!.loopEnabled === undefined ? 'Not set (loop off)' : draft.capture.device.sampler!.loopEnabled ? 'Yes' : 'No'}</dd></div><div><dt>Saved key zones</dt><dd>{draft.capture.device.sampler!.keyZones?.length ?? 0}</dd></div><div><dt>Base setting applies to</dt><dd>{draft.capture.device.sampler!.keyZones?.length ? 'Keys outside saved key zones' : 'All notes'}</dd></div>
        <div><dt>Original bypass</dt><dd>{draft.capture.device.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Original degraded</dt><dd>{draft.capture.device.degraded ? 'Yes' : 'No'}</dd></div><div><dt>Latency samples</dt><dd>{draft.capture.device.latencySamples}</dd></div><div><dt>Recorded parameters</dt><dd>{Object.keys(draft.capture.device.parameters).length}</dd></div>
        <div><dt>Plugin ID</dt><dd>{optional(draft.capture.device.pluginId)}</dd></div><div><dt>Plugin version</dt><dd>{optional(draft.capture.device.pluginVersion)}</dd></div><div><dt>Plugin fingerprint</dt><dd>{optional(draft.capture.device.pluginHash)}</dd></div><div><dt>Vendor</dt><dd>{optional(draft.capture.device.vendor)}</dd></div><div><dt>Saved state asset</dt><dd>{optional(draft.capture.device.stateAssetId)}</dd></div><div><dt>Preset</dt><dd>{optional(draft.capture.device.presetName)}</dd></div>
        <div><dt>Project master</dt><dd>{master?.name}</dd><dd>{master?.id}</dd></div><div><dt>Master creation</dt><dd>{master?.createdAt}</dd></div><div><dt>Master revision</dt><dd>{master?.revision}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured Sampler key-zone source crossfade edit proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured saved device originals · {draft.capture.context.deviceContext.devices.length} devices</summary><div aria-label="Captured variant Sampler key-zone source crossfade edit content">{draft.capture.context.deviceContext.devices.map((device, index) => <DeviceOriginals key={device.id} device={device} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.deviceContext.tracks.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured variant Sampler key-zone source crossfade edit owners">{draft.capture.context.deviceContext.tracks.map((track, index) => <div key={track.id}><dt>Track {index + 1}</dt><dd>{track.name}</dd><EntityOriginal row={track} /><dd>{track.kind}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Children: {track.childTrackIds.join(', ') || 'Empty'}</dd><dd>Device chain order: {track.deviceIds.join(', ') || 'Empty'}</dd><dd>Automation lane order: {track.automationLaneIds.join(', ') || 'Empty'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.deviceContext.trackOrder.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured Sampler key-zone source crossfade edit track order">{draft.capture.context.deviceContext.trackOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd><dd>{ownerMap.get(id)?.name}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured recorded WAV sources · {draft.capture.context.sources.length} sources</summary><dl className="variants-meter-scope" aria-label="Captured Sampler source crossfade WAV descriptors">
        {draft.capture.context.sources.map(source => <div key={source.assetId}><dt>Recorded source</dt><dd>{source.name}</dd><dd>{source.assetId}</dd><dd>MIME {source.mimeType}</dd><dd>Kind {source.reference.kind}</dd><dd>Revision {source.reference.revision}</dd><dd>Created {source.reference.createdAt}</dd><dd>Creator {source.reference.createdBy}</dd><dd>SHA256 {source.reference.sha256}</dd><dd>Bytes {source.reference.byteLength}</dd><dd>Rate {source.reference.sampleRate}</dd><dd>Channels {source.reference.channels}</dd><dd>Frames {source.reference.durationSamples}</dd></div>)}
      </dl></details>
      <label>Variant Sampler zone source crossfade frames<input ref={crossfadeField} aria-label="Variant Sampler zone source crossfade frames" type="number" step="1" min="0" max={originalRegion ? Math.floor(originalRegion.sourceDurationSamples / 2) : undefined} value={draft.crossfade} disabled={busy} onChange={event => { const crossfade = event.target.value; setDraft(previous => previous ? { ...previous, crossfade } : previous); setMessage(''); }} /></label>
      <small>Enter whole source frames from zero to {originalRegion ? Math.floor(originalRegion.sourceDurationSamples / 2) : 'half the selected source region'}. An unchanged effective crossfade cannot be saved.</small>
      {unavailable && <small role="status" aria-label="Captured Sampler key-zone source crossfade edit availability">{missingDevice ? 'The captured recorded device is absent from this comparison. Cancel to choose another device.' : missingZone ? 'The captured recorded key-zone slot is absent from this comparison. Cancel to choose another slot.' : 'This comparison cannot recapture the complete device, key-zone slot and owner originals. Compare again before editing this zone source crossfade.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || unchanged || !validValue} onClick={() => { void save(); }}>Save variant Sampler key-zone source crossfade proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant Sampler key-zone source crossfade edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Sampler key-zone source crossfade edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
