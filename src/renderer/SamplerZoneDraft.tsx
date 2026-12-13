import { useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantDeviceBypassEditContext, HumanVariantDeviceOriginal, HumanVariantRequest, HumanVariantSamplerKeyZoneOriginal } from '../common/human-variants';
import { EntityOriginal, DeviceOriginals } from './VariantRecordedDeviceOriginals';
import { variantDeviceBypassEditDraftContext, type VariantReview } from './variant-dialog-model';
import { optionalText } from './variant-draft-values';
import { captureSamplerZoneDraft, samplerZoneEditRequest, type SamplerZoneDraftAction, type SamplerZoneDraftCapture } from './variant-sampler-zone-drafts';

// One shared editor for the property edits of a recorded Sampler key-zone slot. Each SamplerZoneEditor in
// variant-sampler-zone-editors.tsx replaces one copied component; the markup, checks and messages are unchanged.

type Zone = HumanVariantSamplerKeyZoneOriginal;
/** The draft as each copied editor kept it: the capture, and the typed value under that editor's own field name. */
export interface SamplerZoneDraftState { capture: SamplerZoneDraftCapture; [field: string]: any }
/** What an editor's scope rows and input see. */
export interface SamplerZoneDraftView {
  draft: SamplerZoneDraftState; busy: boolean; validValue: boolean;
  /** What the editor's limits function computed from the captured slot, when it has one. */
  limits: any;
  field: RefObject<any>; setDraft: Dispatch<SetStateAction<SamplerZoneDraftState | undefined>>; setMessage(message: string): void;
}
export interface SamplerZoneEditor {
  action: SamplerZoneDraftAction;
  /** Names the property in the headings, buttons, labels and messages. */
  noun: string;
  help: string;
  reloadHelp: string;
  /** The draft field holding the typed value. */
  field: string;
  /** The value is typed as text and read with Number, a blank draft reading as NaN. */
  numeric?: boolean;
  /** What a new draft starts from: text, or a checkbox's boolean. Reload keeps the entered value. */
  initial(zone: Zone): string | boolean;
  /** Begin and Reload also move focus to the field, as the checkbox editors did. */
  focusOnLoad?: true;
  /** The recorded value a proposal must differ from. */
  original(zone: Zone): unknown;
  /** Whether the value keeps the captured slot within the canonical limits. */
  valid(capture: SamplerZoneDraftCapture, value: any): boolean;
  /** Whether a recorded slot on its owner can be edited. */
  eligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean;
  /** The edit needs the slot's own Zone envelope: each slot choice says whether it has one, and once a slot is chosen the
   * availability status judges that slot rather than whether any slot can be edited. */
  needsZoneEnvelope?: true;
  /** The allowed range the scope rows and validity text show, computed once per capture. */
  limits?(capture: SamplerZoneDraftCapture | undefined): unknown;
  scope(view: SamplerZoneDraftView): ReactNode;
  input(view: SamplerZoneDraftView): ReactNode;
}
function wordingOf(editor: SamplerZoneEditor) {
  const noun = editor.noun;
  return {
    title: `Variant Sampler key-zone ${noun} edit proposal draft`,
    summary: `Edit variant Sampler key-zone ${noun}`,
    choice: `Compared variant device for Sampler key-zone ${noun}`,
    target: `Sampler key-zone ${noun} edit target availability`,
    begin: `Begin variant Sampler key-zone ${noun} edit draft`,
    reload: `Reload compared variant Sampler key-zone ${noun} edit`,
    scope: `Variant Sampler key-zone ${noun} edit draft scope`,
    frames: `Captured Sampler key-zone ${noun} edit proposal frames`,
    content: `Captured variant Sampler key-zone ${noun} edit content`,
    owners: `Captured variant Sampler key-zone ${noun} edit owners`,
    trackOrder: `Captured Sampler key-zone ${noun} edit track order`,
    availability: `Captured Sampler key-zone ${noun} edit availability`,
    save: `Save variant Sampler key-zone ${noun} proposal`,
    cancel: `Cancel variant Sampler key-zone ${noun} edit draft`,
    feedback: `Sampler key-zone ${noun} edit draft feedback`,
    changedMessage: `The compared recorded device content, ownership or comparison changed. Reload the originals before editing this Sampler key-zone ${noun}.`,
    stale: `Compare this active variant again and reload the original device before editing its zone ${noun}.`,
    unconfirmed: `Variant Sampler key-zone ${noun} edit was not confirmed. Compare again before drafting another proposal.`,
    unavailableMessage: `This comparison cannot recapture the complete device, key-zone slot and owner originals. Compare again before editing this zone ${noun}.`,
  };
}
/** Edits one property of one recorded Sampler key-zone slot, as described by a SamplerZoneEditor. */
export function SamplerZoneDraft(props: Parameters<typeof Fields>[0]) {
  const text = wordingOf(props.editor);
  return <DraftPanel label={text.title} summary={text.summary}><Fields {...props} /></DraftPanel>;
}

function Fields({ editor, project, variant, review, disabled, onSave }: {
  editor: SamplerZoneEditor; project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: HumanVariantRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<SamplerZoneDraftState>(), [selectedId, setSelectedId] = useState(''), [selectedZoneIndex, setSelectedZoneIndex] = useState('');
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
  const zones = chosenDevice?.sampler?.keyZones ?? [], zoneChoice = draft ? String(draft.capture.zoneIndex) : zones.some((_, index) => String(index) === selectedZoneIndex) ? selectedZoneIndex : '';
  const fresh = useMemo(() => { try { return captureSamplerZoneDraft(editor.action, review, project, variant, choice, zoneChoice === '' ? NaN : Number(zoneChoice)); } catch { return undefined; } }, [editor.action, review, project, variant, choice, zoneChoice]);
  const limits = useMemo(() => editor.limits?.(draft?.capture), [editor, draft?.capture]);
  const typed = draft?.[editor.field], value = editor.numeric ? (draft && typed.trim() !== '' ? Number(typed) : NaN) : typed, validValue = Boolean(draft && editor.valid(draft.capture, value));
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh), unchanged = Boolean(draft && editor.original(draft.capture.zone) === value);
  const missingDevice = unavailable && available.supported && !available.context?.devices.some(device => device.id === choice);
  const missingZone = unavailable && available.supported && !missingDevice && !available.context?.devices.find(device => device.id === choice)?.sampler?.keyZones?.[draft!.capture.zoneIndex];
  const changed = originalsChanged(draft?.capture, fresh);
  const owner = draft?.capture.context.tracks.find(track => track.id === draft?.capture.device.trackId), master = draft?.capture.context.tracks.find(track => track.id === draft?.capture.context.masterId);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.device.id); setSelectedZoneIndex(String(fresh.zoneIndex)); setDraft(previous => ({ capture: fresh, [editor.field]: previous ? previous[editor.field] : editor.initial(fresh.zone) })); setMessage('');
    if (editor.focusOnLoad) field.current?.focus();
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || unchanged || !validValue) return;
    if (changed) { setMessage(text.changedMessage); return; }
    let request: HumanVariantRequest;
    try { request = samplerZoneEditRequest(editor.action, draft.capture, project, variant, value); }
    catch { setMessage(text.stale); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      text.unconfirmed);
  };
  const view: SamplerZoneDraftView | undefined = draft && { draft, busy, validValue, limits, field, setDraft, setMessage };
  return <>
    <small>{editor.help}</small>
    <label>{text.choice}<select aria-label={text.choice} value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setSelectedZoneIndex(''); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded device.' : available.supported ? 'Compared variant has no recorded devices.' : 'Compare to obtain complete recorded device and owner originals.'}</option>
      {options.map((device, index) => <option key={device.id} value={device.id}>{index + 1}. {ownerMap.get(device.trackId)?.name} · {device.name} · {device.id}</option>)}
    </select></label>
    <label>Compared Sampler key-zone slot<select aria-label="Compared Sampler key-zone slot" value={zoneChoice} disabled={busy || Boolean(draft) || !zones.length} onChange={event => { setSelectedZoneIndex(event.target.value); setMessage(''); }}>
      <option value="">{zones.length ? 'Choose a recorded key-zone slot.' : 'Choose a configured Sampler with recorded key zones.'}</option>
      {zones.map((zone, index) => <option key={index} value={String(index)}>{index + 1}. {zone.name ?? 'Unnamed zone'} · keys {zone.lowerKey}–{zone.upperKey} · {zone.assetId}{editor.needsZoneEnvelope ? ' · ' + (zone.envelope ? 'Zone' : 'Shared') : null}</option>)}
    </select></label>
    {chosenDevice && originals && !draft && (!chosenDevice.sampler?.keyZones?.length || (editor.needsZoneEnvelope && zoneChoice !== '' ? !editor.eligible(originals, chosenDevice, Number(zoneChoice)) : !chosenDevice.sampler.keyZones.some((_, index) => editor.eligible(originals, chosenDevice, index)))) && <small role="status" aria-label={text.target}>{editor.needsZoneEnvelope ? 'Choose a recorded configured Sampler and a key-zone slot with a Zone envelope on its captured audio, instrument, aux or master owner.' : 'Choose a recorded configured Sampler with key zones on its captured audio, instrument, aux or master owner.'}</small>}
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
        <div><dt>Recorded key-zone slot</dt><dd>{draft.capture.zoneIndex + 1}</dd></div><div><dt>Zone name</dt><dd>{optionalText(draft.capture.zone.name)}</dd></div><div><dt>Zone source asset</dt><dd>{draft.capture.zone.assetId}</dd></div><div><dt>Saved key range</dt><dd>{draft.capture.zone.lowerKey}–{draft.capture.zone.upperKey} inclusive</dd></div><div><dt>Saved velocity band</dt><dd>{draft.capture.zone.lowerVelocity === undefined ? 'Not set (0)' : draft.capture.zone.lowerVelocity} to {draft.capture.zone.upperVelocity === undefined ? 'Not set (1)' : draft.capture.zone.upperVelocity}</dd></div>{editor.scope(view!)}
        <div><dt>Saved base root MIDI note</dt><dd>{draft.capture.device.sampler!.rootNote}</dd></div><div><dt>Base source asset</dt><dd>{draft.capture.device.sampler!.assetId}</dd></div><div><dt>Saved base reverse</dt><dd>{draft.capture.device.sampler!.reverse === undefined ? 'Not set (forward)' : draft.capture.device.sampler!.reverse ? 'Yes' : 'No'}</dd></div><div><dt>Saved base loop</dt><dd>{draft.capture.device.sampler!.loopEnabled === undefined ? 'Not set (loop off)' : draft.capture.device.sampler!.loopEnabled ? 'Yes' : 'No'}</dd></div><div><dt>Saved key zones</dt><dd>{draft.capture.device.sampler!.keyZones?.length ?? 0}</dd></div><div><dt>Base setting applies to</dt><dd>{draft.capture.device.sampler!.keyZones?.length ? 'Keys outside saved key zones' : 'All notes'}</dd></div>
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
      {unavailable && <small role="status" aria-label={text.availability}>{missingDevice ? 'The captured recorded device is absent from this comparison. Cancel to choose another device.' : missingZone ? 'The captured recorded key-zone slot is absent from this comparison. Cancel to choose another slot.' : text.unavailableMessage}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || unchanged || !validValue} onClick={() => { void save(); }}>{text.save}</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>{text.cancel}</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label={text.feedback} aria-live="polite">{message}</p>}
  </>;
}
