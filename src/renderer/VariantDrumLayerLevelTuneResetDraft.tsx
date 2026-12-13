import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantDrumLayerLevelTuneResetValid, isHumanVariantDrumLayerLevelTuneResetEligible, type HumanVariantRequest } from '../common/human-variants';
import { EntityOriginal, DeviceOriginals } from './VariantRecordedDeviceOriginals';
import { captureVariantDrumLayerLevelTuneResetDraft, variantDrumLayerLevelTuneResetDraftContext, variantDrumLayerLevelTuneResetRequest, type VariantDrumLayerLevelTuneResetDraftCapture, type VariantReview } from './variant-dialog-model';

type DrumLayerLevelTuneResetRequest = Extract<HumanVariantRequest, { action: 'reset-drum-layer-level-tune' }>;
interface Draft { capture: VariantDrumLayerLevelTuneResetDraftCapture }
const optional = (value: string | undefined) => value === undefined ? 'Not set' : value === '' ? 'Empty' : value;
export function VariantDrumLayerLevelTuneResetDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant Drum Rack velocity-layer level/tuning reset proposal draft" summary="Reset variant Drum Rack velocity-layer level/tuning"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: DrumLayerLevelTuneResetRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState(''), [selectedPadNote, setSelectedPadNote] = useState(''), [selectedLayerIndex, setSelectedLayerIndex] = useState('');
  const saveButton = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) saveButton.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantDrumLayerLevelTuneResetDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context;
  const deviceMap = new Map(originals?.devices.map(device => [device.id, device]) ?? []), ownerMap = new Map(originals?.tracks.map(owner => [owner.id, owner]) ?? []);
  const options = originals?.tracks.flatMap(track => track.deviceIds.flatMap(id => { const device = deviceMap.get(id); return device ? [device] : []; })) ?? [];
  const choice = draft?.capture.device.id ?? (options.some(device => device.id === selectedId) ? selectedId : ''), chosenDevice = options.find(device => device.id === choice);
  const pads = chosenDevice?.drumRack?.pads ?? [], padChoice = draft ? String(draft.capture.padNote) : pads.some(pad => String(pad.note) === selectedPadNote) ? selectedPadNote : '';
  const chosenPad = pads.find(pad => String(pad.note) === padChoice), layers = chosenPad?.velocityLayers ?? [], layerChoice = draft ? String(draft.capture.layerIndex) : layers.some((_layer, index) => String(index) === selectedLayerIndex) ? selectedLayerIndex : '';
  const fresh = useDraftCapture(captureVariantDrumLayerLevelTuneResetDraft, review, project, variant, choice, padChoice === '' ? NaN : Number(padChoice), layerChoice === '' ? NaN : Number(layerChoice));
  const validValue = Boolean(draft && isHumanVariantDrumLayerLevelTuneResetValid(draft.capture.device, draft.capture.padNote, draft.capture.layerIndex));
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const missingDevice = unavailable && available.supported && !available.context?.devices.some(device => device.id === choice);
  const missingPad = unavailable && available.supported && !missingDevice && !available.context?.devices.find(device => device.id === choice)?.drumRack?.pads.find(pad => pad.note === draft!.capture.padNote);
  const missingLayer = unavailable && available.supported && !missingDevice && !missingPad && !available.context?.devices.find(device => device.id === choice)?.drumRack?.pads.find(pad => pad.note === draft!.capture.padNote)?.velocityLayers?.[draft!.capture.layerIndex];
  const changed = originalsChanged(draft?.capture, fresh);
  const owner = draft?.capture.context.tracks.find(track => track.id === draft?.capture.device.trackId), master = draft?.capture.context.tracks.find(track => track.id === draft?.capture.context.masterId);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.device.id); setSelectedPadNote(String(fresh.padNote)); setSelectedLayerIndex(String(fresh.layerIndex)); setDraft({ capture: fresh }); setMessage('');
    saveButton.current?.focus();
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !validValue) return;
    if (changed) { setMessage('The compared recorded device content, ownership or comparison changed. Reload the originals before resetting this Drum Rack layer level and tuning.'); return; }
    let request: DrumLayerLevelTuneResetRequest;
    try { request = variantDrumLayerLevelTuneResetRequest(draft.capture, project, variant); }
    catch { setMessage('Compare this active variant again and reload the original device before resetting its layer level and tuning.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant Drum Rack velocity-layer level/tuning reset was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Clear saved level and tuning for one existing recorded Drum Rack pad note and velocity-layer position. The WAV, name, velocity band, pad settings and peer layers stay. Compare again after resetting; Undo restores both original fields, including explicit zeros.</small>
    <label>Compared variant device for Drum Rack velocity-layer level/tuning reset<select aria-label="Compared variant device for Drum Rack velocity-layer level/tuning reset" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setSelectedPadNote(''); setSelectedLayerIndex(''); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded device.' : available.supported ? 'Compared variant has no recorded devices.' : 'Compare to obtain complete recorded device and owner originals.'}</option>
      {options.map((device, index) => <option key={device.id} value={device.id}>{index + 1}. {ownerMap.get(device.trackId)?.name} · {device.name} · {device.id}</option>)}
    </select></label>
    <label>Compared Drum Rack pad MIDI note<select aria-label="Compared Drum Rack pad MIDI note" value={padChoice} disabled={busy || Boolean(draft) || !pads.length} onChange={event => { setSelectedPadNote(event.target.value); setSelectedLayerIndex(''); setMessage(''); }}>
      <option value="">{pads.length ? 'Choose a recorded pad MIDI note.' : 'Choose a configured Drum Rack with recorded pads.'}</option>
      {pads.map(pad => <option key={pad.note} value={String(pad.note)}>MIDI note {pad.note} · {pad.assetId}</option>)}
    </select></label>
    <label>Compared Drum Rack velocity layer position<select aria-label="Compared Drum Rack velocity layer position" value={layerChoice} disabled={busy || Boolean(draft) || !layers.length} onChange={event => { setSelectedLayerIndex(event.target.value); setMessage(''); }}>
      <option value="">{layers.length ? 'Choose a recorded velocity-layer position.' : 'Choose a recorded pad with velocity layers.'}</option>
      {layers.map((layer, index) => <option key={index} value={String(index)}>Layer {index + 1} · [{layer.lower}, {layer.upper}{layer.upper === 1 ? ']' : ')'} · {layer.name ?? layer.assetId}</option>)}
    </select></label>
    {chosenDevice && originals && !draft && (!chosenDevice.drumRack?.pads.length || !chosenDevice.drumRack.pads.some(pad => pad.velocityLayers?.some((_layer, index) => isHumanVariantDrumLayerLevelTuneResetEligible(originals, chosenDevice, pad.note, index)))) && <small role="status" aria-label="Drum Rack velocity-layer level/tuning reset target availability">Choose a recorded configured Drum Rack with saved layer level or tuning on its captured audio, instrument, aux or master owner.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant Drum Rack velocity-layer level/tuning reset draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant Drum Rack velocity-layer level/tuning reset</button>}
      <small>Reload refreshes the selected device, recorded MIDI note and layer position. Review the saved level and tuning beside the proposed cleared fields. Cancel to choose another note or layer. Compare again after resetting.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant Drum Rack velocity-layer level/tuning reset draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded device</dt><dd>{draft.capture.device.name}</dd><EntityOriginal row={draft.capture.device} /></div><div><dt>Format</dt><dd>{draft.capture.device.format}</dd></div><div><dt>Built-in kind</dt><dd>{optional(draft.capture.device.builtinKind)}</dd></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><dd>{draft.capture.device.trackId}</dd></div><div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner creator</dt><dd>{owner?.createdBy}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Recorded pad MIDI note</dt><dd>{draft.capture.padNote}</dd></div><div><dt>Pad source asset</dt><dd>{draft.capture.pad.assetId}</dd></div>
        <div><dt>Recorded velocity-layer position</dt><dd>{draft.capture.layerIndex + 1}</dd></div><div><dt>Layer source asset</dt><dd>{draft.capture.layer.assetId}</dd></div>
        <div><dt>Layer name</dt><dd>{optional(draft.capture.layer.name)}</dd></div><div><dt>Layer velocity band</dt><dd>[{draft.capture.layer.lower}, {draft.capture.layer.upper}{draft.capture.layer.upper === 1 ? ']' : ')'}</dd></div>
        <div><dt>Original velocity-layer gain dB</dt><dd>{draft.capture.layer.gainDb === undefined ? 'Not set (0)' : draft.capture.layer.gainDb}</dd></div><div><dt>Saved pad gain dB</dt><dd>{draft.capture.pad.gainDb === undefined ? 'Not set (0)' : draft.capture.pad.gainDb}</dd></div>
        <div><dt>Saved pad tuning semitones</dt><dd>{draft.capture.pad.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.pad.tuneSemitones}</dd></div><div><dt>Saved pad choke group</dt><dd>{draft.capture.pad.chokeGroup === undefined ? 'Not set (off)' : draft.capture.pad.chokeGroup === 0 ? '0 (off)' : draft.capture.pad.chokeGroup}</dd></div><div><dt>Saved velocity layers</dt><dd>{draft.capture.pad.velocityLayers === undefined ? 'Not set (base source)' : draft.capture.pad.velocityLayers.length}</dd></div>
        <div><dt>Saved pads</dt><dd>{draft.capture.device.drumRack!.pads.length}</dd></div><div><dt>Original velocity-layer tuning semitones</dt><dd>{draft.capture.layer.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.layer.tuneSemitones}</dd></div><div><dt>Proposed velocity-layer gain dB</dt><dd>Not set (0)</dd></div><div><dt>Proposed velocity-layer tuning semitones</dt><dd>Not set (0)</dd></div><div><dt>Pad plus proposed layer tuning semitones</dt><dd>{draft.capture.pad.tuneSemitones ?? 0}</dd></div>
        <div><dt>Original bypass</dt><dd>{draft.capture.device.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Original degraded</dt><dd>{draft.capture.device.degraded ? 'Yes' : 'No'}</dd></div><div><dt>Latency samples</dt><dd>{draft.capture.device.latencySamples}</dd></div><div><dt>Recorded parameters</dt><dd>{Object.keys(draft.capture.device.parameters).length}</dd></div>
        <div><dt>Plugin ID</dt><dd>{optional(draft.capture.device.pluginId)}</dd></div><div><dt>Plugin version</dt><dd>{optional(draft.capture.device.pluginVersion)}</dd></div><div><dt>Plugin fingerprint</dt><dd>{optional(draft.capture.device.pluginHash)}</dd></div><div><dt>Vendor</dt><dd>{optional(draft.capture.device.vendor)}</dd></div><div><dt>Saved state asset</dt><dd>{optional(draft.capture.device.stateAssetId)}</dd></div><div><dt>Preset</dt><dd>{optional(draft.capture.device.presetName)}</dd></div>
        <div><dt>Project master</dt><dd>{master?.name}</dd><dd>{master?.id}</dd></div><div><dt>Master creation</dt><dd>{master?.createdAt}</dd></div><div><dt>Master revision</dt><dd>{master?.revision}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured Drum Rack velocity-layer level/tuning reset proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured saved device originals · {draft.capture.context.devices.length} devices</summary><div aria-label="Captured variant Drum Rack velocity-layer level/tuning reset content">{draft.capture.context.devices.map((device, index) => <DeviceOriginals key={device.id} device={device} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.tracks.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured variant Drum Rack velocity-layer level/tuning reset owners">{draft.capture.context.tracks.map((track, index) => <div key={track.id}><dt>Track {index + 1}</dt><dd>{track.name}</dd><EntityOriginal row={track} /><dd>{track.kind}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Children: {track.childTrackIds.join(', ') || 'Empty'}</dd><dd>Device chain order: {track.deviceIds.join(', ') || 'Empty'}</dd><dd>Automation lane order: {track.automationLaneIds.join(', ') || 'Empty'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.trackOrder.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured Drum Rack velocity-layer level/tuning reset track order">{draft.capture.context.trackOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd><dd>{ownerMap.get(id)?.name}</dd></div>)}</dl></details>
      {unavailable && <small role="status" aria-label="Captured Drum Rack velocity-layer level/tuning reset availability">{missingDevice ? 'The captured recorded device is absent from this comparison. Cancel to choose another device.' : missingPad ? 'The captured recorded pad MIDI note is absent from this comparison. Cancel to choose another note.' : missingLayer ? 'The captured recorded velocity-layer position is absent from this comparison. Cancel to choose another layer.' : 'This comparison cannot recapture the complete device, pad MIDI note, layer position and owner originals. Compare again before resetting this layer level and tuning.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={saveButton} type="button" className="primary" disabled={busy || !draft || unavailable || !validValue} onClick={() => { void save(); }}>Reset variant Drum Rack velocity-layer level/tuning proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant Drum Rack velocity-layer level/tuning reset draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Drum Rack velocity-layer level/tuning reset draft feedback" aria-live="polite">{message}</p>}
  </>;
}
