import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { humanVariantSamplerRegion, isHumanVariantSamplerRegionResetValid, isHumanVariantSamplerRegionResetEligible, type HumanVariantRequest } from '../common/human-variants';
import { EntityOriginal, DeviceOriginals } from './VariantRecordedDeviceOriginals';
import { captureVariantSamplerRegionResetDraft, variantSamplerRegionResetDraftContext, variantSamplerRegionResetRequest, type VariantSamplerRegionResetDraftCapture, type VariantReview } from './variant-dialog-model';

type SamplerRegionResetRequest = Extract<HumanVariantRequest, { action: 'reset-sampler-region' }>;
interface Draft { capture: VariantSamplerRegionResetDraftCapture }
const optional = (value: string | undefined) => value === undefined ? 'Not set' : value === '' ? 'Empty' : value;
export function VariantSamplerRegionResetDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant Sampler base source range reset proposal draft" summary="Reset variant Sampler base source range"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SamplerRegionResetRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState('');
  const saveButton = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) saveButton.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantSamplerRegionResetDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const sourceContext = draft?.capture.context ?? available.context, originals = sourceContext?.deviceContext;
  const deviceMap = new Map(originals?.devices.map(device => [device.id, device]) ?? []), ownerMap = new Map(originals?.tracks.map(owner => [owner.id, owner]) ?? []);
  const options = originals?.tracks.flatMap(track => track.deviceIds.flatMap(id => { const device = deviceMap.get(id); return device ? [device] : []; })) ?? [];
  const choice = draft?.capture.device.id ?? (options.some(device => device.id === selectedId) ? selectedId : ''), chosenDevice = options.find(device => device.id === choice);
  const fresh = useDraftCapture(captureVariantSamplerRegionResetDraft, review, project, variant, choice);
  const validValue = Boolean(draft && isHumanVariantSamplerRegionResetValid(draft.capture.context, draft.capture.device));
  const originalRegion = draft && humanVariantSamplerRegion(draft.capture.context, draft.capture.device);
  const baseSource = draft?.capture.context.sources.find(source => source.assetId === draft.capture.device.sampler!.assetId);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const missingDevice = unavailable && available.supported && !available.context?.deviceContext.devices.some(device => device.id === choice);
  const changed = originalsChanged(draft?.capture, fresh);
  const owner = draft?.capture.context.deviceContext.tracks.find(track => track.id === draft?.capture.device.trackId), master = draft?.capture.context.deviceContext.tracks.find(track => track.id === draft?.capture.context.deviceContext.masterId);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.device.id); setDraft({ capture: fresh }); setMessage('');
    saveButton.current?.focus();
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !validValue) return;
    if (changed) { setMessage('The compared recorded device content, ownership or comparison changed. Reload the originals before resetting this Sampler base source range.'); return; }
    let request: SamplerRegionResetRequest;
    try { request = variantSamplerRegionResetRequest(draft.capture, project, variant); }
    catch { setMessage('Compare this active variant again and reload the original device before resetting its base source range.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant Sampler base source range reset was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Reset the saved base range of one existing Sampler to its whole recorded WAV. The source, key zones and other settings stay. Compare again after resetting; Undo restores the original saved bounds.</small>
    <label>Compared variant device for Sampler base source range reset<select aria-label="Compared variant device for Sampler base source range reset" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded device.' : available.supported ? 'Compared variant has no recorded devices.' : 'Compare to obtain complete recorded device and owner originals.'}</option>
      {options.map((device, index) => <option key={device.id} value={device.id}>{index + 1}. {ownerMap.get(device.trackId)?.name} · {device.name} · {device.id}</option>)}
    </select></label>
    {chosenDevice && originals && !draft && !isHumanVariantSamplerRegionResetEligible(sourceContext!, chosenDevice) && <small role="status" aria-label="Sampler base source range reset target availability">Choose a recorded configured Sampler with saved base bounds and a valid source range on its captured audio, instrument, aux or master owner.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant Sampler base source range reset draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant Sampler base source range reset</button>}
      <small>Reload refreshes the selected Sampler and recorded source. Review the new saved bounds and whole-source proposal after Reload. Cancel to choose another Sampler. Compare again after resetting.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant Sampler base source range reset draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded device</dt><dd>{draft.capture.device.name}</dd><EntityOriginal row={draft.capture.device} /></div><div><dt>Format</dt><dd>{draft.capture.device.format}</dd></div><div><dt>Built-in kind</dt><dd>{optional(draft.capture.device.builtinKind)}</dd></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><dd>{draft.capture.device.trackId}</dd></div><div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner creator</dt><dd>{owner?.createdBy}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Original base start frame</dt><dd>{draft.capture.device.sampler!.sourceStartSample === undefined ? 'Not set (0)' : draft.capture.device.sampler!.sourceStartSample}</dd></div><div><dt>Original base duration frames</dt><dd>{draft.capture.device.sampler!.sourceDurationSamples === undefined ? 'Not set (remaining source frames)' : draft.capture.device.sampler!.sourceDurationSamples}</dd></div><div><dt>Proposed base start frame</dt><dd>Not set (0)</dd></div><div><dt>Proposed base duration frames</dt><dd>Not set (whole recorded WAV)</dd></div><div><dt>Recorded base source frames</dt><dd>{baseSource?.reference.durationSamples}</dd></div><div><dt>Saved effective base region</dt><dd>{originalRegion ? originalRegion.sourceStartSample + '–' + (originalRegion.sourceStartSample + originalRegion.sourceDurationSamples) + ' (end excluded)' : 'Unavailable'}</dd></div><div><dt>Saved base crossfade frames</dt><dd>{draft.capture.device.sampler!.loopCrossfadeSamples === undefined ? 'Not set (0)' : draft.capture.device.sampler!.loopCrossfadeSamples}</dd></div>
        <div><dt>Saved base root MIDI note</dt><dd>{draft.capture.device.sampler!.rootNote}</dd></div><div><dt>Base source asset</dt><dd>{draft.capture.device.sampler!.assetId}</dd></div><div><dt>Saved base reverse</dt><dd>{draft.capture.device.sampler!.reverse === undefined ? 'Not set (forward)' : draft.capture.device.sampler!.reverse ? 'Yes' : 'No'}</dd></div><div><dt>Saved base loop</dt><dd>{draft.capture.device.sampler!.loopEnabled === undefined ? 'Not set (loop off)' : draft.capture.device.sampler!.loopEnabled ? 'Yes' : 'No'}</dd></div><div><dt>Saved key zones</dt><dd>{draft.capture.device.sampler!.keyZones?.length ?? 0}</dd></div><div><dt>Base setting applies to</dt><dd>{draft.capture.device.sampler!.keyZones?.length ? 'Keys outside saved key zones' : 'All notes'}</dd></div>
        <div><dt>Original bypass</dt><dd>{draft.capture.device.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Original degraded</dt><dd>{draft.capture.device.degraded ? 'Yes' : 'No'}</dd></div><div><dt>Latency samples</dt><dd>{draft.capture.device.latencySamples}</dd></div><div><dt>Recorded parameters</dt><dd>{Object.keys(draft.capture.device.parameters).length}</dd></div>
        <div><dt>Plugin ID</dt><dd>{optional(draft.capture.device.pluginId)}</dd></div><div><dt>Plugin version</dt><dd>{optional(draft.capture.device.pluginVersion)}</dd></div><div><dt>Plugin fingerprint</dt><dd>{optional(draft.capture.device.pluginHash)}</dd></div><div><dt>Vendor</dt><dd>{optional(draft.capture.device.vendor)}</dd></div><div><dt>Saved state asset</dt><dd>{optional(draft.capture.device.stateAssetId)}</dd></div><div><dt>Preset</dt><dd>{optional(draft.capture.device.presetName)}</dd></div>
        <div><dt>Project master</dt><dd>{master?.name}</dd><dd>{master?.id}</dd></div><div><dt>Master creation</dt><dd>{master?.createdAt}</dd></div><div><dt>Master revision</dt><dd>{master?.revision}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured Sampler base source range reset proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured saved device originals · {draft.capture.context.deviceContext.devices.length} devices</summary><div aria-label="Captured variant Sampler base source range reset content">{draft.capture.context.deviceContext.devices.map((device, index) => <DeviceOriginals key={device.id} device={device} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.deviceContext.tracks.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured variant Sampler base source range reset owners">{draft.capture.context.deviceContext.tracks.map((track, index) => <div key={track.id}><dt>Track {index + 1}</dt><dd>{track.name}</dd><EntityOriginal row={track} /><dd>{track.kind}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Children: {track.childTrackIds.join(', ') || 'Empty'}</dd><dd>Device chain order: {track.deviceIds.join(', ') || 'Empty'}</dd><dd>Automation lane order: {track.automationLaneIds.join(', ') || 'Empty'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.deviceContext.trackOrder.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured Sampler base source range reset track order">{draft.capture.context.deviceContext.trackOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd><dd>{ownerMap.get(id)?.name}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured recorded WAV sources · {draft.capture.context.sources.length} sources</summary><dl className="variants-meter-scope" aria-label="Captured Sampler source range reset WAV descriptors">
        {draft.capture.context.sources.map(source => <div key={source.assetId}><dt>Recorded source</dt><dd>{source.name}</dd><dd>{source.assetId}</dd><dd>MIME {source.mimeType}</dd><dd>Kind {source.reference.kind}</dd><dd>Revision {source.reference.revision}</dd><dd>Created {source.reference.createdAt}</dd><dd>Creator {source.reference.createdBy}</dd><dd>SHA256 {source.reference.sha256}</dd><dd>Bytes {source.reference.byteLength}</dd><dd>Rate {source.reference.sampleRate}</dd><dd>Channels {source.reference.channels}</dd><dd>Frames {source.reference.durationSamples}</dd></div>)}
      </dl></details>
      <small>Reset removes both saved range bounds so the base uses its whole recorded WAV. Every key-zone range and other setting stays.</small>
      {unavailable && <small role="status" aria-label="Captured Sampler base source range reset availability">{missingDevice ? 'The captured recorded device is absent from this comparison. Cancel to choose another device.' : 'This comparison cannot recapture the complete device, source and owner originals. Compare again before resetting this base source range.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={saveButton} type="button" className="primary" disabled={busy || !draft || unavailable || !validValue} onClick={() => { void save(); }}>Reset variant Sampler base source range proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant Sampler base source range reset draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Sampler base source range reset draft feedback" aria-live="polite">{message}</p>}
  </>;
}
