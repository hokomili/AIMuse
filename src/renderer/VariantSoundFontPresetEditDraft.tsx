import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantSoundFontPresetEditEligible, isHumanVariantSoundFontPresetValid, type HumanVariantRequest } from '../common/human-variants';
import { EntityOriginal, DeviceOriginals } from './VariantRecordedDeviceOriginals';
import { captureVariantSoundFontPresetEditDraft, variantSoundFontPresetEditDraftContext, variantSoundFontPresetEditRequest, type VariantSoundFontPresetEditDraftCapture, type VariantReview } from './variant-dialog-model';

type SoundFontPresetEditRequest = Extract<HumanVariantRequest, { action: 'edit-soundfont-preset' }>;
interface Draft { capture: VariantSoundFontPresetEditDraftCapture; presetKey: string }
const optional = (value: string | undefined) => value === undefined ? 'Not set' : value === '' ? 'Empty' : value;
export function VariantSoundFontPresetEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant SoundFont preset edit proposal draft" summary="Edit variant SoundFont preset"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SoundFontPresetEditRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState('');
  const presetField = useRef<HTMLSelectElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) presetField.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantSoundFontPresetEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context.deviceContext ?? available.context?.deviceContext;
  const options = originals?.tracks.flatMap(track => track.deviceIds.flatMap(id => { const device = originals.devices.find(row => row.id === id); return device ? [device] : []; })) ?? [];
  const choice = draft?.capture.device.id ?? (options.some(device => device.id === selectedId) ? selectedId : ''), chosenDevice = options.find(device => device.id === choice);
  const fresh = useDraftCapture(captureVariantSoundFontPresetEditDraft, review, project, variant, choice);
  const selectedPreset = draft?.capture.context.library.presets.find(preset => preset.bank + ':' + preset.program === draft.presetKey);
  const currentCatalogPreset = draft?.capture.context.library.presets.find(preset => preset.bank === draft.capture.device.soundfont!.bank && preset.program === draft.capture.device.soundfont!.program);
  const validPreset = Boolean(draft && selectedPreset && isHumanVariantSoundFontPresetValid(draft.capture.context, draft.capture.device, selectedPreset));
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh), unchanged = Boolean(draft && selectedPreset && draft.capture.device.soundfont!.bank === selectedPreset.bank && draft.capture.device.soundfont!.program === selectedPreset.program && draft.capture.device.presetName === selectedPreset.name);
  const missingDevice = unavailable && available.supported && !available.context?.deviceContext.devices.some(device => device.id === choice);
  const changed = originalsChanged(draft?.capture, fresh);
  const owner = originals?.tracks.find(track => track.id === draft?.capture.device.trackId), master = originals?.tracks.find(track => track.id === originals.masterId);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.device.id); setDraft(previous => ({ capture: fresh, presetKey: previous ? previous.presetKey : '' })); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || unchanged || !validPreset || !selectedPreset) return;
    if (changed) { setMessage('The compared recorded device content, ownership or comparison changed. Reload the originals before selecting this SoundFont preset.'); return; }
    let request: SoundFontPresetEditRequest;
    try { request = variantSoundFontPresetEditRequest(draft.capture, project, variant, selectedPreset.bank, selectedPreset.program); }
    catch { setMessage('Compare this active variant again and reload the original SoundFont and bundled catalog before selecting its preset.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant SoundFont preset edit was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Choose an available bundled preset for one configured recorded SoundFont. Its library, parameters, other saved device fields and owners stay. Compare again after editing; Undo restores the original preset.</small>
    <label>Compared variant SoundFont for preset selection<select aria-label="Compared variant SoundFont for preset selection" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded device.' : available.supported ? 'Compared variant has no recorded devices.' : 'Compare to obtain complete recorded device and owner originals.'}</option>
      {options.map((device, index) => <option key={device.id} value={device.id}>{index + 1}. {originals?.tracks.find(track => track.id === device.trackId)?.name} · {device.name} · {device.id}</option>)}
    </select></label>
    {chosenDevice && available.context && !draft && !isHumanVariantSoundFontPresetEditEligible(available.context, chosenDevice) && <small role="status" aria-label="SoundFont preset edit target availability">Choose a configured built-in SoundFont using the bundled library on its captured audio, instrument, aux or master owner.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant SoundFont preset edit draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant SoundFont preset edit</button>}
      <small>Reload refreshes the same device and owners, keeping your explicit preset choice. Cancel to choose another device. Choose a changed preset before saving and compare again after editing.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant SoundFont preset edit draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded device</dt><dd>{draft.capture.device.name}</dd><EntityOriginal row={draft.capture.device} /></div><div><dt>Format</dt><dd>{draft.capture.device.format}</dd></div><div><dt>Built-in kind</dt><dd>{optional(draft.capture.device.builtinKind)}</dd></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><dd>{draft.capture.device.trackId}</dd></div><div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner creator</dt><dd>{owner?.createdBy}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Original bypass</dt><dd>{draft.capture.device.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Original degraded</dt><dd>{draft.capture.device.degraded ? 'Yes' : 'No'}</dd></div><div><dt>Latency samples</dt><dd>{draft.capture.device.latencySamples}</dd></div><div><dt>Recorded parameters</dt><dd>{Object.keys(draft.capture.device.parameters).length}</dd></div>
        <div><dt>Plugin ID</dt><dd>{optional(draft.capture.device.pluginId)}</dd></div><div><dt>Plugin version</dt><dd>{optional(draft.capture.device.pluginVersion)}</dd></div><div><dt>Plugin fingerprint</dt><dd>{optional(draft.capture.device.pluginHash)}</dd></div><div><dt>Vendor</dt><dd>{optional(draft.capture.device.vendor)}</dd></div><div><dt>Saved state asset</dt><dd>{optional(draft.capture.device.stateAssetId)}</dd></div><div><dt>Preset</dt><dd>{optional(draft.capture.device.presetName)}</dd></div>
        <div><dt>Saved library source</dt><dd>{draft.capture.device.soundfont!.source}</dd></div><div><dt>Saved bank</dt><dd>{draft.capture.device.soundfont!.bank}</dd></div><div><dt>Saved program</dt><dd>{draft.capture.device.soundfont!.program}</dd></div><div><dt>Saved catalog preset</dt><dd>{currentCatalogPreset?.name ?? 'Unavailable in bundled catalog'}</dd></div>
        <div><dt>Project master</dt><dd>{master?.name}</dd><dd>{master?.id}</dd></div><div><dt>Master creation</dt><dd>{master?.createdAt}</dd></div><div><dt>Master revision</dt><dd>{master?.revision}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured SoundFont preset edit proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured bundled SoundFont catalog · {draft.capture.context.library.presets.length} presets</summary><dl className="variants-meter-scope" aria-label="Captured bundled SoundFont catalog">
        <div><dt>Library</dt><dd>{draft.capture.context.library.name}</dd><dd>{draft.capture.context.library.id}</dd></div><div><dt>Filename</dt><dd>{draft.capture.context.library.filename}</dd></div><div><dt>Fingerprint</dt><dd>{draft.capture.context.library.sha256}</dd></div><div><dt>Bytes</dt><dd>{draft.capture.context.library.byteLength}</dd></div><div><dt>Available captured presets</dt><dd>{draft.capture.context.library.presets.length}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured saved device originals · {draft.capture.context.deviceContext.devices.length} devices</summary><div aria-label="Captured variant SoundFont preset edit content">{draft.capture.context.deviceContext.devices.map((device, index) => <DeviceOriginals key={device.id} device={device} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.deviceContext.tracks.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured variant SoundFont preset edit owners">{draft.capture.context.deviceContext.tracks.map((track, index) => <div key={track.id}><dt>Track {index + 1}</dt><dd>{track.name}</dd><EntityOriginal row={track} /><dd>{track.kind}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Children: {track.childTrackIds.join(', ') || 'Empty'}</dd><dd>Device chain order: {track.deviceIds.join(', ') || 'Empty'}</dd><dd>Automation lane order: {track.automationLaneIds.join(', ') || 'Empty'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.deviceContext.trackOrder.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured SoundFont preset edit track order">{draft.capture.context.deviceContext.trackOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd><dd>{draft.capture.context.deviceContext.tracks.find(track => track.id === id)?.name}</dd></div>)}</dl></details>
      <label>Variant SoundFont preset choice<select ref={presetField} aria-label="Variant SoundFont preset choice" value={draft.presetKey} disabled={busy} onChange={event => { const presetKey = event.target.value; setDraft(previous => previous ? { ...previous, presetKey } : previous); setMessage(''); }}>
        <option value="">Choose an available captured bundled preset.</option>
        {draft.capture.context.library.presets.map(preset => <option key={preset.bank + ':' + preset.program} value={preset.bank + ':' + preset.program}>{preset.name} · bank {preset.bank}, program {preset.program}{preset.bank === 128 ? ' · percussion' : ''}</option>)}
      </select></label>
      {selectedPreset && <dl className="variants-meter-scope" aria-label="Proposed bundled SoundFont preset"><div><dt>Preset name</dt><dd>{selectedPreset.name}</dd></div><div><dt>Bank</dt><dd>{selectedPreset.bank}</dd></div><div><dt>Program</dt><dd>{selectedPreset.program}</dd></div></dl>}
      {unavailable && <small role="status" aria-label="Captured SoundFont preset edit availability">{missingDevice ? 'The captured recorded device is absent from this comparison. Cancel to choose another device.' : 'This comparison cannot recapture the complete device and owner originals. Compare again before selecting this preset.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || unchanged || !validPreset} onClick={() => { void save(); }}>Save variant SoundFont preset proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant SoundFont preset edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="SoundFont preset edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
