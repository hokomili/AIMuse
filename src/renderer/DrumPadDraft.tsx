import { useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantDeviceBypassEditContext, HumanVariantDeviceOriginal, HumanVariantDrumPadOriginal, HumanVariantRequest } from '../common/human-variants';
import { EntityOriginal, DeviceOriginals } from './VariantRecordedDeviceOriginals';
import { variantDeviceBypassEditDraftContext, type VariantReview } from './variant-dialog-model';
import { optionalText } from './variant-draft-values';
import { captureDrumPadDraft, drumPadEditRequest, type DrumPadDraftAction, type DrumPadDraftCapture } from './variant-drum-rack-drafts';

// One shared editor for the property edits of a recorded Drum Rack pad. Each DrumPadEditor in
// variant-drum-rack-editors.tsx replaces one copied component; the markup, checks and messages are unchanged.

type Pad = HumanVariantDrumPadOriginal;
/** The draft as each copied editor kept it: the capture, and the typed value under that editor's own field name. */
export interface DrumPadDraftState { capture: DrumPadDraftCapture; [field: string]: any }
/** What an editor's scope rows and input see. */
export interface DrumPadDraftView {
  draft: DrumPadDraftState; busy: boolean; validValue: boolean;
  /** The typed value as the editor reads it: a number for an editor typed as a number (NaN when blank or not a number), else the text. */
  value: any;
  field: RefObject<any>; setDraft: Dispatch<SetStateAction<DrumPadDraftState | undefined>>; setMessage(message: string): void;
}
export interface DrumPadEditor {
  action: DrumPadDraftAction;
  /** Names the property in the headings, buttons, labels and messages. */
  noun: string;
  help: string;
  reloadHelp: string;
  /** The draft field holding the typed value. */
  field: string;
  /** The value is typed as text and read with Number, a blank draft reading as NaN. */
  numeric?: boolean;
  /** What a new draft starts from. Reload keeps the entered value. */
  initial(pad: Pad): string;
  /** The recorded value a proposal must differ from. */
  original(pad: Pad): unknown;
  /** Whether the value keeps the captured pad within the canonical limits. */
  valid(capture: DrumPadDraftCapture, value: any): boolean;
  /** Whether a recorded pad on its owner can be edited. */
  eligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, padNote: number): boolean;
  scope(view: DrumPadDraftView): ReactNode;
  input(view: DrumPadDraftView): ReactNode;
}
function wordingOf(editor: DrumPadEditor) {
  const noun = editor.noun;
  return {
    title: `Variant Drum Rack pad ${noun} edit proposal draft`,
    summary: `Edit variant Drum Rack pad ${noun}`,
    choice: `Compared variant device for Drum Rack pad ${noun}`,
    target: `Drum Rack pad ${noun} edit target availability`,
    begin: `Begin variant Drum Rack pad ${noun} edit draft`,
    reload: `Reload compared variant Drum Rack pad ${noun} edit`,
    scope: `Variant Drum Rack pad ${noun} edit draft scope`,
    frames: `Captured Drum Rack pad ${noun} edit proposal frames`,
    content: `Captured variant Drum Rack pad ${noun} edit content`,
    owners: `Captured variant Drum Rack pad ${noun} edit owners`,
    trackOrder: `Captured Drum Rack pad ${noun} edit track order`,
    availability: `Captured Drum Rack pad ${noun} edit availability`,
    save: `Save variant Drum Rack pad ${noun} proposal`,
    cancel: `Cancel variant Drum Rack pad ${noun} edit draft`,
    feedback: `Drum Rack pad ${noun} edit draft feedback`,
    changedMessage: `The compared recorded device content, ownership or comparison changed. Reload the originals before editing this Drum Rack pad ${noun}.`,
    stale: `Compare this active variant again and reload the original device before editing its pad ${noun}.`,
    unconfirmed: `Variant Drum Rack pad ${noun} edit was not confirmed. Compare again before drafting another proposal.`,
    unavailableMessage: `This comparison cannot recapture the complete device, pad MIDI note and owner originals. Compare again before editing this pad ${noun}.`,
  };
}
/** Edits one property of one recorded Drum Rack pad, as described by a DrumPadEditor. */
export function DrumPadDraft(props: Parameters<typeof Fields>[0]) {
  const text = wordingOf(props.editor);
  return <DraftPanel label={text.title} summary={text.summary}><Fields {...props} /></DraftPanel>;
}

function Fields({ editor, project, variant, review, disabled, onSave }: {
  editor: DrumPadEditor; project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: HumanVariantRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<DrumPadDraftState>(), [selectedId, setSelectedId] = useState(''), [selectedPadNote, setSelectedPadNote] = useState('');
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
  const fresh = useMemo(() => { try { return captureDrumPadDraft(editor.action, review, project, variant, choice, padChoice === '' ? NaN : Number(padChoice)); } catch { return undefined; } }, [editor.action, review, project, variant, choice, padChoice]);
  const typed = draft?.[editor.field], value = editor.numeric ? (draft && typed.trim() !== '' ? Number(typed) : NaN) : typed, validValue = Boolean(draft && editor.valid(draft.capture, value));
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh), unchanged = Boolean(draft && editor.original(draft.capture.pad) === value);
  const missingDevice = unavailable && available.supported && !available.context?.devices.some(device => device.id === choice);
  const missingPad = unavailable && available.supported && !missingDevice && !available.context?.devices.find(device => device.id === choice)?.drumRack?.pads.find(pad => pad.note === draft!.capture.padNote);
  const changed = originalsChanged(draft?.capture, fresh);
  const owner = draft?.capture.context.tracks.find(track => track.id === draft?.capture.device.trackId), master = draft?.capture.context.tracks.find(track => track.id === draft?.capture.context.masterId);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.device.id); setSelectedPadNote(String(fresh.padNote)); setDraft(previous => ({ capture: fresh, [editor.field]: previous ? previous[editor.field] : editor.initial(fresh.pad) })); setMessage('');
    field.current?.focus();
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || unchanged || !validValue) return;
    if (changed) { setMessage(text.changedMessage); return; }
    let request: HumanVariantRequest;
    try { request = drumPadEditRequest(editor.action, draft.capture, project, variant, value); }
    catch { setMessage(text.stale); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      text.unconfirmed);
  };
  const view: DrumPadDraftView | undefined = draft && { draft, busy, validValue, value, field, setDraft, setMessage };
  return <>
    <small>{editor.help}</small>
    <label>{text.choice}<select aria-label={text.choice} value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setSelectedPadNote(''); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded device.' : available.supported ? 'Compared variant has no recorded devices.' : 'Compare to obtain complete recorded device and owner originals.'}</option>
      {options.map((device, index) => <option key={device.id} value={device.id}>{index + 1}. {ownerMap.get(device.trackId)?.name} · {device.name} · {device.id}</option>)}
    </select></label>
    <label>Compared Drum Rack pad MIDI note<select aria-label="Compared Drum Rack pad MIDI note" value={padChoice} disabled={busy || Boolean(draft) || !pads.length} onChange={event => { setSelectedPadNote(event.target.value); setMessage(''); }}>
      <option value="">{pads.length ? 'Choose a recorded pad MIDI note.' : 'Choose a configured Drum Rack with recorded pads.'}</option>
      {pads.map(pad => <option key={pad.note} value={String(pad.note)}>MIDI note {pad.note} · {pad.assetId}</option>)}
    </select></label>
    {chosenDevice && originals && !draft && (!chosenDevice.drumRack?.pads.length || !chosenDevice.drumRack.pads.some(pad => editor.eligible(originals, chosenDevice, pad.note))) && <small role="status" aria-label={text.target}>Choose a recorded configured Drum Rack with pads on its captured audio, instrument, aux or master owner.</small>}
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
      {unavailable && <small role="status" aria-label={text.availability}>{missingDevice ? 'The captured recorded device is absent from this comparison. Cancel to choose another device.' : missingPad ? 'The captured recorded pad MIDI note is absent from this comparison. Cancel to choose another note.' : text.unavailableMessage}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || unchanged || !validValue} onClick={() => { void save(); }}>{text.save}</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>{text.cancel}</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label={text.feedback} aria-live="polite">{message}</p>}
  </>;
}
