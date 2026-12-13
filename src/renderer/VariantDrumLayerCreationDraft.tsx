import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MAX_DRUM_VELOCITY_LAYERS, type AIMuseProject, type Variant } from '@aimuse/core';
import { isHumanVariantDrumLayerCreationValid, isHumanVariantDrumLayerCreationEligible, type HumanVariantDrumLayerOriginal, type HumanVariantDrumSourceOriginal, type HumanVariantRequest } from '../common/human-variants';
import { EntityOriginal, DeviceOriginals } from './VariantRecordedDeviceOriginals';
import { captureVariantDrumLayerCreationDraft, variantDrumLayerCreationDraftContext, variantDrumLayerCreationRequest, type VariantDrumLayerCreationDraftCapture, type VariantReview } from './variant-dialog-model';

type DrumLayerCreationRequest = Extract<HumanVariantRequest, { action: 'create-drum-layer' }>;
interface Draft { capture: VariantDrumLayerCreationDraftCapture; assetId: string; lower: string; upper: string; name: string; gainDb: string; tuneSemitones: string }
const adjustment = (text: string) => text === '' ? undefined : text.trim() ? Number(text) : NaN;
function proposedLayer(draft: Draft): HumanVariantDrumLayerOriginal {
  const gainDb = adjustment(draft.gainDb), tuneSemitones = adjustment(draft.tuneSemitones);
  return { assetId: draft.assetId, lower: draft.lower.trim() ? Number(draft.lower) : NaN, upper: draft.upper.trim() ? Number(draft.upper) : NaN,
    ...(draft.name === '' ? {} : { name: draft.name }), ...(gainDb === undefined ? {} : { gainDb }), ...(tuneSemitones === undefined ? {} : { tuneSemitones }) };
}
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
export function VariantDrumLayerCreationDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant Drum Rack velocity-layer creation proposal draft" summary="Add variant Drum Rack velocity layer"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: DrumLayerCreationRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState(''), [selectedPadNote, setSelectedPadNote] = useState('');
  const sourceChoice = useRef<HTMLSelectElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) sourceChoice.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantDrumLayerCreationDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const sourceContext = draft?.capture.context ?? available.context, originals = sourceContext?.deviceContext;
  const deviceMap = new Map(originals?.devices.map(device => [device.id, device]) ?? []), ownerMap = new Map(originals?.tracks.map(owner => [owner.id, owner]) ?? []);
  const options = originals?.tracks.flatMap(track => track.deviceIds.flatMap(id => { const device = deviceMap.get(id); return device ? [device] : []; })) ?? [];
  const choice = draft?.capture.device.id ?? (options.some(device => device.id === selectedId) ? selectedId : ''), chosenDevice = options.find(device => device.id === choice);
  const pads = chosenDevice?.drumRack?.pads ?? [], padChoice = draft ? String(draft.capture.padNote) : pads.some(pad => String(pad.note) === selectedPadNote) ? selectedPadNote : '';
  const fresh = useDraftCapture(captureVariantDrumLayerCreationDraft, review, project, variant, choice, padChoice === '' ? NaN : Number(padChoice));
  const validValue = Boolean(draft && isHumanVariantDrumLayerCreationValid(draft.capture.context, draft.capture.device, draft.capture.padNote, proposedLayer(draft)));
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const missingDevice = unavailable && available.supported && !available.context?.deviceContext.devices.some(device => device.id === choice);
  const missingPad = unavailable && available.supported && !missingDevice && !available.context?.deviceContext.devices.find(device => device.id === choice)?.drumRack?.pads.find(pad => pad.note === draft!.capture.padNote);
  const changed = originalsChanged(draft?.capture, fresh);
  const owner = draft?.capture.context.deviceContext.tracks.find(track => track.id === draft?.capture.device.trackId), master = draft?.capture.context.deviceContext.tracks.find(track => track.id === draft?.capture.context.deviceContext.masterId);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.device.id); setSelectedPadNote(String(fresh.padNote)); setDraft({ capture: fresh, assetId: draft && fresh.context.sources.some(source => source.assetId === draft.assetId) ? draft.assetId : '', lower: draft?.lower ?? '', upper: draft?.upper ?? '', name: draft?.name ?? '', gainDb: draft?.gainDb ?? '', tuneSemitones: draft?.tuneSemitones ?? '' }); setMessage('');
    sourceChoice.current?.focus();
  };
  const copySavedLayer = (index: number) => {
    if (busy || pending.current || !draft || unavailable || changed) return;
    const layer = draft.capture.pad.velocityLayers?.[index];
    if (!layer || !draft.capture.context.sources.some(source => source.assetId === layer.assetId)) return;
    setDraft({ ...draft, assetId: layer.assetId, lower: '', upper: '', name: layer.name ?? '',
      gainDb: layer.gainDb === undefined ? '' : String(layer.gainDb), tuneSemitones: layer.tuneSemitones === undefined ? '' : String(layer.tuneSemitones) });
    setMessage('Copied saved layer ' + (index + 1) + ' settings. Choose fresh unused lower and upper velocity bounds.');
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !validValue) return;
    if (changed) { setMessage('The compared recorded device content, WAV catalog, ownership or comparison changed. Reload the originals before changing this Drum Rack new velocity layer.'); return; }
    let request: DrumLayerCreationRequest;
    try { request = variantDrumLayerCreationRequest(draft.capture, project, variant, proposedLayer(draft)); }
    catch { setMessage('Compare this active variant again and reload the original device before changing its selected new velocity layer.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant Drum Rack velocity-layer creation was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Append one velocity layer to a recorded pad using an existing project WAV. Choose a finite unused band from 0 to 1. Existing layers, pad base WAV, settings and saved order stay. At most 8 layers fit; pad plus layer tuning must stay within ±48 semitones. Compare again after saving; Undo restores the saved layer array.</small>
    <label>Compared variant device for Drum Rack velocity-layer creation<select aria-label="Compared variant device for Drum Rack velocity-layer creation" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setSelectedPadNote(''); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded device.' : available.supported ? 'Compared variant has no recorded devices.' : 'Compare to obtain complete recorded device and owner originals.'}</option>
      {options.map((device, index) => <option key={device.id} value={device.id}>{index + 1}. {ownerMap.get(device.trackId)?.name} · {device.name} · {device.id}</option>)}
    </select></label>
    <label>Compared Drum Rack pad MIDI note<select aria-label="Compared Drum Rack pad MIDI note" value={padChoice} disabled={busy || Boolean(draft) || !pads.length} onChange={event => { setSelectedPadNote(event.target.value); setMessage(''); }}>
      <option value="">{pads.length ? 'Choose a recorded pad MIDI note.' : 'Choose a configured Drum Rack with recorded pads.'}</option>
      {pads.map(pad => <option key={pad.note} value={String(pad.note)}>MIDI note {pad.note} · {pad.assetId}</option>)}
    </select></label>
    {chosenDevice && originals && !draft && padChoice !== '' && !isHumanVariantDrumLayerCreationEligible(sourceContext!, chosenDevice, Number(padChoice)) && <small role="status" aria-label="Drum Rack velocity-layer creation target availability">{(pads.find(pad => String(pad.note) === padChoice)?.velocityLayers?.length ?? 0) >= MAX_DRUM_VELOCITY_LAYERS ? 'This recorded pad already has 8 saved velocity layers. Choose another pad or remove a layer first.' : sourceContext?.sources.length === 0 ? 'This comparison has no available captured project WAVs.' : 'Choose a recorded configured Drum Rack pad with room for a new layer on its audio, instrument, aux or master owner.'}</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant Drum Rack velocity-layer creation draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant Drum Rack velocity-layer creation</button>}
      <small>Reload refreshes the device, recorded MIDI note and WAV catalog. It keeps a proposed WAV only while that source remains available and retains the band and optional field drafts. Review all saved originals and the new layer. Cancel to choose another note.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant Drum Rack velocity-layer creation draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded device</dt><dd>{draft.capture.device.name}</dd><EntityOriginal row={draft.capture.device} /></div><div><dt>Format</dt><dd>{draft.capture.device.format}</dd></div><div><dt>Built-in kind</dt><dd>{optional(draft.capture.device.builtinKind)}</dd></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><dd>{draft.capture.device.trackId}</dd></div><div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner creator</dt><dd>{owner?.createdBy}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Recorded pad MIDI note</dt><dd>{draft.capture.padNote}</dd></div><div><dt>Pad source asset</dt><dd>{draft.capture.pad.assetId}</dd></div>
        <div><dt>Saved pad gain dB</dt><dd>{draft.capture.pad.gainDb === undefined ? 'Not set (0)' : draft.capture.pad.gainDb}</dd></div>
        <div><dt>Saved pad tuning semitones</dt><dd>{draft.capture.pad.tuneSemitones === undefined ? 'Not set (0)' : draft.capture.pad.tuneSemitones}</dd></div><div><dt>Saved pad choke group</dt><dd>{draft.capture.pad.chokeGroup === undefined ? 'Not set (off)' : draft.capture.pad.chokeGroup === 0 ? '0 (off)' : draft.capture.pad.chokeGroup}</dd></div><div><dt>Saved velocity layers</dt><dd>{draft.capture.pad.velocityLayers === undefined ? 'Not set (base source)' : draft.capture.pad.velocityLayers.length}</dd></div>
        <div><dt>Saved pads</dt><dd>{draft.capture.device.drumRack!.pads.length}</dd></div><div><dt>New saved layer position</dt><dd>{(draft.capture.pad.velocityLayers?.length ?? 0) + 1}</dd></div><div><dt>Proposed layer source</dt><dd>{draft.assetId || 'Choose a captured WAV'}</dd></div><div><dt>Proposed velocity lower</dt><dd>{draft.lower || 'Choose an unused band'}</dd></div><div><dt>Proposed velocity upper</dt><dd>{draft.upper || 'Choose an unused band'}</dd></div><div><dt>Proposed layer name</dt><dd>{draft.name || 'Not set'}</dd></div><div><dt>Proposed layer gain dB</dt><dd>{draft.gainDb === '' ? 'Not set (0)' : draft.gainDb}</dd></div><div><dt>Proposed layer tuning semitones</dt><dd>{draft.tuneSemitones === '' ? 'Not set (0)' : draft.tuneSemitones}</dd></div><div><dt>After adding</dt><dd>Existing layers, base WAV, pad settings, saved order and source assets retained</dd></div>
        <div><dt>Original bypass</dt><dd>{draft.capture.device.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Original degraded</dt><dd>{draft.capture.device.degraded ? 'Yes' : 'No'}</dd></div><div><dt>Latency samples</dt><dd>{draft.capture.device.latencySamples}</dd></div><div><dt>Recorded parameters</dt><dd>{Object.keys(draft.capture.device.parameters).length}</dd></div>
        <div><dt>Plugin ID</dt><dd>{optional(draft.capture.device.pluginId)}</dd></div><div><dt>Plugin version</dt><dd>{optional(draft.capture.device.pluginVersion)}</dd></div><div><dt>Plugin fingerprint</dt><dd>{optional(draft.capture.device.pluginHash)}</dd></div><div><dt>Vendor</dt><dd>{optional(draft.capture.device.vendor)}</dd></div><div><dt>Saved state asset</dt><dd>{optional(draft.capture.device.stateAssetId)}</dd></div><div><dt>Preset</dt><dd>{optional(draft.capture.device.presetName)}</dd></div>
        <div><dt>Project master</dt><dd>{master?.name}</dd><dd>{master?.id}</dd></div><div><dt>Master creation</dt><dd>{master?.createdAt}</dd></div><div><dt>Master revision</dt><dd>{master?.revision}</dd></div>
      </dl>
      <label>Existing WAV for new velocity layer<select ref={sourceChoice} aria-label="Existing WAV for new velocity layer" value={draft.assetId} disabled={busy || unavailable} onChange={event => { setDraft({ ...draft, assetId: event.target.value }); setMessage(''); }}>
        <option value="">Choose a captured project WAV.</option>
        {draft.capture.context.sources.map((source, index) => <option key={source.assetId} value={source.assetId}>{index + 1}. {source.name} · {source.assetId}{source.assetId === draft.capture.pad.assetId ? ' · Pad base' : ''}</option>)}
      </select></label>
      {Boolean(draft.capture.pad.velocityLayers?.length) && <details className="variants-text-detail">
        <summary>Copy settings from a captured saved layer · {draft.capture.pad.velocityLayers!.length} layers</summary>
        <small>Copy a saved layer's WAV, optional name, gain and tuning into this new draft. Both velocity bounds are cleared; choose a fresh unused band before saving.</small>
        <div aria-label="Captured saved velocity-layer copy choices">{draft.capture.pad.velocityLayers!.map((layer, index) => {
          const source = draft.capture.context.sources.find(source => source.assetId === layer.assetId);
          return <div key={index}>
            <button type="button" aria-label={'Copy saved Drum Rack layer ' + (index + 1) + ' settings to new layer'} disabled={busy || unavailable || changed || !source} onClick={() => copySavedLayer(index)}>Copy layer {index + 1}: {layer.name ?? layer.assetId}</button>
            <small>Saved band {layer.lower} to {layer.upper} · {source ? source.name : 'Saved WAV is outside the captured available choices.'}</small>
          </div>;
        })}</div>
        {changed && <small>Reload the compared originals before copying saved layer settings.</small>}
      </details>}
      <div aria-label="Proposed new Drum Rack layer settings">
        <label>Lower velocity<input aria-label="New Drum Rack layer lower velocity" type="number" min={0} max={1} step="any" value={draft.lower} disabled={busy || unavailable} onChange={event => { setDraft({ ...draft, lower: event.target.value }); setMessage(''); }} /></label>
        <label>Upper velocity<input aria-label="New Drum Rack layer upper velocity" type="number" min={0} max={1} step="any" value={draft.upper} disabled={busy || unavailable} onChange={event => { setDraft({ ...draft, upper: event.target.value }); setMessage(''); }} /></label>
        <label>Optional name<input aria-label="New Drum Rack layer name" maxLength={80} value={draft.name} disabled={busy || unavailable} onChange={event => { setDraft({ ...draft, name: event.target.value }); setMessage(''); }} /></label>
        <label>Optional gain dB<input aria-label="New Drum Rack layer gain dB" type="number" min={-48} max={12} step="any" placeholder="0" value={draft.gainDb} disabled={busy || unavailable} onChange={event => { setDraft({ ...draft, gainDb: event.target.value }); setMessage(''); }} /></label>
        <label>Optional tuning semitones<input aria-label="New Drum Rack layer tuning semitones" type="number" min={-48} max={48} step="any" placeholder="0" value={draft.tuneSemitones} disabled={busy || unavailable} onChange={event => { setDraft({ ...draft, tuneSemitones: event.target.value }); setMessage(''); }} /></label>
      </div>
      <small>Bounds include their lower value and exclude their upper value; an upper value of 1 includes 1. Gaps use the pad base WAV. Blank name stays absent; blank gain and tuning keep implicit 0. Existing bands stay in their saved order.</small>
      {draft.capture.context.sources.find(source => source.assetId === draft.capture.pad.assetId) ? <div aria-label="Retained captured pad base WAV"><strong>Retained pad base WAV</strong><SourceOriginal source={draft.capture.context.sources.find(source => source.assetId === draft.capture.pad.assetId)!} /></div> : <small>The retained pad base reference is outside the captured WAV choices.</small>}
      {draft.capture.context.sources.find(source => source.assetId === draft.assetId) && <div aria-label="Proposed captured new layer WAV"><strong>New layer WAV</strong><SourceOriginal source={draft.capture.context.sources.find(source => source.assetId === draft.assetId)!} /></div>}
      <details className="variants-text-detail"><summary>Captured existing WAV originals · {draft.capture.context.sources.length} sources</summary><div aria-label="Captured variant Drum Rack velocity-layer creation sources">{draft.capture.context.sources.map((source, index) => <div key={source.assetId}><small>Source {index + 1}</small><SourceOriginal source={source} /></div>)}</div></details>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured Drum Rack velocity-layer creation proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured saved device originals · {draft.capture.context.deviceContext.devices.length} devices</summary><div aria-label="Captured variant Drum Rack velocity-layer creation content">{draft.capture.context.deviceContext.devices.map((device, index) => <DeviceOriginals key={device.id} device={device} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.deviceContext.tracks.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured variant Drum Rack velocity-layer creation owners">{draft.capture.context.deviceContext.tracks.map((track, index) => <div key={track.id}><dt>Track {index + 1}</dt><dd>{track.name}</dd><EntityOriginal row={track} /><dd>{track.kind}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Children: {track.childTrackIds.join(', ') || 'Empty'}</dd><dd>Device chain order: {track.deviceIds.join(', ') || 'Empty'}</dd><dd>Automation lane order: {track.automationLaneIds.join(', ') || 'Empty'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.deviceContext.trackOrder.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured Drum Rack velocity-layer creation track order">{draft.capture.context.deviceContext.trackOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd><dd>{ownerMap.get(id)?.name}</dd></div>)}</dl></details>
      {unavailable && <small role="status" aria-label="Captured Drum Rack velocity-layer creation availability">{missingDevice ? 'The captured recorded device is absent from this comparison. Cancel to choose another device.' : missingPad ? 'The captured recorded pad MIDI note is absent from this comparison. Cancel to choose another note.' : 'This comparison cannot recapture a pad with room for a new layer and available WAV choices. Compare again before adding this velocity layer.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || !validValue} onClick={() => { void save(); }}>Save variant Drum Rack new velocity-layer proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant Drum Rack velocity-layer creation draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Drum Rack velocity-layer creation draft feedback" aria-live="polite">{message}</p>}
  </>;
}
