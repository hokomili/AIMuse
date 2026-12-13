import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { HumanVariantBuiltinDeviceKindSchema, isHumanVariantBuiltinDeviceCreationEligible, isHumanVariantBuiltinDeviceCreationValueValid, humanVariantBuiltinInstrumentBypassOriginals, type HumanVariantRequest } from '../common/human-variants';
import { builtinDeviceDefaults, isBuiltinInstrumentKind, type BuiltinDeviceDefaults } from '../common/builtin-device-defaults';
import { EntityOriginal, DeviceOriginals } from './VariantRecordedDeviceOriginals';
import { captureVariantBuiltinDeviceCreationDraft, variantBuiltinDeviceCreationDraftContext, variantBuiltinDeviceCreationRequest, type VariantBuiltinDeviceCreationDraftCapture, type VariantReview } from './variant-dialog-model';

type BuiltinCreationRequest = Extract<HumanVariantRequest, { action: 'add-builtin-device' }>;
interface Draft { capture: VariantBuiltinDeviceCreationDraftCapture; kind: string }
const optional = (value: string | undefined) => value === undefined ? 'Not set' : value === '' ? 'Empty' : value;
const kinds = HumanVariantBuiltinDeviceKindSchema.options.map(kind => ({ kind, name: builtinDeviceDefaults(kind).name }));
function DefaultSettings({ value, label }: { value: unknown; label: string }) {
  if (value === undefined) return <dl className="variants-meter-scope"><div><dt>{label}</dt><dd>Not set</dd></div></dl>;
  if (value === null || typeof value !== 'object') return <dl className="variants-meter-scope"><div><dt>{label}</dt><dd>{typeof value === 'boolean' ? value ? 'Yes' : 'No' : value === '' ? 'Empty' : String(value)}</dd></div></dl>;
  const rows = Array.isArray(value) ? value.map((item, index) => [String(index + 1), item] as const) : Object.entries(value);
  return <details className="variants-text-detail"><summary style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{label} · {rows.length}</summary>
    <div>{rows.length ? rows.map(([key, item]) => <DefaultSettings key={key} label={Array.isArray(value) ? 'Position ' + key : key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, letter => letter.toUpperCase())} value={item} />) : <dl className="variants-meter-scope"><div><dt>New settings</dt><dd>Empty</dd></div></dl>}</div>
  </details>;
}

function ProposedDefaults({ device }: { device: BuiltinDeviceDefaults }) {
  return <div aria-label="Proposed variant built-in device defaults">
    <dl className="variants-meter-scope"><div><dt>New device name</dt><dd>{device.name}</dd></div><div><dt>Format</dt><dd>{device.format}</dd></div><div><dt>Built-in kind</dt><dd>{device.builtinKind}</dd></div>
      <div><dt>Bypassed</dt><dd>{device.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Degraded</dt><dd>{device.degraded ? 'Yes' : 'No'}</dd></div><div><dt>Latency samples</dt><dd>{device.latencySamples}</dd></div></dl>
    <details className="variants-text-detail" open><summary>New default parameters · {Object.keys(device.parameters).length}</summary>
      <dl className="variants-meter-scope" aria-label="Proposed built-in device parameters">{Object.entries(device.parameters).length ? Object.entries(device.parameters).map(([key, parameter]) => <div key={key}><dt>Parameter key</dt><dd>{key}</dd><dd>{parameter.id}</dd><dd>{parameter.name}</dd><dd>Value {parameter.value}</dd><dd>Default {parameter.defaultValue}</dd><dd>Range {parameter.min} to {parameter.max}</dd><dd>Unit {optional(parameter.unit)}</dd><dd>Automatable {parameter.automatable ? 'Yes' : 'No'}</dd></div>) : <div><dt>Parameters</dt><dd>Empty</dd></div>}</dl>
    </details>
    <div aria-label="Proposed built-in device instrument settings"><DefaultSettings label="New SoundFont settings" value={device.soundfont} /><DefaultSettings label="New Sampler settings" value={device.sampler} /><DefaultSettings label="New Drum Rack settings" value={device.drumRack} /></div>
  </div>;
}
export function VariantBuiltinDeviceCreationDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant built-in device creation proposal draft" summary="Add variant built-in device"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: BuiltinCreationRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState('');
  const kindField = useRef<HTMLSelectElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) kindField.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantBuiltinDeviceCreationDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context ?? available.context, options = originals?.tracks ?? [];
  const choice = draft?.capture.owner.id ?? (options.some(owner => owner.id === selectedId) ? selectedId : ''), chosenOwner = options.find(owner => owner.id === choice);
  const fresh = useDraftCapture(captureVariantBuiltinDeviceCreationDraft, review, project, variant, choice);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const missingOwner = unavailable && available.supported && !available.context?.tracks.some(owner => owner.id === choice);
  const changed = originalsChanged(draft?.capture, fresh);
  const owner = draft?.capture.owner, master = draft?.capture.context.tracks.find(track => track.id === draft?.capture.context.masterId);
  const parsedKind = HumanVariantBuiltinDeviceKindSchema.safeParse(draft?.kind);
  const defaults = draft && parsedKind.success ? builtinDeviceDefaults(parsedKind.data) : undefined;
  const bypassed = draft && parsedKind.success ? humanVariantBuiltinInstrumentBypassOriginals(draft.capture.context, draft.capture.owner, parsedKind.data) : [];
  const canCreate = Boolean(draft && parsedKind.success && isHumanVariantBuiltinDeviceCreationValueValid(draft.capture.context, draft.capture.owner, parsedKind.data));
  const deviceMap = new Map(draft?.capture.context.devices.map(device => [device.id, device]) ?? []);
  const chain = defaults && owner ? [...owner.deviceIds.map(id => ({ id, name: deviceMap.get(id)?.name, added: false })), { id: '', name: defaults.name, added: true }] : [];
  if (defaults && isBuiltinInstrumentKind(defaults.builtinKind)) chain.unshift(chain.pop()!);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.owner.id); setDraft(previous => ({ capture: fresh, kind: previous?.kind ?? '' })); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !canCreate || !parsedKind.success) return;
    if (changed) { setMessage('The compared saved devices, owners or comparison changed. Reload the originals before creating this built-in device.'); return; }
    let request: BuiltinCreationRequest;
    try { request = variantBuiltinDeviceCreationRequest(draft.capture, project, variant, parsedKind.data); }
    catch { setMessage('Compare this active variant again and reload the original owner and device chain before creating a device.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant built-in creation was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Add one default built-in device to a compared owner. Effects append to its chain; instruments enter first and bypass the existing active instruments listed below. Source media and other records stay. Configure sources or presets later; compare again after saving, and Undo restores the previous chain and bypass states.</small>
    <label>Compared variant owner for built-in device creation<select aria-label="Compared variant owner for built-in device creation" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared owner.' : available.supported ? 'Compared variant has no owners.' : 'Compare to obtain complete saved devices and owner originals.'}</option>
      {options.map((owner, index) => <option key={owner.id} value={owner.id}>{index + 1}. {owner.name} · {owner.kind} · {owner.id}</option>)}
    </select></label>
    {chosenOwner && originals && !draft && !isHumanVariantBuiltinDeviceCreationEligible(originals, chosenOwner) && <small role="status" aria-label="Built-in device creation target availability">Choose an audio, instrument, aux or master owner.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant built-in device creation draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant built-in device creation</button>}
      <small>Reload refreshes the same owner and saved chain while keeping the chosen kind. Cancel to choose another owner; compare again after saving.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant built-in device creation draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Owner track</dt><dd>{draft.capture.owner.name}</dd><EntityOriginal row={draft.capture.owner} /></div><div><dt>Owner kind</dt><dd>{draft.capture.owner.kind}</dd></div><div><dt>Owner parent</dt><dd>{draft.capture.owner.parentId ?? 'Top level'}</dd></div>
        <div><dt>Original owner chain members</dt><dd>{draft.capture.owner.deviceIds.length}</dd></div><div><dt>Saved devices</dt><dd>{draft.capture.context.devices.length}</dd></div>
        <div><dt>New device</dt><dd>{defaults?.name ?? 'Choose a built-in kind'}</dd></div><div><dt>New placement</dt><dd>{defaults ? isBuiltinInstrumentKind(defaults.builtinKind) ? 'First in this owner chain' : 'End of this owner chain' : 'Choose a built-in kind'}</dd></div><div><dt>Existing instruments to bypass</dt><dd>{bypassed.length}</dd></div>
        <div><dt>Project master</dt><dd>{master?.name}</dd><dd>{master?.id}</dd></div><div><dt>Master creation</dt><dd>{master?.createdAt}</dd></div><div><dt>Master revision</dt><dd>{master?.revision}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured built-in device creation proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured saved device originals · {draft.capture.context.devices.length} devices</summary><div aria-label="Captured variant built-in device creation content">{draft.capture.context.devices.map((device, index) => <DeviceOriginals key={device.id} device={device} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.tracks.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured variant built-in device creation owners">{draft.capture.context.tracks.map((track, index) => <div key={track.id}><dt>Track {index + 1}</dt><dd>{track.name}</dd><EntityOriginal row={track} /><dd>{track.kind}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Children: {track.childTrackIds.join(', ') || 'Empty'}</dd><dd>Device chain order: {track.deviceIds.join(', ') || 'Empty'}</dd><dd>Automation lane order: {track.automationLaneIds.join(', ') || 'Empty'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.trackOrder.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured built-in device creation track order">{draft.capture.context.trackOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd><dd>{draft.capture.context.tracks.find(track => track.id === id)?.name}</dd></div>)}</dl></details>

      <label>Variant built-in device kind<select ref={kindField} aria-label="Variant built-in device kind" value={draft.kind} disabled={busy} onChange={event => { const kind = event.target.value; setDraft(previous => previous ? { ...previous, kind } : previous); setMessage(''); }}>
        <option value="">Choose a built-in kind.</option>{kinds.map(row => <option key={row.kind} value={row.kind}>{row.name} · {row.kind}</option>)}
      </select></label>
      {defaults && <ProposedDefaults device={defaults} />}
      <details className="variants-text-detail" open><summary>Existing active instruments to bypass · {bypassed.length}</summary><dl className="variants-meter-scope" aria-label="Variant built-in creation instruments to bypass">{bypassed.length ? bypassed.map((device,index) => <div key={device.id}><dt>Instrument {index + 1}</dt><dd>{device.name}</dd><EntityOriginal row={device} /><dd>{device.builtinKind}</dd><dd>Original bypass No</dd></div>) : <div><dt>Instruments</dt><dd>None</dd></div>}</dl></details>
      {defaults && <details className="variants-text-detail" open><summary>Owner chain after creation · {chain.length} devices</summary><dl className="variants-meter-scope" aria-label="Proposed variant device chain after creation">{chain.map((device,index) => <div key={device.added ? 'new' : 'saved:' + device.id}><dt>Position {index + 1}</dt><dd>{device.added ? 'New ' + device.name : device.name}</dd><dd>{device.added ? 'Assigned when saved' : device.id}</dd><dd>{!device.added && bypassed.some(row=>row.id===device.id) ? 'Will be bypassed' : device.added ? 'Active' : deviceMap.get(device.id)?.bypassed ? 'Bypassed' : 'Active'}</dd></div>)}</dl></details>}
      {parsedKind.success && !canCreate && <small role="status" aria-label="Built-in device creation kind availability">This owner has too many active instruments for one proposal. Choose an effect or reduce its active instruments before adding this kind.</small>}
      {unavailable && <small role="status" aria-label="Captured built-in device creation availability">{missingOwner ? 'The captured owner is absent from this comparison. Cancel to choose another owner.' : 'This comparison cannot recapture the complete saved devices and eligible owner originals. Compare again before creation.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || !canCreate} onClick={() => { void save(); }}>Create variant built-in device proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant built-in device creation draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Built-in device creation draft feedback" aria-live="polite">{message}</p>}
  </>;
}
