import { useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantDeviceBypassEditContext, HumanVariantDeviceOriginal, HumanVariantDrumLayerOriginal, HumanVariantRequest } from '../common/human-variants';
import { EntityOriginal, DeviceOriginals } from './VariantRecordedDeviceOriginals';
import { variantDeviceBypassEditDraftContext, type VariantReview } from './variant-dialog-model';
import { optionalText } from './variant-draft-values';
import { captureDrumLayerDraft, drumLayerEditRequest, type DrumLayerDraftAction, type DrumLayerDraftCapture } from './variant-drum-rack-drafts';

// One shared editor for the property edits of a recorded Drum Rack velocity layer. Each DrumLayerEditor in
// variant-drum-rack-editors.tsx replaces one copied component; the markup, checks and messages are unchanged.

type Layer = HumanVariantDrumLayerOriginal;
/** The draft as each copied editor kept it: the capture, and the typed value under that editor's own field name. */
export interface DrumLayerDraftState { capture: DrumLayerDraftCapture; [field: string]: any }
/** What an editor's scope rows and input see. */
export interface DrumLayerDraftView {
  draft: DrumLayerDraftState; busy: boolean; validValue: boolean;
  /** The typed value as the editor reads it: a number for an editor typed as a number (NaN when blank or not a number), else the text. */
  value: any;
  field: RefObject<any>; setDraft: Dispatch<SetStateAction<DrumLayerDraftState | undefined>>; setMessage(message: string): void;
}
export interface DrumLayerEditor {
  action: DrumLayerDraftAction;
  /** Names the property in the headings, buttons, labels and messages. */
  noun: string;
  help: string;
  reloadHelp: string;
  /** The draft field holding the typed value. */
  field: string;
  /** The value is typed as text and read with Number, a blank draft reading as NaN. */
  numeric?: boolean;
  /** What a new draft starts from. Reload keeps the entered value. */
  initial(layer: Layer): string;
  /** The recorded value a proposal must differ from. */
  original(layer: Layer): unknown;
  /** Whether the value keeps the captured layer within the canonical limits. */
  valid(capture: DrumLayerDraftCapture, value: any): boolean;
  /** Whether a recorded velocity layer on its owner can be edited. */
  eligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, padNote: number, layerIndex: number): boolean;
  scope(view: DrumLayerDraftView): ReactNode;
  input(view: DrumLayerDraftView): ReactNode;
}
function wordingOf(editor: DrumLayerEditor) {
  const noun = editor.noun;
  return {
    title: `Variant Drum Rack velocity-layer ${noun} edit proposal draft`,
    summary: `Edit variant Drum Rack velocity-layer ${noun}`,
    choice: `Compared variant device for Drum Rack velocity-layer ${noun}`,
    target: `Drum Rack velocity-layer ${noun} edit target availability`,
    begin: `Begin variant Drum Rack velocity-layer ${noun} edit draft`,
    reload: `Reload compared variant Drum Rack velocity-layer ${noun} edit`,
    scope: `Variant Drum Rack velocity-layer ${noun} edit draft scope`,
    frames: `Captured Drum Rack velocity-layer ${noun} edit proposal frames`,
    content: `Captured variant Drum Rack velocity-layer ${noun} edit content`,
    owners: `Captured variant Drum Rack velocity-layer ${noun} edit owners`,
    trackOrder: `Captured Drum Rack velocity-layer ${noun} edit track order`,
    availability: `Captured Drum Rack velocity-layer ${noun} edit availability`,
    save: `Save variant Drum Rack velocity-layer ${noun} proposal`,
    cancel: `Cancel variant Drum Rack velocity-layer ${noun} edit draft`,
    feedback: `Drum Rack velocity-layer ${noun} edit draft feedback`,
    changedMessage: `The compared recorded device content, ownership or comparison changed. Reload the originals before editing this Drum Rack velocity-layer ${noun}.`,
    stale: `Compare this active variant again and reload the original device before editing its velocity-layer ${noun}.`,
    unconfirmed: `Variant Drum Rack velocity-layer ${noun} edit was not confirmed. Compare again before drafting another proposal.`,
    unavailableMessage: `This comparison cannot recapture the complete device, pad MIDI note, layer position and owner originals. Compare again before editing this velocity-layer ${noun}.`,
  };
}
/** Edits one property of one recorded Drum Rack velocity layer, as described by a DrumLayerEditor. */
export function DrumLayerDraft(props: Parameters<typeof Fields>[0]) {
  const text = wordingOf(props.editor);
  return <DraftPanel label={text.title} summary={text.summary}><Fields {...props} /></DraftPanel>;
}

function Fields({ editor, project, variant, review, disabled, onSave }: {
  editor: DrumLayerEditor; project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: HumanVariantRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<DrumLayerDraftState>(), [selectedId, setSelectedId] = useState(''), [selectedPadNote, setSelectedPadNote] = useState(''), [selectedLayerIndex, setSelectedLayerIndex] = useState('');
  const field = useRef<HTMLElement>(null);
  const text = wordingOf(editor);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) field.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantDeviceBypassEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context;
  const deviceMap = new Map(originals?.devices.map(device => [device.id, device]) ?? []), ownerMap = new Map(originals?.tracks.map(owner => [owner.id, owner]) ?? []);
  const options = originals?.tracks.flatMap(track => track.deviceIds.flatMap(id => { const device = deviceMap.get(id); return device ? [device] : []; })) ?? [];
  const choice = draft?.capture.device.id ?? (options.some(device => device.id === selectedId) ? selectedId : ''), chosenDevice = options.find(device => device.id === choice);
  const pads = chosenDevice?.drumRack?.pads ?? [], padChoice = draft ? String(draft.capture.padNote) : pads.some(pad => String(pad.note) === selectedPadNote) ? selectedPadNote : '';
  const chosenPad = pads.find(pad => String(pad.note) === padChoice), layers = chosenPad?.velocityLayers ?? [], layerChoice = draft ? String(draft.capture.layerIndex) : layers.some((_layer, index) => String(index) === selectedLayerIndex) ? selectedLayerIndex : '';
  const fresh = useMemo(() => { try { return captureDrumLayerDraft(editor.action, review, project, variant, choice, padChoice === '' ? NaN : Number(padChoice), layerChoice === '' ? NaN : Number(layerChoice)); } catch { return undefined; } }, [editor.action, review, project, variant, choice, padChoice, layerChoice]);
  const typed = draft?.[editor.field], value = editor.numeric ? (draft && typed.trim() !== '' ? Number(typed) : NaN) : typed, validValue = Boolean(draft && editor.valid(draft.capture, value));
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh), unchanged = Boolean(draft && editor.original(draft.capture.layer) === value);
  const missingDevice = unavailable && available.supported && !available.context?.devices.some(device => device.id === choice);
  const missingPad = unavailable && available.supported && !missingDevice && !available.context?.devices.find(device => device.id === choice)?.drumRack?.pads.find(pad => pad.note === draft!.capture.padNote);
  const missingLayer = unavailable && available.supported && !missingDevice && !missingPad && !available.context?.devices.find(device => device.id === choice)?.drumRack?.pads.find(pad => pad.note === draft!.capture.padNote)?.velocityLayers?.[draft!.capture.layerIndex];
  const changed = originalsChanged(draft?.capture, fresh);
  const owner = draft?.capture.context.tracks.find(track => track.id === draft?.capture.device.trackId), master = draft?.capture.context.tracks.find(track => track.id === draft?.capture.context.masterId);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.device.id); setSelectedPadNote(String(fresh.padNote)); setSelectedLayerIndex(String(fresh.layerIndex)); setDraft(previous => ({ capture: fresh, [editor.field]: previous ? previous[editor.field] : editor.initial(fresh.layer) })); setMessage('');
    field.current?.focus();
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || unchanged || !validValue) return;
    if (changed) { setMessage(text.changedMessage); return; }
    let request: HumanVariantRequest;
    try { request = drumLayerEditRequest(editor.action, draft.capture, project, variant, value); }
    catch { setMessage(text.stale); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      text.unconfirmed);
  };
  const view: DrumLayerDraftView | undefined = draft && { draft, busy, validValue, value, field, setDraft, setMessage };
  return <>
    <small>{editor.help}</small>
    <label>{text.choice}<select aria-label={text.choice} value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setSelectedPadNote(''); setSelectedLayerIndex(''); setMessage(''); }}>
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
    {chosenDevice && originals && !draft && (!chosenDevice.drumRack?.pads.length || !chosenDevice.drumRack.pads.some(pad => pad.velocityLayers?.some((_layer, index) => editor.eligible(originals, chosenDevice, pad.note, index)))) && <small role="status" aria-label={text.target}>Choose a recorded configured Drum Rack with velocity layers on its captured audio, instrument, aux or master owner.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>{text.begin}</button> : <button type="button" disabled={busy || !fresh} onClick={load}>{text.reload}</button>}
      <small>{editor.reloadHelp}</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label={text.scope}>
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded device</dt><dd>{draft.capture.device.name}</dd><EntityOriginal row={draft.capture.device} /></div><div><dt>Format</dt><dd>{draft.capture.device.format}</dd></div><div><dt>Built-in kind</dt><dd>{optionalText(draft.capture.device.builtinKind)}</dd></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><dd>{draft.capture.device.trackId}</dd></div><div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner creator</dt><dd>{owner?.createdBy}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Recorded pad MIDI note</dt><dd>{draft.capture.padNote}</dd></div><div><dt>Pad source asset</dt><dd>{draft.capture.pad.assetId}</dd></div>
        <div><dt>Recorded velocity-layer position</dt><dd>{draft.capture.layerIndex + 1}</dd></div><div><dt>Layer source asset</dt><dd>{draft.capture.layer.assetId}</dd></div>
        {editor.scope(view!)}
        <div><dt>Original bypass</dt><dd>{draft.capture.device.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Original degraded</dt><dd>{draft.capture.device.degraded ? 'Yes' : 'No'}</dd></div><div><dt>Latency samples</dt><dd>{draft.capture.device.latencySamples}</dd></div><div><dt>Recorded parameters</dt><dd>{Object.keys(draft.capture.device.parameters).length}</dd></div>
        <div><dt>Plugin ID</dt><dd>{optionalText(draft.capture.device.pluginId)}</dd></div><div><dt>Plugin version</dt><dd>{optionalText(draft.capture.device.pluginVersion)}</dd></div><div><dt>Plugin fingerprint</dt><dd>{optionalText(draft.capture.device.pluginHash)}</dd></div><div><dt>Vendor</dt><dd>{optionalText(draft.capture.device.vendor)}</dd></div><div><dt>Saved state asset</dt><dd>{optionalText(draft.capture.device.stateAssetId)}</dd></div><div><dt>Preset</dt><dd>{optionalText(draft.capture.device.presetName)}</dd></div>
        <div><dt>Project master</dt><dd>{master?.name}</dd><dd>{master?.id}</dd></div><div><dt>Master creation</dt><dd>{master?.createdAt}</dd></div><div><dt>Master revision</dt><dd>{master?.revision}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label={text.frames}>
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured saved device originals · {draft.capture.context.devices.length} devices</summary><div aria-label={text.content}>{draft.capture.context.devices.map((device, index) => <DeviceOriginals key={device.id} device={device} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.tracks.length} tracks</summary><dl className="variants-meter-scope" aria-label={text.owners}>{draft.capture.context.tracks.map((track, index) => <div key={track.id}><dt>Track {index + 1}</dt><dd>{track.name}</dd><EntityOriginal row={track} /><dd>{track.kind}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Children: {track.childTrackIds.join(', ') || 'Empty'}</dd><dd>Device chain order: {track.deviceIds.join(', ') || 'Empty'}</dd><dd>Automation lane order: {track.automationLaneIds.join(', ') || 'Empty'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.trackOrder.length} tracks</summary><dl className="variants-meter-scope" aria-label={text.trackOrder}>{draft.capture.context.trackOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd><dd>{ownerMap.get(id)?.name}</dd></div>)}</dl></details>
      {editor.input(view!)}
      {unavailable && <small role="status" aria-label={text.availability}>{missingDevice ? 'The captured recorded device is absent from this comparison. Cancel to choose another device.' : missingPad ? 'The captured recorded pad MIDI note is absent from this comparison. Cancel to choose another note.' : missingLayer ? 'The captured recorded velocity-layer position is absent from this comparison. Cancel to choose another layer.' : text.unavailableMessage}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || unchanged || !validValue} onClick={() => { void save(); }}>{text.save}</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>{text.cancel}</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label={text.feedback} aria-live="polite">{message}</p>}
  </>;
}
