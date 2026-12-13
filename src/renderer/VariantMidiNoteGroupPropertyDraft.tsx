import { useDraftSubmission, reviewChanged, useDraftCancel } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { displayedNoteChange, type SettingsText } from './displayed-note-change';
import type { HumanVariantRequest } from '../common/human-variants';
import { humanVariantMidiNoteGroupPropertyPreview } from '../common/human-variants';
import { captureVariantMidiNoteGroupPropertyDraft, variantMidiNoteGroupPropertyDraftContext, variantMidiNoteGroupPropertyRequest, type VariantMidiNoteGroupPropertyDraftCapture, type VariantReview } from './variant-dialog-model';

const blankSettings = (): SettingsText => ({ property: '', value: '' });
type GroupPropertyRequest = Extract<HumanVariantRequest, { action: 'edit-midi-note-group-property' }>;
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  const [expanded, setExpanded] = useState(open);
  return <details className="variants-text-detail" open={expanded} onToggle={event => { const next = event.currentTarget.open; if (next !== expanded) setExpanded(next); }}><summary>{label}</summary>
    {expanded && <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>}
  </details>;
}
export function VariantMidiNoteGroupPropertyDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant MIDI note group property proposal draft" summary="Edit variant MIDI note group property"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: GroupPropertyRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<VariantMidiNoteGroupPropertyDraftCapture>(), [trackId, setTrackId] = useState(''), [clipId, setClipId] = useState('');
  const [noteIds, setNoteIds] = useState<string[]>([]), [notePage, setNotePage] = useState(0), [settings, setSettings] = useState<SettingsText>(blankSettings), [primaryNoteId, setPrimaryNoteId] = useState('');
  const propertyInput = useRef<HTMLSelectElement>(null), valueInput = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) (settings.property ? valueInput.current : propertyInput.current)?.focus(); }, [draft, settings.property]);
  const available = useMemo(() => { try { return { context: variantMidiNoteGroupPropertyDraftContext(review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.context ?? available.context;
  const tracks = originals ? Object.values(originals.tracks).filter(row => row.kind === 'midi' || row.kind === 'instrument') : [];
  const choice = draft?.track.id ?? (tracks.some(row => row.id === trackId) ? trackId : '');
  const trackClips = originals ? Object.values(originals.clips).filter(row => row.trackId === choice && row.kind === 'midi') : [];
  const clipChoice = draft?.clip.id ?? (trackClips.some(row => row.id === clipId) ? clipId : '');
  const selectedPrimaryId = draft?.primaryNoteId ?? primaryNoteId, selectedIds = draft?.noteIds ?? noteIds, sourceClip = originals?.clips[clipChoice];
  const sourceOrder = sourceClip?.kind === 'midi' ? sourceClip.noteOrder : [], maxPage = Math.max(0, Math.ceil(sourceOrder.length / 128) - 1), page = Math.min(notePage, maxPage);
  const shownNotes = sourceClip?.kind === 'midi' ? sourceOrder.slice(page * 128, (page + 1) * 128).flatMap((id, index) => Object.hasOwn(sourceClip.notes, id) ? [{ note: sourceClip.notes[id], index: page * 128 + index }] : []) : [];
  const fresh = useMemo(() => { try { return choice && clipChoice ? captureVariantMidiNoteGroupPropertyDraft(review, project, variant, choice, clipChoice, selectedIds, selectedPrimaryId) : undefined; } catch { return undefined; } }, [review, project, variant, choice, clipChoice, selectedIds, selectedPrimaryId]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.track) !== JSON.stringify(fresh.track) || JSON.stringify(draft.clip) !== JSON.stringify(fresh.clip)
    || draft.primaryNoteId !== fresh.primaryNoteId || JSON.stringify(draft.primaryNote) !== JSON.stringify(fresh.primaryNote) || JSON.stringify(draft.noteIds) !== JSON.stringify(fresh.noteIds) || JSON.stringify(draft.notes) !== JSON.stringify(fresh.notes)
    || reviewChanged(draft, fresh)));
  const preview = useMemo(() => { try {
    if (!draft) return undefined;
    const change = displayedNoteChange(settings);
    if (!change) return undefined;
    return humanVariantMidiNoteGroupPropertyPreview(draft.clip, draft.noteIds, draft.primaryNoteId, change);
  } catch { return undefined; } }, [draft, settings]);
  const load = () => { if (busy || pending.current || !fresh) return; setTrackId(fresh.track.id); setClipId(fresh.clip.id); setNoteIds([...fresh.noteIds]); setPrimaryNoteId(fresh.primaryNoteId); if (!draft) setSettings(blankSettings()); setDraft(fresh); setMessage(''); };
  const clearNotes = () => { setPrimaryNoteId(''); setNoteIds([]); setNotePage(0); setSettings(blankSettings()); setMessage(''); };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setTrackId(''); setClipId(''); clearNotes(); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !preview || !preview.changedCount) return;
    if (changed) { setMessage('The recorded track, clip, notes, memberships, comp ranges or comparison changed. Reload the full originals and selected notes before editing the group property.'); return; }
    let request: GroupPropertyRequest;
    try { request = variantMidiNoteGroupPropertyRequest(draft, project, variant, preview.change); }
    catch { setMessage('Compare this active variant again and reload complete MIDI note group property originals, then choose a property and author a valid whole value with safe proposed full note ends and changed-note revisions.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant MIDI note group property was not confirmed. Compare again before drafting another proposal.');
  };
  const lanes = draft ? Object.values(draft.context.takeLanes).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const clips = draft ? Object.values(draft.context.clips).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const ranges = draft ? Object.values(draft.context.compSegments).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const lane = draft?.clip.takeLaneId ? draft.context.takeLanes[draft.clip.takeLaneId] : null;
  const sourceStart = draft ? Math.min(...draft.notes.map(note => note.startTick)) : 0, sourceEnd = draft ? Math.max(...draft.notes.map(note => note.startTick + note.durationTicks)) : 0;
  const audibleEnd = draft ? Math.min(draft.clip.durationTicks, draft.clip.loopEnabled ? draft.clip.loopLengthTicks ?? draft.clip.durationTicks : draft.clip.durationTicks) : 0;
  const valueMin = settings.property === 'durationTicks' || settings.property === 'channel' ? 1 : 0;
  const valueMax = settings.property === 'pitch' || settings.property === 'velocity' ? 127 : settings.property === 'channel' ? 16 : Number.MAX_SAFE_INTEGER;
  const propertyLabels = { pitch: 'Pitch (MIDI 0–127)', startTick: 'Start (tick)', durationTicks: 'Length (tick)', velocity: 'Velocity (MIDI 0–127)', channel: 'Channel (1–16)' };
  useDraftCancel(draft ? cancel : undefined);
  return <>
    <small>Choose a recorded MIDI or instrument track, one MIDI clip, 1–512 source notes and an explicit selected primary note. Choose a property and author its value. Pitch, Start and Length share one bounded change relative to the primary, preserving intervals, offsets and length differences. Velocity and Channel set an absolute value on selected notes. Only changed notes receive updates. Review complete originals and the effective result before saving. Undo restores previous notes.</small>
    <small role="note" aria-label="MIDI note group property instrument scope">Instrument assignments stay recorded. Changing pitch can select another assigned Drum Rack pad. Notes stored beyond the clip or loop remain outside its playback range.</small>
    <label>Compared variant track for MIDI note group property<select aria-label="Compared variant track for MIDI note group property" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !tracks.length} onChange={event => { setTrackId(event.target.value); setClipId(''); clearNotes(); }}>
      <option value="">{tracks.length ? 'Choose a compared MIDI or instrument track.' : available.supported ? 'Compared variant has no supported recorded tracks.' : 'Compare to obtain complete originals.'}</option>
      {tracks.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <label>Compared variant MIDI clip for note group property<select aria-label="Compared variant MIDI clip for note group property" value={clipChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !choice || !trackClips.length} onChange={event => { setClipId(event.target.value); clearNotes(); }}>
      <option value="">{trackClips.length ? 'Choose a recorded MIDI clip.' : 'This track has no recorded MIDI clips.'}</option>
      {trackClips.map(row => <option key={row.id} value={row.id}>{row.name} · {row.id}</option>)}
    </select></label>
    {!draft && <fieldset aria-label="Recorded source notes for variant note group property" disabled={busy || !clipChoice} style={{ minWidth: 0, margin: 0 }}>
      <legend>Choose source MIDI notes · {noteIds.length} selected</legend>
      <small>Explicit selection order is retained and recorded note order stays unchanged. At most 512 notes may be edited in one proposal.</small>
      <div className="variants-meter-actions">
        <button type="button" disabled={busy || page === 0} onClick={() => setNotePage(page - 1)}>Previous source MIDI notes</button>
        <button type="button" disabled={busy || page >= maxPage} onClick={() => setNotePage(page + 1)}>Next source MIDI notes</button>
        <button type="button" disabled={busy || !noteIds.length} onClick={clearNotes}>Clear source MIDI note selection</button>
      </div>
      <small aria-label="Source MIDI note page">{sourceOrder.length ? page * 128 + 1 : 0}–{Math.min(sourceOrder.length, (page + 1) * 128)} of {sourceOrder.length} recorded notes</small>
      <div style={{ maxHeight: 320, overflowY: 'auto', overflowX: 'hidden' }}>
        {shownNotes.map(({ note, index }) => <label key={note.id + ':' + index} style={{ display: 'flex', alignItems: 'flex-start', gap: 6, overflowWrap: 'anywhere' }}>
          <input type="checkbox" aria-label={'Choose recorded source MIDI note ' + note.id} checked={noteIds.includes(note.id)} disabled={busy || noteIds.length >= 512 && !noteIds.includes(note.id)} style={{ width: 'auto', flex: '0 0 auto' }} onChange={event => { const checked = event.target.checked; setNoteIds(ids => checked ? ids.includes(note.id) ? ids : [...ids, note.id] : ids.filter(id => id !== note.id)); if (!checked && primaryNoteId === note.id) setPrimaryNoteId(''); setMessage(''); }} />
          <span>{note.id} · pitch {note.pitch} · start {note.startTick} · length {note.durationTicks} · velocity {note.velocity} · release {note.releaseVelocity} · channel {note.channel} · probability {note.probability}</span>
        </label>)}
      </div>
    </fieldset>}
    <label>Primary recorded MIDI note for group property<select aria-label="Primary recorded MIDI note for group property" value={selectedPrimaryId} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !selectedIds.length} onChange={event => { setPrimaryNoteId(event.target.value); setMessage(''); }}>
      <option value="">Choose one selected primary note.</option>
      {selectedIds.flatMap(id => sourceClip?.kind === 'midi' && Object.hasOwn(sourceClip.notes, id) ? [sourceClip.notes[id]] : []).map(note => <option key={note.id} value={note.id}>{note.id} · pitch {note.pitch} · start {note.startTick} · length {note.durationTicks}</option>)}
    </select></label>
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant MIDI note group property draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant MIDI note group property</button>}
      <small>Begin captures explicit notes and primary, then focuses the blank property. Every value requires authorship. Invalid source timing, orders or memberships withhold capture. Only musically changed notes receive metadata; the whole revision cost must be safe. Reload keeps the same IDs, primary and authored property/value. Cancel clears every choice and setting.</small>
    </div>
    {draft && <>
      <label>Variant MIDI group property to edit<select ref={propertyInput} aria-label="Variant MIDI group property to edit" value={settings.property} disabled={busy} onChange={event => { setSettings({ property: event.target.value as SettingsText['property'], value: '' }); setMessage(''); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); cancel(); } }}>
        <option value="">Choose a property.</option>{(Object.keys(propertyLabels) as (keyof typeof propertyLabels)[]).map(property => <option key={property} value={property}>{propertyLabels[property]}</option>)}
      </select></label>
      <label>Variant MIDI note group property value<input ref={valueInput} aria-label="Variant MIDI note group property value" type="number" min={valueMin} max={valueMax} step={1} value={settings.value} disabled={busy || !settings.property} onChange={event => { const value = event.target.value; setSettings(previous => ({ ...previous, value })); setMessage(''); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }} /></label>
      {Object.values(settings).some(value => value.trim()) && !preview && <small role="status" aria-label="MIDI note group property settings feedback">Choose a property and author a whole value in its displayed bounds. Velocity uses MIDI counts0–127; Channel uses1–16. Proposed full note ends and all changed-note/clip revision costs must be safe.</small>}
      {preview && !preview.changedCount && <small role="status" aria-label="MIDI note group property no changes">This value leaves every selected musical note unchanged. Author another value to save a proposal.</small>}
      <dl className="variants-meter-scope" aria-label="Variant MIDI note group property draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen track</dt><dd>{draft.track.name}</dd><dd>{draft.track.id}</dd><dd>{draft.track.kind} · revision {draft.track.revision}</dd></div><div><dt>Chosen MIDI clip</dt><dd>{draft.clip.name}</dd><dd>{draft.clip.id}</dd><dd>revision {draft.clip.revision}</dd></div>
        <div><dt>Recorded take lane</dt><dd>{lane?.name ?? 'Unlaned'}</dd><dd>{lane?.id ?? 'No lane binding'}</dd></div><div><dt>Selected notes</dt><dd>{draft.noteIds.length}</dd></div>
        <div><dt>Source phrase start</dt><dd>{sourceStart}</dd></div><div><dt>Source phrase end</dt><dd>{sourceEnd}</dd></div><div><dt>Primary note</dt><dd>{draft.primaryNoteId}</dd></div><div><dt>Authored property</dt><dd>{settings.property ? propertyLabels[settings.property] : 'Choose property'}</dd></div><div><dt>Authored displayed value</dt><dd>{settings.value || 'Enter value'}</dd></div><div><dt>Normalized requested value</dt><dd>{preview?.change.value ?? 'Enter value'}</dd></div><div><dt>Effective primary value</dt><dd>{preview?.effectivePrimaryValue ?? 'Enter value'}</dd></div><div><dt>Shared bounded delta</dt><dd>{preview ? preview.boundedDelta ?? 'Absolute value' : 'Enter value'}</dd></div><div><dt>Proposed phrase start</dt><dd>{preview?.proposedStartTick ?? 'Enter value'}</dd></div><div><dt>Proposed phrase end</dt><dd>{preview?.proposedEndTick ?? 'Enter value'}</dd></div><div><dt>Changed musical notes</dt><dd>{preview?.changedCount ?? 'Enter value'}</dd></div><div><dt>Note metadata updates when saved</dt><dd>{preview?.canonicalTouchedNoteCount ?? 'Enter value'}</dd></div><div><dt>Canonical clip revision steps when saved</dt><dd>{preview?.canonicalClipRevisionIncrement ?? 'Enter value'}</dd></div><div><dt>Audible clip/loop end</dt><dd>{audibleEnd}</dd></div>
      </dl>
      {preview && preview.proposedEndTick > audibleEnd && <small role="status" aria-label="MIDI group property audible range">Some proposed notes are stored beyond the clip or loop playback range. The arrangement length stays unchanged.</small>}
      <div aria-label="Chosen variant MIDI note group property originals">
        <RecordedOriginal row={draft.track} label="Chosen recorded MIDI group property track" open />
        <RecordedOriginal row={draft.clip} label="Chosen recorded MIDI group property clip" />
        <RecordedOriginal row={lane} label="Recorded MIDI group property take lane or Unlaned" />
        <RecordedOriginal row={lanes} label="Recorded MIDI group property lane set" />
        <RecordedOriginal row={clips} label="Recorded MIDI group property track clips" />
        <RecordedOriginal row={ranges} label="Recorded MIDI group property comp ranges" />
        <RecordedOriginal row={draft.noteIds} label="Captured group property source note IDs" />
        <RecordedOriginal row={draft.notes} label="Captured group property selected note originals" />
        <RecordedOriginal row={draft.primaryNote} label="Captured group property primary note original" />
      </div>
      <details className="variants-text-detail"><summary>Proposed musical note group property</summary><div aria-label="Captured MIDI note group property preview">
        {preview ? <RecordedOriginal row={preview} label="Derived MIDI group property musical values and timing" /> : <small>Choose a property and author a value to review the proposed musical notes.</small>}
        <small>Linked musical rows keep caller selection order. Canonical update IDs show Main's actual operation order; numeric note IDs can sort for pitch, Start and Length. Only changed notes receive metadata, and clip revision steps equal their count. Requested targets may be bounded by other selected notes. A whole musical no-op cannot be saved. Full originals remain separate.</small>
      </div></details>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured MIDI note group property proposal frames">
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured complete MIDI note group property originals</summary><div aria-label="Captured variant MIDI note group property content">
        {(['tracks', 'clips', 'takeLanes', 'compSegments'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.context[kind]).length} originals</summary>
          {Object.values(draft.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured MIDI note group property availability">This comparison cannot recapture the same chosen MIDI clip and note IDs with valid originals and memberships. Compare again, or Cancel to choose another phrase.</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || !preview || !preview.changedCount} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); if (!event.nativeEvent.isComposing) void save(); } }} onClick={() => { void save(); }}>Save captured variant MIDI note group property proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant MIDI note group property draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="MIDI note group property draft feedback" aria-live="polite">{message}</p>}
  </>;
}
