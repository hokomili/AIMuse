import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantDrumLayerSourceValid, isHumanVariantDrumLayerSourceEditEligible, type HumanVariantDrumSourceOriginal, type HumanVariantRequest } from '../common/human-variants';
import { EntityOriginal, DeviceOriginals } from './VariantRecordedDeviceOriginals';
import { captureVariantDrumLayerSourceEditDraft, variantDrumLayerSourceEditDraftContext, variantDrumLayerSourceEditRequest, type VariantDrumLayerSourceEditDraftCapture, type VariantReview } from './variant-dialog-model';

type DrumLayerSourceEditRequest = Extract<HumanVariantRequest, { action: 'edit-drum-layer-source' }>;
interface Draft { capture: VariantDrumLayerSourceEditDraftCapture; assetId: string }
const optional = (value: string | undefined) => value === undefined ? 'Not set' : value === '' ? 'Empty' : value;
function SourceOriginal({ source }: { source: HumanVariantDrumSourceOriginal }) {
  const reference = source.reference;
  return <dl className="variants-meter-scope">
    <div><dt>Source asset</dt><dd>{source.assetId}</dd></div><div><dt>Source name</dt><dd>{source.name}</dd></div><div><dt>MIME type</dt><dd>{source.mimeType}</dd></div>
    <div><dt>Source revision</dt><dd>{reference.revision}</dd></div><div><dt>Source kind</dt><dd>{reference.kind}</dd></div><div><dt>Source creation</dt><dd>{reference.createdAt}</dd></div><div><dt>Source creator</dt><dd>{reference.createdBy}</dd></div>
    <div><dt>SHA-256</dt><dd>{reference.sha256}</dd></div><div><dt>Bytes</dt><dd>{reference.byteLength}</dd></div>
    <div><dt>Sample rate</dt><dd>{reference.sampleRate ?? 'Not set'}</dd></div><div><dt>Channels</dt><dd>{reference.channels ?? 'Not set'}</dd></div><div><dt>Duration samples</dt><dd>{reference.durationSamples ?? 'Not set'}</dd></div>
  </dl>;
}
export function VariantDrumLayerSourceEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant Drum Rack velocity-layer WAV selection proposal draft" summary="Select variant Drum Rack velocity-layer WAV"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: DrumLayerSourceEditRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState(''), [selectedPadNote, setSelectedPadNote] = useState(''), [selectedLayerIndex, setSelectedLayerIndex] = useState('');
  const sourceChoice = useRef<HTMLSelectElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) sourceChoice.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantDrumLayerSourceEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const sourceContext = draft?.capture.context ?? available.context, originals = sourceContext?.deviceContext;
  const deviceMap = new Map(originals?.devices.map(device => [device.id, device]) ?? []), ownerMap = new Map(originals?.tracks.map(owner => [owner.id, owner]) ?? []);
  const options = originals?.tracks.flatMap(track => track.deviceIds.flatMap(id => { const device = deviceMap.get(id); return device ? [device] : []; })) ?? [];
  const choice = draft?.capture.device.id ?? (options.some(device => device.id === selectedId) ? selectedId : ''), chosenDevice = options.find(device => device.id === choice);
  const pads = chosenDevice?.drumRack?.pads ?? [], padChoice = draft ? String(draft.capture.padNote) : pads.some(pad => String(pad.note) === selectedPadNote) ? selectedPadNote : '';
  const layers = pads.find(pad => String(pad.note) === padChoice)?.velocityLayers ?? [], layerChoice = draft ? String(draft.capture.layerIndex) : layers.some((_, index) => String(index) === selectedLayerIndex) ? selectedLayerIndex : '';
  const fresh = useDraftCapture(captureVariantDrumLayerSourceEditDraft, review, project, variant, choice, padChoice === '' ? NaN : Number(padChoice), layerChoice === '' ? NaN : Number(layerChoice));
  const validValue = Boolean(draft && isHumanVariantDrumLayerSourceValid(draft.capture.context, draft.capture.device, draft.capture.padNote, draft.capture.layerIndex, draft.assetId));
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const missingDevice = unavailable && available.supported && !available.context?.deviceContext.devices.some(device => device.id === choice);
  const missingPad = unavailable && available.supported && !missingDevice && !available.context?.deviceContext.devices.find(device => device.id === choice)?.drumRack?.pads.find(pad => pad.note === draft!.capture.padNote);
  const missingLayer = unavailable && available.supported && !missingDevice && !missingPad && !available.context?.deviceContext.devices.find(device => device.id === choice)?.drumRack?.pads.find(pad => pad.note === draft!.capture.padNote)?.velocityLayers?.[draft!.capture.layerIndex];
  const changed = originalsChanged(draft?.capture, fresh);
  const owner = draft?.capture.context.deviceContext.tracks.find(track => track.id === draft?.capture.device.trackId), master = draft?.capture.context.deviceContext.tracks.find(track => track.id === draft?.capture.context.deviceContext.masterId);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.device.id); setSelectedPadNote(String(fresh.padNote)); setSelectedLayerIndex(String(fresh.layerIndex)); setDraft({ capture: fresh, assetId: draft && fresh.context.sources.some(source => source.assetId === draft.assetId) ? draft.assetId : '' }); setMessage('');
    sourceChoice.current?.focus();
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !validValue) return;
    if (changed) { setMessage('The compared recorded device content, WAV catalog, ownership or comparison changed. Reload the originals before changing this Drum Rack velocity-layer WAV.'); return; }
    let request: DrumLayerSourceEditRequest;
    try { request = variantDrumLayerSourceEditRequest(draft.capture, project, variant, draft.assetId); }
    catch { setMessage('Compare this active variant again and reload the original device before changing its selected velocity-layer WAV.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant Drum Rack velocity-layer WAV selection was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Select a different existing project WAV for one saved velocity-layer position. Its velocity band, name, gain and tuning stay. The pad base WAV, pad settings, other layers and saved order stay. Compare again after saving; Undo restores the previous layer source.</small>
    <label>Compared variant device for Drum Rack velocity-layer WAV selection<select aria-label="Compared variant device for Drum Rack velocity-layer WAV selection" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setSelectedPadNote(''); setSelectedLayerIndex(''); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded device.' : available.supported ? 'Compared variant has no recorded devices.' : 'Compare to obtain complete recorded device and owner originals.'}</option>
      {options.map((device, index) => <option key={device.id} value={device.id}>{index + 1}. {ownerMap.get(device.trackId)?.name} · {device.name} · {device.id}</option>)}
    </select></label>
    <label>Compared Drum Rack pad MIDI note<select aria-label="Compared Drum Rack pad MIDI note" value={padChoice} disabled={busy || Boolean(draft) || !pads.length} onChange={event => { setSelectedPadNote(event.target.value); setSelectedLayerIndex(''); setMessage(''); }}>
      <option value="">{pads.length ? 'Choose a recorded pad MIDI note.' : 'Choose a configured Drum Rack with recorded pads.'}</option>
      {pads.map(pad => <option key={pad.note} value={String(pad.note)}>MIDI note {pad.note} · {pad.assetId}</option>)}
    </select></label>
    <label>Compared Drum Rack saved velocity-layer position<select aria-label="Compared Drum Rack saved velocity-layer position" value={layerChoice} disabled={busy || Boolean(draft) || !layers.length} onChange={event => { setSelectedLayerIndex(event.target.value); setMessage(''); }}>
      <option value="">{layers.length ? 'Choose an existing saved layer position.' : 'Choose a recorded pad with saved velocity layers.'}</option>
      {layers.map((layer, index) => <option key={index} value={String(index)}>Saved layer {index + 1} · {layer.lower}–{layer.upper} · {layer.name ?? 'No name'} · {layer.assetId}</option>)}
    </select></label>
    {chosenDevice && originals && !draft && !layers.some((_, index) => isHumanVariantDrumLayerSourceEditEligible(sourceContext!, chosenDevice, Number(padChoice), index)) && <small role="status" aria-label="Drum Rack velocity-layer WAV selection target availability">Choose a saved velocity-layer position with an available captured WAV on its audio, instrument, aux or master owner.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant Drum Rack velocity-layer WAV selection draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant Drum Rack velocity-layer WAV selection</button>}
      <small>Reload refreshes the device, recorded MIDI note, same saved layer position and WAV catalog. It keeps a proposed choice only while that source remains available. Review the saved and proposed source references. Cancel to choose another note or layer position.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant Drum Rack velocity-layer WAV selection draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded device</dt><dd>{draft.capture.device.name}</dd><EntityOriginal row={draft.capture.device} /></div><div><dt>Format</dt><dd>{draft.capture.device.format}</dd></div><div><dt>Built-in kind</dt><dd>{optional(draft.capture.device.builtinKind)}</dd></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><dd>{draft.capture.device.trackId}</dd></div><div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner creator</dt><dd>{owner?.createdBy}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Recorded pad MIDI note</dt><dd>{draft.capture.padNote}</dd></div><div><dt>Pad source asset</dt><dd>{draft.capture.pad.assetId}</dd></div>
        <div><dt>Saved pad gain dB</dt><dd>{draft.capture.pad.gainDb === undefined ? 'Not set (0)' : draft.capture.pad.gainDb}</dd></div>
        <div><dt>Saved pad tuning semitones</dt><dd>{draft.capture.pad.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.pad.tuneSemitones}</dd></div><div><dt>Saved pad choke group</dt><dd>{draft.capture.pad.chokeGroup === undefined ? 'Not set (off)' : draft.capture.pad.chokeGroup === 0 ? '0 (off)' : draft.capture.pad.chokeGroup}</dd></div><div><dt>Saved velocity layers</dt><dd>{draft.capture.pad.velocityLayers === undefined ? 'Not set (base source)' : draft.capture.pad.velocityLayers.length}</dd></div>
        <div><dt>Saved layer position</dt><dd>{draft.capture.layerIndex + 1}</dd></div><div><dt>Saved layer index</dt><dd>{draft.capture.layerIndex}</dd></div><div><dt>Layer source asset</dt><dd>{draft.capture.layer.assetId}</dd></div><div><dt>Saved layer name</dt><dd>{optional(draft.capture.layer.name)}</dd></div>
        <div><dt>Saved velocity lower</dt><dd>{draft.capture.layer.lower}</dd></div><div><dt>Saved velocity upper</dt><dd>{draft.capture.layer.upper}</dd></div><div><dt>Saved layer gain dB</dt><dd>{draft.capture.layer.gainDb === undefined ? 'Not set (0)' : draft.capture.layer.gainDb}</dd></div><div><dt>Saved layer tuning semitones</dt><dd>{draft.capture.layer.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.layer.tuneSemitones}</dd></div>
        <div><dt>Saved pads</dt><dd>{draft.capture.device.drumRack!.pads.length}</dd></div><div><dt>Proposed layer source</dt><dd>{draft.assetId || 'Choose a different captured WAV'}</dd></div><div><dt>After selection</dt><dd>Layer band, name, gain, tuning, pad base WAV, other settings, saved order and source assets retained</dd></div>
        <div><dt>Original bypass</dt><dd>{draft.capture.device.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Original degraded</dt><dd>{draft.capture.device.degraded ? 'Yes' : 'No'}</dd></div><div><dt>Latency samples</dt><dd>{draft.capture.device.latencySamples}</dd></div><div><dt>Recorded parameters</dt><dd>{Object.keys(draft.capture.device.parameters).length}</dd></div>
        <div><dt>Plugin ID</dt><dd>{optional(draft.capture.device.pluginId)}</dd></div><div><dt>Plugin version</dt><dd>{optional(draft.capture.device.pluginVersion)}</dd></div><div><dt>Plugin fingerprint</dt><dd>{optional(draft.capture.device.pluginHash)}</dd></div><div><dt>Vendor</dt><dd>{optional(draft.capture.device.vendor)}</dd></div><div><dt>Saved state asset</dt><dd>{optional(draft.capture.device.stateAssetId)}</dd></div><div><dt>Preset</dt><dd>{optional(draft.capture.device.presetName)}</dd></div>
        <div><dt>Project master</dt><dd>{master?.name}</dd><dd>{master?.id}</dd></div><div><dt>Master creation</dt><dd>{master?.createdAt}</dd></div><div><dt>Master revision</dt><dd>{master?.revision}</dd></div>
      </dl>
      <label>Proposed existing velocity-layer WAV<select ref={sourceChoice} aria-label="Proposed existing velocity-layer WAV" value={draft.assetId} disabled={busy || unavailable} onChange={event => { setDraft({ ...draft, assetId: event.target.value }); setMessage(''); }}>
        <option value="">Choose a different captured project WAV.</option>
        {draft.capture.context.sources.map((source, index) => <option key={source.assetId} value={source.assetId}>{index + 1}. {source.name} · {source.assetId}{source.assetId === draft.capture.layer.assetId ? ' · Current layer' : ''}</option>)}
      </select></label>
      <div aria-label="Current captured velocity-layer WAV"><strong>Current layer WAV</strong><SourceOriginal source={draft.capture.context.sources.find(source => source.assetId === draft.capture.layer.assetId)!} /></div>
      {draft.capture.context.sources.find(source => source.assetId === draft.assetId) && <div aria-label="Proposed captured velocity-layer WAV"><strong>Proposed layer WAV</strong><SourceOriginal source={draft.capture.context.sources.find(source => source.assetId === draft.assetId)!} /></div>}
      <details className="variants-text-detail"><summary>Captured existing WAV originals · {draft.capture.context.sources.length} sources</summary><div aria-label="Captured variant Drum Rack velocity-layer WAV selection sources">{draft.capture.context.sources.map((source, index) => <div key={source.assetId}><small>Source {index + 1}</small><SourceOriginal source={source} /></div>)}</div></details>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured Drum Rack velocity-layer WAV selection proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured saved device originals · {draft.capture.context.deviceContext.devices.length} devices</summary><div aria-label="Captured variant Drum Rack velocity-layer WAV selection content">{draft.capture.context.deviceContext.devices.map((device, index) => <DeviceOriginals key={device.id} device={device} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.deviceContext.tracks.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured variant Drum Rack velocity-layer WAV selection owners">{draft.capture.context.deviceContext.tracks.map((track, index) => <div key={track.id}><dt>Track {index + 1}</dt><dd>{track.name}</dd><EntityOriginal row={track} /><dd>{track.kind}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Children: {track.childTrackIds.join(', ') || 'Empty'}</dd><dd>Device chain order: {track.deviceIds.join(', ') || 'Empty'}</dd><dd>Automation lane order: {track.automationLaneIds.join(', ') || 'Empty'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.deviceContext.trackOrder.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured Drum Rack velocity-layer WAV selection track order">{draft.capture.context.deviceContext.trackOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd><dd>{ownerMap.get(id)?.name}</dd></div>)}</dl></details>
      {unavailable && <small role="status" aria-label="Captured Drum Rack velocity-layer WAV selection availability">{missingDevice ? 'The captured recorded device is absent from this comparison. Cancel to choose another device.' : missingPad ? 'The captured recorded pad MIDI note is absent from this comparison. Cancel to choose another note.' : missingLayer ? 'The captured saved velocity-layer position is absent from this comparison. Cancel to choose another layer position.' : 'This comparison cannot recapture the complete device, pad MIDI note, saved layer position and owner originals. Compare again before changing this velocity-layer WAV.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || !validValue} onClick={() => { void save(); }}>Save variant Drum Rack velocity-layer WAV proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant Drum Rack velocity-layer WAV selection draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Drum Rack velocity-layer WAV selection draft feedback" aria-live="polite">{message}</p>}
  </>;
}
