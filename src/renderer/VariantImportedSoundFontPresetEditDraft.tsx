import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantImportedSoundFontPresetEditEligible, isHumanVariantImportedSoundFontPresetValid, type HumanVariantRequest } from '../common/human-variants';
import { EntityOriginal, DeviceOriginals } from './VariantRecordedDeviceOriginals';
import { captureVariantImportedSoundFontPresetEditDraft, variantImportedSoundFontPresetEditDraftContext, variantImportedSoundFontPresetEditRequest, type VariantImportedSoundFontPresetEditDraftCapture, type VariantReview } from './variant-dialog-model';

type ImportedSoundFontPresetEditRequest = Extract<HumanVariantRequest, { action: 'edit-imported-soundfont-preset' }>;
interface Draft { capture: VariantImportedSoundFontPresetEditDraftCapture; presetKey: string }
const optional = (value: string | undefined) => value === undefined ? 'Not set' : value === '' ? 'Empty' : value;
export function VariantImportedSoundFontPresetEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant imported SoundFont preset edit proposal draft" summary="Edit variant imported SoundFont preset"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: ImportedSoundFontPresetEditRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState('');
  const presetField = useRef<HTMLSelectElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) presetField.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantImportedSoundFontPresetEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context.deviceContext ?? available.context?.deviceContext;
  const options = originals?.tracks.flatMap(track => track.deviceIds.flatMap(id => { const device = originals.devices.find(row => row.id === id); return device ? [device] : []; })) ?? [];
  const choice = draft?.capture.device.id ?? (options.some(device => device.id === selectedId) ? selectedId : ''), chosenDevice = options.find(device => device.id === choice);
  const fresh = useDraftCapture(captureVariantImportedSoundFontPresetEditDraft, review, project, variant, choice);
  const selectedPreset = draft?.capture.library.soundfontPresets.find(preset => preset.bank + ':' + preset.program === draft.presetKey);
  const currentCatalogPreset = draft?.capture.library.soundfontPresets.find(preset => preset.bank === draft.capture.device.soundfont!.bank && preset.program === draft.capture.device.soundfont!.program);
  const validPreset = Boolean(draft && selectedPreset && isHumanVariantImportedSoundFontPresetValid(draft.capture.context, draft.capture.device, selectedPreset));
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
    if (changed) { setMessage('The compared recorded device, ownership, imported library or catalog changed. Reload the originals before selecting this SoundFont preset.'); return; }
    let request: ImportedSoundFontPresetEditRequest;
    try { request = variantImportedSoundFontPresetEditRequest(draft.capture, project, variant, selectedPreset.bank, selectedPreset.program); }
    catch { setMessage('Compare this active variant again and reload the original SoundFont and recorded imported catalog before selecting its preset.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant imported SoundFont preset edit was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Choose an available recorded imported preset for one configured recorded SoundFont. Its configured imported library, parameters, other saved device fields and owners stay. Compare again after editing; Undo restores the original preset.</small>
    <label>Compared variant imported SoundFont for preset selection<select aria-label="Compared variant imported SoundFont for preset selection" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded device.' : available.supported ? 'Compared variant has no recorded devices.' : 'Compare to obtain complete recorded device and owner originals.'}</option>
      {options.map((device, index) => <option key={device.id} value={device.id}>{index + 1}. {originals?.tracks.find(track => track.id === device.trackId)?.name} · {device.name} · {device.id}</option>)}
    </select></label>
    {chosenDevice && available.context && !draft && !isHumanVariantImportedSoundFontPresetEditEligible(available.context, chosenDevice) && <small role="status" aria-label="Imported SoundFont preset edit target availability">Choose a configured built-in SoundFont using the recorded imported library on its captured audio, instrument, aux or master owner.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant imported SoundFont preset edit draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant imported SoundFont preset edit</button>}
      <small>Reload refreshes the same device and owners, keeping your explicit preset choice. Cancel to choose another device. Choose a changed preset before saving and compare again after editing.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant imported SoundFont preset edit draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded device</dt><dd>{draft.capture.device.name}</dd><EntityOriginal row={draft.capture.device} /></div><div><dt>Format</dt><dd>{draft.capture.device.format}</dd></div><div><dt>Built-in kind</dt><dd>{optional(draft.capture.device.builtinKind)}</dd></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><dd>{draft.capture.device.trackId}</dd></div><div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner creator</dt><dd>{owner?.createdBy}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Original bypass</dt><dd>{draft.capture.device.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Original degraded</dt><dd>{draft.capture.device.degraded ? 'Yes' : 'No'}</dd></div><div><dt>Latency samples</dt><dd>{draft.capture.device.latencySamples}</dd></div><div><dt>Recorded parameters</dt><dd>{Object.keys(draft.capture.device.parameters).length}</dd></div>
        <div><dt>Plugin ID</dt><dd>{optional(draft.capture.device.pluginId)}</dd></div><div><dt>Plugin version</dt><dd>{optional(draft.capture.device.pluginVersion)}</dd></div><div><dt>Plugin fingerprint</dt><dd>{optional(draft.capture.device.pluginHash)}</dd></div><div><dt>Vendor</dt><dd>{optional(draft.capture.device.vendor)}</dd></div><div><dt>Saved state asset</dt><dd>{optional(draft.capture.device.stateAssetId)}</dd></div><div><dt>Preset</dt><dd>{optional(draft.capture.device.presetName)}</dd></div>
        <div><dt>Saved library source</dt><dd>{draft.capture.device.soundfont!.source}</dd></div><div><dt>Saved library asset</dt><dd>{draft.capture.device.soundfont!.assetId}</dd></div><div><dt>Configured library</dt><dd>{draft.capture.library.name}</dd></div><div><dt>Saved bank</dt><dd>{draft.capture.device.soundfont!.bank}</dd></div><div><dt>Saved program</dt><dd>{draft.capture.device.soundfont!.program}</dd></div><div><dt>Saved catalog preset</dt><dd>{currentCatalogPreset?.name ?? 'Unavailable in recorded imported catalog'}</dd></div>
        <div><dt>Project master</dt><dd>{master?.name}</dd><dd>{master?.id}</dd></div><div><dt>Master creation</dt><dd>{master?.createdAt}</dd></div><div><dt>Master revision</dt><dd>{master?.revision}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured imported SoundFont preset edit proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured imported SoundFont libraries · {draft.capture.context.libraries.length} libraries</summary><div aria-label="Captured imported SoundFont libraries">
        {draft.capture.context.libraries.map(library => <details className="variants-text-detail" key={library.id}><summary>{library.name} · {library.soundfontPresets.length} presets{library.id === draft.capture.library.id ? ' · Configured library' : ''}</summary>
          <dl className="variants-meter-scope" aria-label={'Recorded imported SoundFont library ' + library.id}>
            <div><dt>Library</dt><dd>{library.name}</dd><dd>{library.id}</dd><dd>Created {library.createdAt}</dd><dd>Creator {library.createdBy}</dd><dd>Updated {library.updatedAt}</dd><dd>Last editor {library.updatedBy}</dd><dd>Revision {library.revision}</dd></div><div><dt>Kind</dt><dd>{library.kind}</dd></div><div><dt>Media type</dt><dd>{library.mimeType}</dd></div><div><dt>Fingerprint</dt><dd>{library.sha256}</dd></div><div><dt>Bytes</dt><dd>{library.byteLength}</dd></div><div><dt>Storage</dt><dd>{library.storage}</dd></div><div><dt>Relative path</dt><dd>{optional(library.relativePath)}</dd></div><div><dt>Linked path</dt><dd>{optional(library.externalPath)}</dd></div><div><dt>Origin</dt><dd>{optional(library.source)}</dd></div>
            <div><dt>Sample rate</dt><dd>{library.sampleRate ?? 'Not set'}</dd></div><div><dt>Channels</dt><dd>{library.channels ?? 'Not set'}</dd></div><div><dt>Duration samples</dt><dd>{library.durationSamples ?? 'Not set'}</dd></div><div><dt>Recorded sample cues</dt><dd>{library.sampleCues ? JSON.stringify(library.sampleCues) : 'Not set'}</dd></div><div><dt>Recorded sample loop</dt><dd>{library.sampleLoop ? JSON.stringify(library.sampleLoop) : 'Not set'}</dd></div><div><dt>Available captured presets</dt><dd>{library.soundfontPresets.length}</dd></div>
          </dl><dl className="variants-meter-scope" aria-label={'Captured imported SoundFont presets ' + library.id}>{library.soundfontPresets.map((preset, index) => <div key={preset.bank + ':' + preset.program}><dt>Preset {index + 1}</dt><dd>{preset.name}</dd><dd>Bank {preset.bank}</dd><dd>Program {preset.program}</dd></div>)}</dl>
        </details>)}
      </div></details>
      <details className="variants-text-detail"><summary>Captured saved device originals · {draft.capture.context.deviceContext.devices.length} devices</summary><div aria-label="Captured variant imported SoundFont preset edit content">{draft.capture.context.deviceContext.devices.map((device, index) => <DeviceOriginals key={device.id} device={device} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.deviceContext.tracks.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured variant imported SoundFont preset edit owners">{draft.capture.context.deviceContext.tracks.map((track, index) => <div key={track.id}><dt>Track {index + 1}</dt><dd>{track.name}</dd><EntityOriginal row={track} /><dd>{track.kind}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Children: {track.childTrackIds.join(', ') || 'Empty'}</dd><dd>Device chain order: {track.deviceIds.join(', ') || 'Empty'}</dd><dd>Automation lane order: {track.automationLaneIds.join(', ') || 'Empty'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.deviceContext.trackOrder.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured imported SoundFont preset edit track order">{draft.capture.context.deviceContext.trackOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd><dd>{draft.capture.context.deviceContext.tracks.find(track => track.id === id)?.name}</dd></div>)}</dl></details>
      <label>Variant imported SoundFont preset choice<select ref={presetField} aria-label="Variant imported SoundFont preset choice" value={draft.presetKey} disabled={busy} onChange={event => { const presetKey = event.target.value; setDraft(previous => previous ? { ...previous, presetKey } : previous); setMessage(''); }}>
        <option value="">Choose an available captured recorded imported preset.</option>
        {draft.capture.library.soundfontPresets.map(preset => <option key={preset.bank + ':' + preset.program} value={preset.bank + ':' + preset.program}>{preset.name} · bank {preset.bank}, program {preset.program}{preset.bank === 128 ? ' · percussion' : ''}</option>)}
      </select></label>
      {selectedPreset && <dl className="variants-meter-scope" aria-label="Proposed imported SoundFont preset"><div><dt>Preset name</dt><dd>{selectedPreset.name}</dd></div><div><dt>Bank</dt><dd>{selectedPreset.bank}</dd></div><div><dt>Program</dt><dd>{selectedPreset.program}</dd></div></dl>}
      {unavailable && <small role="status" aria-label="Captured imported SoundFont preset edit availability">{missingDevice ? 'The captured recorded device is absent from this comparison. Cancel to choose another device.' : 'This comparison cannot recapture the complete device, owner and imported library/catalog originals. Compare again before selecting this preset.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || unchanged || !validPreset} onClick={() => { void save(); }}>Save variant imported SoundFont preset proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant imported SoundFont preset edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="Imported SoundFont preset edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
