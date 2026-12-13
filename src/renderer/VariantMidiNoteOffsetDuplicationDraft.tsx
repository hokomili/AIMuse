import { useDraftSubmission, reviewChanged, useDraftCancel } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { humanVariantMidiNoteOffsetDuplicationPreview } from '../common/human-variants';
import type { VariantReview } from './variant-dialog-model';
import { captureMidiNoteGroupDraft, midiNoteGroupDraftContext, midiNoteGroupEditRequest, type MidiNoteGroupDraftCapture } from './variant-midi-note-group-drafts';

type SettingsText = { offsetTicks: string };
const blankSettings = (): SettingsText => ({ offsetTicks: '' });
type DuplicationRequest = Extract<HumanVariantRequest, { action: 'duplicate-midi-notes' }>;
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  const [expanded, setExpanded] = useState(open);
  return <details className="variants-text-detail" open={expanded} onToggle={event => { const next = event.currentTarget.open; if (next !== expanded) setExpanded(next); }}><summary>{label}</summary>
    {expanded && <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>}
  </details>;
}
export function VariantMidiNoteOffsetDuplicationDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant MIDI note offset duplication proposal draft" summary="Duplicate variant MIDI notes by offset"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: DuplicationRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<MidiNoteGroupDraftCapture>(), [trackId, setTrackId] = useState(''), [clipId, setClipId] = useState('');
  const [noteIds, setNoteIds] = useState<string[]>([]), [notePage, setNotePage] = useState(0), [settings, setSettings] = useState<SettingsText>(blankSettings);
  const offsetInput = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) offsetInput.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return { context: midiNoteGroupDraftContext('duplicate-midi-notes', review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.context ?? available.context;
  const tracks = originals ? Object.values(originals.tracks).filter(row => row.kind === 'midi' || row.kind === 'instrument') : [];
  const choice = draft?.track.id ?? (tracks.some(row => row.id === trackId) ? trackId : '');
  const trackClips = originals ? Object.values(originals.clips).filter(row => row.trackId === choice && row.kind === 'midi') : [];
  const clipChoice = draft?.clip.id ?? (trackClips.some(row => row.id === clipId) ? clipId : '');
  const selectedIds = draft?.noteIds ?? noteIds, sourceClip = originals?.clips[clipChoice];
  const sourceOrder = sourceClip?.kind === 'midi' ? sourceClip.noteOrder : [], maxPage = Math.max(0, Math.ceil(sourceOrder.length / 128) - 1), page = Math.min(notePage, maxPage);
  const shownNotes = sourceClip?.kind === 'midi' ? sourceOrder.slice(page * 128, (page + 1) * 128).flatMap((id, index) => Object.hasOwn(sourceClip.notes, id) ? [{ note: sourceClip.notes[id], index: page * 128 + index }] : []) : [];
  const fresh = useMemo(() => { try { return choice && clipChoice ? captureMidiNoteGroupDraft('duplicate-midi-notes', review, project, variant, choice, clipChoice, selectedIds) : undefined; } catch { return undefined; } }, [review, project, variant, choice, clipChoice, selectedIds]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.track) !== JSON.stringify(fresh.track) || JSON.stringify(draft.clip) !== JSON.stringify(fresh.clip)
    || JSON.stringify(draft.noteIds) !== JSON.stringify(fresh.noteIds) || JSON.stringify(draft.notes) !== JSON.stringify(fresh.notes)
    || reviewChanged(draft, fresh)));
  const preview = useMemo(() => { try {
    if (!draft || Object.values(settings).some(value => !value.trim())) return undefined;
    const ticks = Number(settings.offsetTicks);
    if (!Number.isSafeInteger(ticks)) return undefined;
    return humanVariantMidiNoteOffsetDuplicationPreview(draft.clip, draft.noteIds, ticks);
  } catch { return undefined; } }, [draft, settings]);
  const load = () => { if (busy || pending.current || !fresh) return; setTrackId(fresh.track.id); setClipId(fresh.clip.id); setNoteIds([...fresh.noteIds]); if (!draft) setSettings(blankSettings()); setDraft(fresh); setMessage(''); };
  const clearNotes = () => { setNoteIds([]); setNotePage(0); setSettings(blankSettings()); setMessage(''); };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setTrackId(''); setClipId(''); clearNotes(); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !preview || !preview.duplicatedCount) return;
    if (changed) { setMessage('The recorded track, clip, notes, memberships, comp ranges or comparison changed. Reload the full originals and selected notes before duplicating notes by offset.'); return; }
    let request: DuplicationRequest;
    try { request = midiNoteGroupEditRequest('duplicate-midi-notes', draft, project, variant, [preview.offsetTicks]); }
    catch { setMessage('Compare this active variant again and reload complete MIDI note offset duplication originals, then author a signed safe whole-tick offset with valid copied starts and full ends and one safe clip revision step.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant MIDI note offset duplication was not confirmed. Compare again before drafting another proposal.');
  };
  const lanes = draft ? Object.values(draft.context.takeLanes).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const clips = draft ? Object.values(draft.context.clips).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const ranges = draft ? Object.values(draft.context.compSegments).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const lane = draft?.clip.takeLaneId ? draft.context.takeLanes[draft.clip.takeLaneId] : null;
  const sourceStart = draft ? Math.min(...draft.notes.map(note => note.startTick)) : 0, sourceEnd = draft ? Math.max(...draft.notes.map(note => note.startTick + note.durationTicks)) : 0;
  const audibleEnd = draft ? Math.min(draft.clip.durationTicks, draft.clip.loopEnabled ? draft.clip.loopLengthTicks ?? draft.clip.durationTicks : draft.clip.durationTicks) : 0;
  const fields: { key: keyof SettingsText; label: string; min: number; max: number; step: number | 'any' }[] = [
    { key: 'offsetTicks', label: 'Variant MIDI note duplication tick offset', min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER, step: 1 },
  ];
  useDraftCancel(draft ? cancel : undefined);
  return <>
    <small>Choose a recorded MIDI or instrument track, one MIDI clip and 1–512 source notes. Enter a signed whole-tick offset for new copies. Every copy starts at its original start plus that offset and keeps its length, pitch and expression. Copied starts and full ends must stay within safe nonnegative tick bounds. Zero creates overlapping copies at the original positions. The originals stay recorded. Review complete originals and proposed copies before saving. Undo removes the new copies.</small>
    <small role="note" aria-label="MIDI note offset duplication instrument scope">Copies use the same instrument assignments, pitches, channels and expression as their originals. Overlapping copies can change playback. Controllers, bends, clip settings, loop and arrangement length stay recorded. Copied notes stored beyond the clip or loop remain outside its playback range.</small>
    <label>Compared variant track for MIDI note offset duplication<select aria-label="Compared variant track for MIDI note offset duplication" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !tracks.length} onChange={event => { setTrackId(event.target.value); setClipId(''); clearNotes(); }}>
      <option value="">{tracks.length ? 'Choose a compared MIDI or instrument track.' : available.supported ? 'Compared variant has no supported recorded tracks.' : 'Compare to obtain complete originals.'}</option>
      {tracks.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <label>Compared variant MIDI clip for note offset duplication<select aria-label="Compared variant MIDI clip for note offset duplication" value={clipChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !choice || !trackClips.length} onChange={event => { setClipId(event.target.value); clearNotes(); }}>
      <option value="">{trackClips.length ? 'Choose a recorded MIDI clip.' : 'This track has no recorded MIDI clips.'}</option>
      {trackClips.map(row => <option key={row.id} value={row.id}>{row.name} · {row.id}</option>)}
    </select></label>
    {!draft && <fieldset aria-label="Recorded source notes for variant note offset duplication" disabled={busy || !clipChoice} style={{ minWidth: 0, margin: 0 }}>
      <legend>Choose source MIDI notes · {noteIds.length} selected</legend>
      <small>Original note order stays the prefix; new copies append in caller selection order. At most 512 notes may be duplicated in one proposal.</small>
      <div className="variants-meter-actions">
        <button type="button" disabled={busy || page === 0} onClick={() => setNotePage(page - 1)}>Previous source MIDI notes</button>
        <button type="button" disabled={busy || page >= maxPage} onClick={() => setNotePage(page + 1)}>Next source MIDI notes</button>
        <button type="button" disabled={busy || !noteIds.length} onClick={clearNotes}>Clear source MIDI note selection</button>
      </div>
      <small aria-label="Source MIDI note page">{sourceOrder.length ? page * 128 + 1 : 0}–{Math.min(sourceOrder.length, (page + 1) * 128)} of {sourceOrder.length} recorded notes</small>
      <div style={{ maxHeight: 320, overflowY: 'auto', overflowX: 'hidden' }}>
        {shownNotes.map(({ note, index }) => <label key={note.id + ':' + index} style={{ display: 'flex', alignItems: 'flex-start', gap: 6, overflowWrap: 'anywhere' }}>
          <input type="checkbox" aria-label={'Choose recorded source MIDI note ' + note.id} checked={noteIds.includes(note.id)} disabled={busy || noteIds.length >= 512 && !noteIds.includes(note.id)} style={{ width: 'auto', flex: '0 0 auto' }} onChange={event => { const checked = event.target.checked; setNoteIds(ids => checked ? ids.includes(note.id) ? ids : [...ids, note.id] : ids.filter(id => id !== note.id)); setMessage(''); }} />
          <span>{note.id} · pitch {note.pitch} · start {note.startTick} · length {note.durationTicks} · velocity {note.velocity} · release {note.releaseVelocity} · channel {note.channel} · probability {note.probability}</span>
        </label>)}
      </div>
    </fieldset>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant MIDI note offset duplication draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant MIDI note offset duplication</button>}
      <small>Begin captures explicit note IDs and focuses a blank tick offset. Original timing, identity, order, memberships and one clip revision step must be safe. Each selected source produces one new note; original metadata stays recorded, new notes start at revision zero, and the clip advances once for the complete proposal. Reload keeps the same IDs and entered offset. Cancel clears every choice and field; a save attempt retires this capture and the next Begin starts blank.</small>
    </div>
    {draft && <>
      {fields.map(field => <label key={field.key}>{field.label}<input ref={field.key === 'offsetTicks' ? offsetInput : undefined} aria-label={field.label} type="number" min={field.min} max={field.max} step={field.step} value={settings[field.key]} disabled={busy} onChange={event => { const value = event.target.value; setSettings(previous => ({ ...previous, [field.key]: value })); setMessage(''); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }} /></label>)}
      {Object.values(settings).some(value => value.trim()) && !preview && <small role="status" aria-label="MIDI note offset duplication settings feedback">Enter a signed safe whole-tick offset. Every copied start and full end, total note capacity and one clip revision step must remain valid and exact.</small>}
      {preview && preview.offsetTicks === 0 && <small role="note" aria-label="MIDI note offset duplication overlap">Zero offset creates new copies at the original positions. Originals remain; overlapping notes can change playback.</small>}
      <dl className="variants-meter-scope" aria-label="Variant MIDI note offset duplication draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen track</dt><dd>{draft.track.name}</dd><dd>{draft.track.id}</dd><dd>{draft.track.kind} · revision {draft.track.revision}</dd></div><div><dt>Chosen MIDI clip</dt><dd>{draft.clip.name}</dd><dd>{draft.clip.id}</dd><dd>revision {draft.clip.revision}</dd></div>
        <div><dt>Recorded take lane</dt><dd>{lane?.name ?? 'Unlaned'}</dd><dd>{lane?.id ?? 'No lane binding'}</dd></div><div><dt>Selected notes</dt><dd>{draft.noteIds.length}</dd></div>
        <div><dt>Source phrase start</dt><dd>{sourceStart}</dd></div><div><dt>Source phrase end</dt><dd>{sourceEnd}</dd></div><div><dt>Proposed phrase start</dt><dd>{preview?.proposedStartTick ?? 'Enter ticks'}</dd></div><div><dt>Proposed phrase end</dt><dd>{preview?.proposedEndTick ?? 'Enter ticks'}</dd></div><div><dt>Authored tick offset</dt><dd>{settings.offsetTicks || 'Enter ticks'}</dd></div><div><dt>Exact copied tick offset</dt><dd>{preview?.offsetTicks ?? 'Enter ticks'}</dd></div><div><dt>New note copies</dt><dd>{preview?.canonicalNewNoteCount ?? 'Enter ticks'}</dd></div><div><dt>New note initial revision</dt><dd>{preview?.canonicalNewNoteRevision ?? 'Enter ticks'}</dd></div><div><dt>Original note metadata updates</dt><dd>{preview?.canonicalTouchedNoteCount ?? 'Enter ticks'}</dd></div><div><dt>Canonical clip revision steps when saved</dt><dd>{preview?.canonicalClipRevisionIncrement ?? 'Enter ticks'}</dd></div><div><dt>Audible clip/loop end</dt><dd>{audibleEnd}</dd></div>
      </dl>
      {preview && preview.proposedEndTick > audibleEnd && <small role="status" aria-label="MIDI offset duplication audible range">Some proposed notes are stored beyond the clip or loop playback range. The arrangement length stays unchanged.</small>}
      <div aria-label="Chosen variant MIDI note offset duplication originals">
        <RecordedOriginal row={draft.track} label="Chosen recorded MIDI offset duplication track" open />
        <RecordedOriginal row={draft.clip} label="Chosen recorded MIDI offset duplication clip" />
        <RecordedOriginal row={lane} label="Recorded MIDI offset duplication take lane or Unlaned" />
        <RecordedOriginal row={lanes} label="Recorded MIDI offset duplication lane set" />
        <RecordedOriginal row={clips} label="Recorded MIDI offset duplication track clips" />
        <RecordedOriginal row={ranges} label="Recorded MIDI offset duplication comp ranges" />
        <RecordedOriginal row={draft.noteIds} label="Captured offset duplication source note IDs" />
        <RecordedOriginal row={draft.notes} label="Captured offset duplication selected note originals" />
      </div>
      <details className="variants-text-detail"><summary>Proposed musical note offset duplication</summary><div aria-label="Captured MIDI note offset duplication preview">
        {preview ? <RecordedOriginal row={preview} label="Derived MIDI offset duplication musical values and timing" /> : <small>Enter a signed whole-tick offset to review proposed copies.</small>}
        <small>Linked musical rows keep caller selection order, which also determines the order of appended copies. Copies receive new identities when saved; every original record and its metadata stay recorded. Each new note starts at revision zero. The complete proposal advances the clip once. Original lengths stay recorded; copied starts and full ends must be exact. An explicit zero offset still creates new copies. Full originals remain separate.</small>
      </div></details>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured MIDI note offset duplication proposal frames">
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured complete MIDI note offset duplication originals</summary><div aria-label="Captured variant MIDI note offset duplication content">
        {(['tracks', 'clips', 'takeLanes', 'compSegments'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.context[kind]).length} originals</summary>
          {Object.values(draft.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured MIDI note offset duplication availability">This comparison cannot recapture the same chosen MIDI clip and note IDs with valid originals and memberships. Compare again, or Cancel to choose another phrase.</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || !preview || !preview.duplicatedCount} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); if (!event.nativeEvent.isComposing) void save(); } }} onClick={() => { void save(); }}>Save captured variant MIDI note offset duplication proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant MIDI note offset duplication draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="MIDI note offset duplication draft feedback" aria-live="polite">{message}</p>}
  </>;
}
