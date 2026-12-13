import { useDraftCapture, useDraftSubmission, originalsChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { isHumanVariantSoundFontLibraryEditEligible, humanVariantSoundFontLibraryEditChanges, isHumanVariantSoundFontLibraryEditChanged, type HumanVariantSoundFontLibrarySelection, type HumanVariantRequest } from '../common/human-variants';
import { EntityOriginal, DeviceOriginals } from './VariantRecordedDeviceOriginals';
import { captureVariantSoundFontLibraryEditDraft, variantSoundFontLibraryEditDraftContext, variantSoundFontLibraryEditRequest, type VariantSoundFontLibraryEditDraftCapture, type VariantReview } from './variant-dialog-model';

type SoundFontLibraryEditRequest = Extract<HumanVariantRequest, { action: 'edit-soundfont-library' }>;
interface Draft { capture: VariantSoundFontLibraryEditDraftCapture; libraryKey: string }
const optional = (value: string | undefined) => value === undefined ? 'Not set' : value === '' ? 'Empty' : value;
export function VariantSoundFontLibraryEditDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant SoundFont library edit proposal draft" summary="Edit variant SoundFont library"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: SoundFontLibraryEditRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(), [selectedId, setSelectedId] = useState('');
  const libraryField = useRef<HTMLSelectElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  const focusCapture = draft?.capture;
  useLayoutEffect(() => { if (focusCapture) libraryField.current?.focus(); }, [focusCapture]);
  const available = useMemo(() => { try { return { context: variantSoundFontLibraryEditDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.capture.context.deviceContext ?? available.context?.deviceContext;
  const options = originals?.tracks.flatMap(track => track.deviceIds.flatMap(id => { const device = originals.devices.find(row => row.id === id); return device ? [device] : []; })) ?? [];
  const choice = draft?.capture.device.id ?? (options.some(device => device.id === selectedId) ? selectedId : ''), chosenDevice = options.find(device => device.id === choice);
  const fresh = useDraftCapture(captureVariantSoundFontLibraryEditDraft, review, project, variant, choice);
  const libraries: HumanVariantSoundFontLibrarySelection[] = draft ? [{ kind: 'bundled', library: draft.capture.context.bundledLibrary }, ...draft.capture.context.importedLibraries.map(library => ({ kind: 'imported' as const, library }))] : [];
  const libraryKey = (selection: HumanVariantSoundFontLibrarySelection) => JSON.stringify([selection.kind, selection.library.id]);
  const selectedLibrary = libraries.find(library => libraryKey(library) === draft?.libraryKey);
  const currentLibrary = draft ? libraries.find(library => draft.capture.device.soundfont!.source === 'asset'
    ? library.kind === 'imported' && library.library.id === draft.capture.device.soundfont!.assetId : library.kind === 'bundled') : undefined;
  const currentPresets = currentLibrary?.kind === 'bundled' ? currentLibrary.library.presets : currentLibrary?.library.soundfontPresets;
  const currentCatalogPreset = draft ? currentPresets?.find(preset => preset.bank === draft.capture.device.soundfont!.bank && preset.program === draft.capture.device.soundfont!.program) : undefined;
  const proposedChanges = draft && selectedLibrary ? humanVariantSoundFontLibraryEditChanges(draft.capture.context, draft.capture.device, selectedLibrary) : undefined;
  const validLibrary = Boolean(proposedChanges);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh), unchanged = Boolean(draft && proposedChanges && !isHumanVariantSoundFontLibraryEditChanged(draft.capture.device, proposedChanges));
  const missingDevice = unavailable && available.supported && !available.context?.deviceContext.devices.some(device => device.id === choice);
  const changed = originalsChanged(draft?.capture, fresh);
  const owner = originals?.tracks.find(track => track.id === draft?.capture.device.trackId), master = originals?.tracks.find(track => track.id === originals.masterId);
  const load = () => {
    if (busy || pending.current || !fresh) return;
    setSelectedId(fresh.device.id); setDraft(previous => ({ capture: fresh, libraryKey: previous ? previous.libraryKey : '' })); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || unchanged || !validLibrary || !selectedLibrary) return;
    if (changed) { setMessage('The compared recorded device, ownership, offered library or catalog changed. Reload the originals before selecting this SoundFont library.'); return; }
    let request: SoundFontLibraryEditRequest;
    try { request = variantSoundFontLibraryEditRequest(draft.capture, project, variant, selectedLibrary.kind, selectedLibrary.library.id); }
    catch { setMessage('Compare this active variant again and reload the original SoundFont and offered recorded catalogs before selecting a library.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant SoundFont library edit was not confirmed. Compare again before drafting another proposal.');
  };
  return <>
    <small>Choose an existing library for one recorded SoundFont. The proposal uses bank 0, program 0 when available, otherwise the library’s first captured preset. Compare again after editing; Undo restores the original library and preset.</small>
    <label>Compared variant SoundFont for library selection<select aria-label="Compared variant SoundFont for library selection" value={choice} disabled={busy || Boolean(draft) || !options.length} onChange={event => { setSelectedId(event.target.value); setMessage(''); }}>
      <option value="">{options.length ? 'Choose a compared recorded device.' : available.supported ? 'Compared variant has no recorded devices.' : 'Compare to obtain complete recorded device and owner originals.'}</option>
      {options.map((device, index) => <option key={device.id} value={device.id}>{index + 1}. {originals?.tracks.find(track => track.id === device.trackId)?.name} · {device.name} · {device.id}</option>)}
    </select></label>
    {chosenDevice && available.context && !draft && !isHumanVariantSoundFontLibraryEditEligible(available.context, chosenDevice) && <small role="status" aria-label="SoundFont library edit target availability">Choose a configured built-in SoundFont on its captured audio, instrument, aux or master owner.</small>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant SoundFont library edit draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant SoundFont library edit</button>}
      <small>Reload refreshes the same device, owners and offered libraries, keeping your explicit library choice. Cancel to choose another device. Choose a changed library or default preset before saving and compare again after editing.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant SoundFont library edit draft scope">
        <div><dt>Project</dt><dd>{draft.capture.projectName}</dd><dd>{draft.capture.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.capture.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.capture.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.capture.variantName}</dd><dd>{draft.capture.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.capture.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.capture.review.expectedVariant.revision}</dd></div>
        <div><dt>Recorded device</dt><dd>{draft.capture.device.name}</dd><EntityOriginal row={draft.capture.device} /></div><div><dt>Format</dt><dd>{draft.capture.device.format}</dd></div><div><dt>Built-in kind</dt><dd>{optional(draft.capture.device.builtinKind)}</dd></div>
        <div><dt>Owner track</dt><dd>{owner?.name}</dd><dd>{draft.capture.device.trackId}</dd></div><div><dt>Owner kind</dt><dd>{owner?.kind}</dd></div><div><dt>Owner creator</dt><dd>{owner?.createdBy}</dd></div><div><dt>Owner parent</dt><dd>{owner?.parentId ?? 'Top level'}</dd></div>
        <div><dt>Original bypass</dt><dd>{draft.capture.device.bypassed ? 'Yes' : 'No'}</dd></div><div><dt>Original degraded</dt><dd>{draft.capture.device.degraded ? 'Yes' : 'No'}</dd></div><div><dt>Latency samples</dt><dd>{draft.capture.device.latencySamples}</dd></div><div><dt>Recorded parameters</dt><dd>{Object.keys(draft.capture.device.parameters).length}</dd></div>
        <div><dt>Plugin ID</dt><dd>{optional(draft.capture.device.pluginId)}</dd></div><div><dt>Plugin version</dt><dd>{optional(draft.capture.device.pluginVersion)}</dd></div><div><dt>Plugin fingerprint</dt><dd>{optional(draft.capture.device.pluginHash)}</dd></div><div><dt>Vendor</dt><dd>{optional(draft.capture.device.vendor)}</dd></div><div><dt>Saved state asset</dt><dd>{optional(draft.capture.device.stateAssetId)}</dd></div><div><dt>Preset</dt><dd>{optional(draft.capture.device.presetName)}</dd></div>
        <div><dt>Saved library source</dt><dd>{draft.capture.device.soundfont!.source}</dd></div><div><dt>Saved library asset</dt><dd>{optional(draft.capture.device.soundfont!.assetId)}</dd></div><div><dt>Saved library kind</dt><dd>{currentLibrary?.kind}</dd></div><div><dt>Configured library</dt><dd>{currentLibrary?.library.name}</dd></div><div><dt>Saved bank</dt><dd>{draft.capture.device.soundfont!.bank}</dd></div><div><dt>Saved program</dt><dd>{draft.capture.device.soundfont!.program}</dd></div><div><dt>Saved catalog preset</dt><dd>{currentCatalogPreset?.name ?? 'Unavailable in captured configured catalog'}</dd></div>
        <div><dt>Project master</dt><dd>{master?.name}</dd><dd>{master?.id}</dd></div><div><dt>Master creation</dt><dd>{master?.createdAt}</dd></div><div><dt>Master revision</dt><dd>{master?.revision}</dd></div>
      </dl>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured SoundFont library edit proposal frames">
        <div><dt>Variant status</dt><dd>{draft.capture.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.capture.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.capture.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.capture.review.expectedVariant.projectRevision}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured offered SoundFont libraries · {draft.capture.context.importedLibraries.length + 1} libraries</summary><div aria-label="Captured offered SoundFont libraries">
      <details className="variants-text-detail"><summary>Captured bundled SoundFont library · {draft.capture.context.bundledLibrary.presets.length} presets</summary>
        <dl className="variants-meter-scope" aria-label="Recorded bundled SoundFont library">
          <div><dt>Library</dt><dd>{draft.capture.context.bundledLibrary.name}</dd><dd>{draft.capture.context.bundledLibrary.id}</dd></div>
          <div><dt>Filename</dt><dd>{draft.capture.context.bundledLibrary.filename}</dd></div><div><dt>Fingerprint</dt><dd>{draft.capture.context.bundledLibrary.sha256}</dd></div><div><dt>Bytes</dt><dd>{draft.capture.context.bundledLibrary.byteLength}</dd></div><div><dt>Available captured presets</dt><dd>{draft.capture.context.bundledLibrary.presets.length}</dd></div>
        </dl><dl className="variants-meter-scope" aria-label="Captured bundled SoundFont library presets">{draft.capture.context.bundledLibrary.presets.map((preset, index) => <div key={preset.bank + ':' + preset.program}><dt>Preset {index + 1}</dt><dd>{preset.name}</dd><dd>Bank {preset.bank}</dd><dd>Program {preset.program}</dd></div>)}</dl>
      </details>
      <details className="variants-text-detail"><summary>Captured imported SoundFont libraries · {draft.capture.context.importedLibraries.length} libraries</summary><div aria-label="Captured imported SoundFont libraries">
        {draft.capture.context.importedLibraries.map(library => <details className="variants-text-detail" key={library.id}><summary>{library.name} · {library.soundfontPresets.length} presets{currentLibrary?.kind === 'imported' && library.id === currentLibrary.library.id ? ' · Configured library' : ''}</summary>
          <dl className="variants-meter-scope" aria-label={'Recorded imported SoundFont library ' + library.id}>
            <div><dt>Library</dt><dd>{library.name}</dd><dd>{library.id}</dd><dd>Created {library.createdAt}</dd><dd>Creator {library.createdBy}</dd><dd>Updated {library.updatedAt}</dd><dd>Last editor {library.updatedBy}</dd><dd>Revision {library.revision}</dd></div><div><dt>Kind</dt><dd>{library.kind}</dd></div><div><dt>Media type</dt><dd>{library.mimeType}</dd></div><div><dt>Fingerprint</dt><dd>{library.sha256}</dd></div><div><dt>Bytes</dt><dd>{library.byteLength}</dd></div><div><dt>Storage</dt><dd>{library.storage}</dd></div><div><dt>Relative path</dt><dd>{optional(library.relativePath)}</dd></div><div><dt>Linked path</dt><dd>{optional(library.externalPath)}</dd></div><div><dt>Origin</dt><dd>{optional(library.source)}</dd></div>
            <div><dt>Sample rate</dt><dd>{library.sampleRate ?? 'Not set'}</dd></div><div><dt>Channels</dt><dd>{library.channels ?? 'Not set'}</dd></div><div><dt>Duration samples</dt><dd>{library.durationSamples ?? 'Not set'}</dd></div><div><dt>Recorded sample cues</dt><dd>{library.sampleCues ? JSON.stringify(library.sampleCues) : 'Not set'}</dd></div><div><dt>Recorded sample loop</dt><dd>{library.sampleLoop ? JSON.stringify(library.sampleLoop) : 'Not set'}</dd></div><div><dt>Available captured presets</dt><dd>{library.soundfontPresets.length}</dd></div>
          </dl><dl className="variants-meter-scope" aria-label={'Captured imported SoundFont presets ' + library.id}>{library.soundfontPresets.map((preset, index) => <div key={preset.bank + ':' + preset.program}><dt>Preset {index + 1}</dt><dd>{preset.name}</dd><dd>Bank {preset.bank}</dd><dd>Program {preset.program}</dd></div>)}</dl>
        </details>)}
      </div></details>
      </div></details>
      <details className="variants-text-detail"><summary>Captured saved device originals · {draft.capture.context.deviceContext.devices.length} devices</summary><div aria-label="Captured variant SoundFont library edit content">{draft.capture.context.deviceContext.devices.map((device, index) => <DeviceOriginals key={device.id} device={device} position={index + 1} />)}</div></details>
      <details className="variants-text-detail"><summary>Captured owner originals · {draft.capture.context.deviceContext.tracks.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured variant SoundFont library edit owners">{draft.capture.context.deviceContext.tracks.map((track, index) => <div key={track.id}><dt>Track {index + 1}</dt><dd>{track.name}</dd><EntityOriginal row={track} /><dd>{track.kind}</dd><dd>Parent {track.parentId ?? 'Top level'}</dd><dd>Children: {track.childTrackIds.join(', ') || 'Empty'}</dd><dd>Device chain order: {track.deviceIds.join(', ') || 'Empty'}</dd><dd>Automation lane order: {track.automationLaneIds.join(', ') || 'Empty'}</dd></div>)}</dl></details>
      <details className="variants-text-detail"><summary>Captured top-level track order · {draft.capture.context.deviceContext.trackOrder.length} tracks</summary><dl className="variants-meter-scope" aria-label="Captured SoundFont library edit track order">{draft.capture.context.deviceContext.trackOrder.map((id, index) => <div key={id}><dt>Position {index + 1}</dt><dd>{id}</dd><dd>{draft.capture.context.deviceContext.tracks.find(track => track.id === id)?.name}</dd></div>)}</dl></details>
      <label>Variant SoundFont library choice<select ref={libraryField} aria-label="Variant SoundFont library choice" value={draft.libraryKey} disabled={busy} onChange={event => { const libraryKey = event.target.value; setDraft(previous => previous ? { ...previous, libraryKey } : previous); setMessage(''); }}>
        <option value="">Choose a captured bundled or recorded imported library.</option>
        {draft.libraryKey && !selectedLibrary && <option value={draft.libraryKey}>Previously chosen library is unavailable.</option>}
        {libraries.map(library => <option key={libraryKey(library)} value={libraryKey(library)}>{library.kind === 'bundled' ? 'Bundled' : 'Imported'} · {library.library.name} · {library.library.id}</option>)}
      </select></label>
      {selectedLibrary && proposedChanges && <dl className="variants-meter-scope" aria-label="Proposed SoundFont library">
        <div><dt>Library kind</dt><dd>{selectedLibrary.kind}</dd></div><div><dt>Library name</dt><dd>{selectedLibrary.library.name}</dd></div><div><dt>Library ID</dt><dd>{selectedLibrary.library.id}</dd></div>
        <div><dt>Library source</dt><dd>{proposedChanges.soundfont!.source}</dd></div><div><dt>Library asset</dt><dd>{optional(proposedChanges.soundfont!.assetId)}</dd></div>
        <div><dt>Default preset</dt><dd>{proposedChanges.presetName}</dd></div><div><dt>Bank</dt><dd>{proposedChanges.soundfont!.bank}</dd></div><div><dt>Program</dt><dd>{proposedChanges.soundfont!.program}</dd></div>
      </dl>}
      {unavailable && <small role="status" aria-label="Captured SoundFont library edit availability">{missingDevice ? 'The captured recorded device is absent from this comparison. Cancel to choose another device.' : 'This comparison cannot recapture the complete device, owner and offered library/catalog originals. Compare again before selecting a library.'}</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || unchanged || !validLibrary} onClick={() => { void save(); }}>Save variant SoundFont library proposal</button>
      <button type="button" disabled={busy || !draft} onClick={() => { setDraft(undefined); setMessage(''); }}>Cancel variant SoundFont library edit draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="SoundFont library edit draft feedback" aria-live="polite">{message}</p>}
  </>;
}
