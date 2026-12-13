import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantDrumLayerBandValid, isHumanVariantDrumLayerBandEditEligible, type HumanVariantRequest } from '../common/human-variants';
import { EntityOriginal, DeviceOriginals } from './VariantRecordedDeviceOriginals';
import { captureVariantDrumLayerBandEditDraft, variantDrumLayerBandEditDraftContext, variantDrumLayerBandEditRequest, type VariantDrumLayerBandEditDraftCapture, type VariantReview } from './variant-dialog-model';

type DrumLayerBandEditRequest = Extract<HumanVariantRequest, { action: 'edit-drum-layer-band' }>;
interface Draft { capture: VariantDrumLayerBandEditDraftCapture; lower: string; upper: string }
const optional = (value: string | undefined) => value === undefined ? 'Not set' : value === '' ? 'Empty' : value;
export function VariantDrumLayerBandEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant Drum Rack velocity band edit proposal draft" summary="Edit variant Drum Rack velocity band"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: DrumLayerBandEditRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState(''), [selectedPadNote, setSelectedPadNote] = useState(''), [selectedLayerIndex, setSelectedLayerIndex] = useState('');
  const lowerField = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) lowerField.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantDrumLayerBandEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context;
  const deviceMap = new Map(originals?.devices.map(device => [device.id, device]) ?? []), ownerMap = new Map(originals?.tracks.map(owner => [owner.id, owner]) ?? []);
  const options = originals?.tracks.flatMap(track => track.deviceIds.flatMap(id => { const device = deviceMap.get(id); return device ? [device] : []; })) ?? [];
  const choice = draft?.capture.device.id ?? (options.some(device => device.id === selectedId) ? selectedId : ''), chosenDevice = options.find(device => device.id === choice);
  const pads = chosenDevice?.drumRack?.pads ?? [], padChoice = draft ? String(draft.capture.padNote) : pads.some(pad => String(pad.note) === selectedPadNote) ? selectedPadNote : '';
  const chosenPad = pads.find(pad => String(pad.note) === padChoice), layers = chosenPad?.velocityLayers ?? [], layerChoice = draft ? String(draft.capture.layerIndex) : layers.some((_layer, index) => String(index) === selectedLayerIndex) ? selectedLayerIndex : '';
  const fresh = useDraftCapture(captureVariantDrumLayerBandEditDraft, review, project, variant, choice, padChoice === '' ? NaN : Number(padChoice), layerChoice === '' ? NaN : Number(layerChoice));
  const lower = draft && draft.lower.trim() !== '' ? Number(draft.lower) : NaN, upper = draft && draft.upper.trim() !== '' ? Number(draft.upper) : NaN;
  const validValue = Boolean(draft && isHumanVariantDrumLayerBandValid(draft.capture.device, draft.capture.padNote, draft.capture.layerIndex, lower, upper));
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh), unchanged = Boolean(draft && draft.capture.layer.lower === lower && draft.capture.layer.upper === upper);
  const missingDevice = unavailable && available.supported && !available.context?.devices.some(device => device.id === choice);
  const missingPad = unavailable && available.supported && !missingDevice && !available.context?.devices.find(device => device.id === choice)?.drumRack?.pads.find(pad => pad.note === draft!.capture.padNote);
  const missingLayer = unavailable && available.supported && !missingDevice && !missingPad && !available.context?.devices.find(device => device.id === choice)?.drumRack?.pads.find(pad => pad.note === draft!.capture.padNote)?.velocityLayers?.[draft!.capture.layerIndex];
  const changed = originalsChanged(draft?.capture, fresh);
  const owner = draft?.capture.context.tracks.find(track => track.id === draft?.capture.device.trackId), master = draft?.capture.context.tracks.find(track => track.id === draft?.capture.context.masterId);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.device.id); setSelectedPadNote(String(fresh.padNote)); setSelectedLayerIndex(String(fresh.layerIndex)); setDraft(previous => ({ capture: fresh, lower: previous ? previous.lower : String(fresh.layer.lower), upper: previous ? previous.upper : String(fresh.layer.upper) })); setMessage('');
    lowerField.current?.focus();
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || unchanged || !validValue) return;
    if (changed) { setMessage('The compared recorded device content, ownership or comparison changed. Reload the originals before editing this Drum Rack velocity band.'); return; }
    let request: DrumLayerBandEditRequest;
    try { request = variantDrumLayerBandEditRequest(draft.capture, project, variant, lower, upper); }
    catch { setMessage('Compare this active variant again and reload the original device before editing its velocity band.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant Drum Rack velocity band edit was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Change both velocity bounds together for one existing recorded Drum Rack pad note and velocity-layer position. Lower is inclusive; upper is exclusive except that 1 is inclusive. Layer source, name, gain and tuning, pad settings, peer layers/pads, parameters and owner chains stay. Compare again after saving; Undo restores the original band.</small>
    <label>Compared variant device for Drum Rack velocity band<select aria-label="Compared variant device for Drum Rack velocity band" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setSelectedPadNote(''); setSelectedLayerIndex(''); setMessage(''); }}>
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
    {chosenDevice && originals && !draft && (!chosenDevice.drumRack?.pads.length || !chosenDevice.drumRack.pads.some(pad => pad.velocityLayers?.some((_layer, index) => isHumanVariantDrumLayerBandEditEligible(originals, chosenDevice, pad.note, index)))) && <small role="status" aria-label="Drum Rack velocity band edit target availability">Choose a recorded configured Drum Rack with velocity layers on its captured audio, instrument, aux or master owner.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant Drum Rack velocity band edit draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant Drum Rack velocity band edit</button>}
      <small>Reload refreshes the selected device, recorded MIDI note and layer position, keeping both entered bounds, including invalid values. Review the new originals after Reload. Cancel to choose another note or layer. Use finite bounds from 0 through 1 with lower below upper and no overlap with another saved layer. Gaps use the pad base source. Compare again after editing.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant Drum Rack velocity band edit draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded device</dt><dd>{draft.capture.device.name}</dd><EntityOriginal row={draft.capture.device} /></div><div><dt>Format</dt><dd>{draft.capture.device.format}</dd></div><div><dt>Built-in kind</dt><dd>{optional(draft.capture.device.builtinKind)}</dd></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><dd>{draft.capture.device.trackId}</dd></div><div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner creator</dt><dd>{owner?.createdBy}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Recorded pad MIDI note</dt><dd>{draft.capture.padNote}</dd></div><div><dt>Pad source asset</dt><dd>{draft.capture.pad.assetId}</dd></div>
        <div><dt>Recorded velocity-layer position</dt><dd>{draft.capture.layerIndex + 1}</dd></div><div><dt>Layer source asset</dt><dd>{draft.capture.layer.assetId}</dd></div>
        <div><dt>Layer name</dt><dd>{optional(draft.capture.layer.name)}</dd></div><div><dt>Layer velocity band</dt><dd>[{draft.capture.layer.lower}, {draft.capture.layer.upper}{draft.capture.layer.upper === 1 ? ']' : ')'}</dd></div>
        <div><dt>Saved layer gain dB</dt><dd>{draft.capture.layer.gainDb === undefined ? 'Not set (0)' : draft.capture.layer.gainDb}</dd></div><div><dt>Saved pad gain dB</dt><dd>{draft.capture.pad.gainDb === undefined ? 'Not set (0)' : draft.capture.pad.gainDb}</dd></div>
        <div><dt>Saved pad tuning semitones</dt><dd>{draft.capture.pad.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.pad.tuneSemitones}</dd></div><div><dt>Saved pad choke group</dt><dd>{draft.capture.pad.chokeGroup === undefined ? 'Not set (off)' : draft.capture.pad.chokeGroup === 0 ? '0 (off)' : draft.capture.pad.chokeGroup}</dd></div><div><dt>Saved velocity layers</dt><dd>{draft.capture.pad.velocityLayers === undefined ? 'Not set (base source)' : draft.capture.pad.velocityLayers.length}</dd></div>
        <div><dt>Saved pads</dt><dd>{draft.capture.device.drumRack!.pads.length}</dd></div><div><dt>Saved layer tuning semitones</dt><dd>{draft.capture.layer.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.layer.tuneSemitones}</dd></div>
        <div><dt>Allowed velocity bounds</dt><dd>0 to 1; lower below upper; no layer overlap</dd></div><div><dt>Original lower velocity</dt><dd>{draft.capture.layer.lower}</dd></div><div><dt>Original upper velocity</dt><dd>{draft.capture.layer.upper}</dd></div>
        <div><dt>Proposed lower velocity</dt><dd>{draft.lower.trim() === '' ? 'Empty' : draft.lower}</dd></div><div><dt>Proposed upper velocity</dt><dd>{draft.upper.trim() === '' ? 'Empty' : draft.upper}</dd></div><div><dt>Proposed velocity band</dt><dd>{validValue ? '[' + lower + ', ' + upper + (upper === 1 ? ']' : ')') : 'Enter a valid velocity band'}</dd></div>
        <div><dt>Original bypass</dt><dd>{draft.capture.device.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Original degraded</dt><dd>{draft.capture.device.degraded ? 'Yes' : 'No'}</dd></div><div><dt>Latency samples</dt><dd>{draft.capture.device.latencySamples}</dd></div><div><dt>Recorded parameters</dt><dd>{Object.keys(draft.capture.device.parameters).length}</dd></div>
        <div><dt>Plugin ID</dt><dd>{optional(draft.capture.device.pluginId)}</dd></div><div><dt>Plugin version</dt><dd>{optional(draft.capture.device.pluginVersion)}</dd></div><div><dt>Plugin fingerprint</dt><dd>{optional(draft.capture.device.pluginHash)}</dd></div><div><dt>Vendor</dt><dd>{optional(draft.capture.device.vendor)}</dd></div><div><dt>Saved state asset</dt><dd>{optional(draft.capture.device.stateAssetId)}</dd></div><div><dt>Preset</dt><dd>{optional(draft.capture.device.presetName)}</dd></div>
        <div><dt>Project master</dt><dd>{master?.name}</dd><dd>{master?.id}</dd></div><div><dt>Master creation</dt><dd>{master?.createdAt}</dd></div><div><dt>Master revision</dt><dd>{master?.revision}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured Drum Rack velocity band edit proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured saved device originals · {draft.capture.context.devices.length} devices</summary><div aria-label="Captured variant Drum Rack velocity band edit content">{draft.capture.context.devices.map((device, index) => <DeviceOriginals key={device.id} device={device} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.tracks.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured variant Drum Rack velocity band edit owners">{draft.capture.context.tracks.map((track, index) => <div key={track.id}><dt>Track {index + 1}</dt><dd>{track.name}</dd><EntityOriginal row={track} /><dd>{track.kind}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Children: {track.childTrackIds.join(', ') || 'Empty'}</dd><dd>Device chain order: {track.deviceIds.join(', ') || 'Empty'}</dd><dd>Automation lane order: {track.automationLaneIds.join(', ') || 'Empty'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.trackOrder.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured Drum Rack velocity band edit track order">{draft.capture.context.trackOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd><dd>{ownerMap.get(id)?.name}</dd></div>)}</dl></details>
      <label>Variant Drum Rack lower velocity<input ref={lowerField} aria-label="Variant Drum Rack lower velocity" type="text" inputMode="decimal" value={draft.lower} disabled={busy} onChange={event => { const lower = event.target.value; setDraft(previous => previous ? { ...previous, lower } : previous); setMessage(''); }} /></label>
      <label>Variant Drum Rack upper velocity<input aria-label="Variant Drum Rack upper velocity" type="text" inputMode="decimal" value={draft.upper} disabled={busy} onChange={event => { const upper = event.target.value; setDraft(previous => previous ? { ...previous, upper } : previous); setMessage(''); }} /></label>
      {!validValue && <small role="status" aria-label="Drum Rack velocity band edit input validity">Enter finite bounds from 0 through 1 with lower below upper and no overlap with another saved layer.</small>}
      {unavailable && <small role="status" aria-label="Captured Drum Rack velocity band edit availability">{missingDevice ? 'The captured recorded device is absent from this comparison. Cancel to choose another device.' : missingPad ? 'The captured recorded pad MIDI note is absent from this comparison. Cancel to choose another note.' : missingLayer ? 'The captured recorded velocity-layer position is absent from this comparison. Cancel to choose another layer.' : 'This comparison cannot recapture the complete device, pad MIDI note, layer position and owner originals. Compare again before editing this velocity band.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || unchanged || !validValue} onClick={() => { void save(); }}>Save variant Drum Rack velocity band proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant Drum Rack velocity band edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Drum Rack velocity band edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
