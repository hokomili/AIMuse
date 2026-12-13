import { useDraftSubmission, reviewChanged, useDraftCancel } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import { humanVariantMidiNotePhraseRemovalPreview } from '../common/human-variants';
import type { VariantReview } from './variant-dialog-model';
import { captureMidiNoteGroupDraft, midiNoteGroupDraftContext, midiNoteGroupEditRequest, type MidiNoteGroupDraftCapture } from './variant-midi-note-group-drafts';

type PhraseRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-midi-notes' }>;
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  const [expanded, setExpanded] = useState(open);
  return <details className="variants-text-detail" open={expanded} onToggle={event => { const next = event.currentTarget.open; if (next !== expanded) setExpanded(next); }}><summary>{label}</summary>
    {expanded && <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>}
  </details>;
}
export function VariantMidiNotePhraseRemovalDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant MIDI note phrase removal proposal draft" summary="Remove variant MIDI notes"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: PhraseRemovalRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<MidiNoteGroupDraftCapture>(), [trackId, setTrackId] = useState(''), [clipId, setClipId] = useState('');
  const [noteIds, setNoteIds] = useState<string[]>([]), [notePage, setNotePage] = useState(0);
  const removeButton = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) removeButton.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return { context: midiNoteGroupDraftContext('delete-midi-notes', review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.context ?? available.context;
  const tracks = originals ? Object.values(originals.tracks).filter(row => row.kind === 'midi' || row.kind === 'instrument') : [];
  const choice = draft?.track.id ?? (tracks.some(row => row.id === trackId) ? trackId : '');
  const trackClips = originals ? Object.values(originals.clips).filter(row => row.trackId === choice && row.kind === 'midi') : [];
  const clipChoice = draft?.clip.id ?? (trackClips.some(row => row.id === clipId) ? clipId : '');
  const selectedIds = draft?.noteIds ?? noteIds, sourceClip = originals?.clips[clipChoice];
  const sourceOrder = sourceClip?.kind === 'midi' ? sourceClip.noteOrder : [], maxPage = Math.max(0, Math.ceil(sourceOrder.length / 128) - 1), page = Math.min(notePage, maxPage);
  const shownNotes = sourceClip?.kind === 'midi' ? sourceOrder.slice(page * 128, (page + 1) * 128).flatMap((id, index) => Object.hasOwn(sourceClip.notes, id) ? [{ note: sourceClip.notes[id], index: page * 128 + index }] : []) : [];
  const fresh = useMemo(() => { try { return choice && clipChoice ? captureMidiNoteGroupDraft('delete-midi-notes', review, project, variant, choice, clipChoice, selectedIds) : undefined; } catch { return undefined; } }, [review, project, variant, choice, clipChoice, selectedIds]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.track) !== JSON.stringify(fresh.track) || JSON.stringify(draft.clip) !== JSON.stringify(fresh.clip)
    || JSON.stringify(draft.noteIds) !== JSON.stringify(fresh.noteIds) || JSON.stringify(draft.notes) !== JSON.stringify(fresh.notes)
    || reviewChanged(draft, fresh)));
  const preview = useMemo(() => { try { return draft ? humanVariantMidiNotePhraseRemovalPreview(draft.clip, draft.noteIds) : undefined; } catch { return undefined; } }, [draft]);
  const load = () => { if (busy || pending.current || !fresh) return; setTrackId(fresh.track.id); setClipId(fresh.clip.id); setNoteIds([...fresh.noteIds]); setDraft(fresh); setMessage(''); };
  const clearNotes = () => { setNoteIds([]); setNotePage(0); setMessage(''); };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setTrackId(''); setClipId(''); clearNotes(); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !preview || !preview.removedCount) return;
    if (changed) { setMessage('The recorded track, clip, selected notes, memberships, comp ranges or comparison changed. Reload the full originals and same selected notes before removing.'); return; }
    let request: PhraseRemovalRequest;
    try { request = midiNoteGroupEditRequest('delete-midi-notes', draft, project, variant, []); }
    catch { setMessage('Compare this active variant again and reload complete recorded notes with safe original timing, order and clip revision steps.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); setNoteIds([]); setNotePage(0); },
      'Variant MIDI note removal was not confirmed. Compare again and explicitly choose recorded notes before another proposal.');
  };
  const lanes = draft ? Object.values(draft.context.takeLanes).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const clips = draft ? Object.values(draft.context.clips).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const ranges = draft ? Object.values(draft.context.compSegments).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const lane = draft?.clip.takeLaneId ? draft.context.takeLanes[draft.clip.takeLaneId] : null;
  const sourceStart = draft ? Math.min(...draft.notes.map(note => note.startTick)) : 0, sourceEnd = draft ? Math.max(...draft.notes.map(note => note.startTick + note.durationTicks)) : 0;
  const audibleEnd = draft ? Math.min(draft.clip.durationTicks, draft.clip.loopEnabled ? draft.clip.loopLengthTicks ?? draft.clip.durationTicks : draft.clip.durationTicks) : 0;
  useDraftCancel(draft ? cancel : undefined);
  return <>
    <small>Choose a recorded MIDI or instrument track, one MIDI clip and 1–512 source notes. Review complete originals and the exact removal scope. One atomic proposal removes only those records in caller selection order. Every surviving note and its recorded order, controllers, bends, clip settings, loop and arrangement length stay recorded. The clip receives one revision step per removed note; deleted notes receive no metadata update. Undo restores previous notes.</small>
    <small role="note" aria-label="MIDI note phrase removal instrument scope">Controllers, bends and instrument assignments stay recorded. Stored notes outside the clip or loop can also be selected for removal.</small>
    <label>Compared variant track for MIDI note phrase removal<select aria-label="Compared variant track for MIDI note phrase removal" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !tracks.length} onChange={event => { setTrackId(event.target.value); setClipId(''); clearNotes(); }}>
      <option value="">{tracks.length ? 'Choose a compared MIDI or instrument track.' : available.supported ? 'Compared variant has no supported recorded tracks.' : 'Compare to obtain complete originals.'}</option>
      {tracks.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <label>Compared variant MIDI clip for note phrase removal<select aria-label="Compared variant MIDI clip for note phrase removal" value={clipChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !choice || !trackClips.length} onChange={event => { setClipId(event.target.value); clearNotes(); }}>
      <option value="">{trackClips.length ? 'Choose a recorded MIDI clip.' : 'This track has no recorded MIDI clips.'}</option>
      {trackClips.map(row => <option key={row.id} value={row.id}>{row.name} · {row.id}</option>)}
    </select></label>
    {!draft && <fieldset aria-label="Recorded source notes for variant note phrase removal" disabled={busy || !clipChoice} style={{ minWidth: 0, margin: 0 }}>
      <legend>Choose source MIDI notes · {noteIds.length} selected</legend>
      <small>Explicit selection order is retained and recorded note order stays unchanged. At most 512 notes may be removed in one proposal.</small>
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
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant MIDI note phrase removal draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant MIDI note phrase removal</button>}
      <small>Begin captures explicit IDs and focuses Remove. Invalid source timing, orders, memberships or the complete clip revision budget withhold capture. Safe-maximum note revisions are allowed because deleted records receive no metadata update. Reload keeps the same IDs. Cancel clears every choice; any removal attempt retires the draft and clears selected notes.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant MIDI note phrase removal draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen track</dt><dd>{draft.track.name}</dd><dd>{draft.track.id}</dd><dd>{draft.track.kind} · revision {draft.track.revision}</dd></div><div><dt>Chosen MIDI clip</dt><dd>{draft.clip.name}</dd><dd>{draft.clip.id}</dd><dd>revision {draft.clip.revision}</dd></div>
        <div><dt>Recorded take lane</dt><dd>{lane?.name ?? 'Unlaned'}</dd><dd>{lane?.id ?? 'No lane binding'}</dd></div><div><dt>Selected notes</dt><dd>{draft.noteIds.length}</dd></div>
        <div><dt>Source phrase start</dt><dd>{sourceStart}</dd></div><div><dt>Source phrase end</dt><dd>{sourceEnd}</dd></div><div><dt>Records selected for removal</dt><dd>{preview?.removedCount ?? 'Unavailable'}</dd></div><div><dt>Remaining recorded notes</dt><dd>{preview?.remainingNoteCount ?? 'Unavailable'}</dd></div><div><dt>Note metadata updates</dt><dd>{preview?.canonicalTouchedNoteCount ?? 'Unavailable'}</dd></div><div><dt>Canonical clip revision steps when saved</dt><dd>{preview?.canonicalClipRevisionIncrement ?? 'Unavailable'}</dd></div><div><dt>Audible clip/loop end</dt><dd>{audibleEnd}</dd></div>
      </dl>
      {preview && preview.sourceEndTick > audibleEnd && <small role="status" aria-label="MIDI removal stored source range">Some selected notes are stored beyond the clip or loop playback range. Removal keeps the arrangement length unchanged.</small>}
      <div aria-label="Chosen variant MIDI note phrase removal originals">
        <RecordedOriginal row={draft.track} label="Chosen recorded MIDI removal track" open />
        <RecordedOriginal row={draft.clip} label="Chosen recorded MIDI removal clip" />
        <RecordedOriginal row={lane} label="Recorded MIDI removal take lane or Unlaned" />
        <RecordedOriginal row={lanes} label="Recorded MIDI removal lane set" />
        <RecordedOriginal row={clips} label="Recorded MIDI removal track clips" />
        <RecordedOriginal row={ranges} label="Recorded MIDI removal comp ranges" />
        <RecordedOriginal row={draft.noteIds} label="Captured removal source note IDs" />
        <RecordedOriginal row={draft.notes} label="Captured removal selected note originals" />
      </div>
      <details className="variants-text-detail"><summary>Recorded notes selected for removal</summary><div aria-label="Captured MIDI note phrase removal preview">
        {preview ? <RecordedOriginal row={preview} label="Derived MIDI removal scope" /> : <small>Capture valid complete recorded notes to review their removal.</small>}
        <small>Linked musical rows identify only the captured source records. Remaining order and count retain every unselected note. No new note identity or value is inferred. Note metadata updates remain zero; clip revision steps equal the removal count.</small>
      </div></details>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured MIDI note phrase removal proposal frames">
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured complete MIDI note phrase removal originals</summary><div aria-label="Captured variant MIDI note phrase removal content">
        {(['tracks', 'clips', 'takeLanes', 'compSegments'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.context[kind]).length} originals</summary>
          {Object.values(draft.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured MIDI note phrase removal availability">This comparison cannot recapture the same chosen MIDI clip and note IDs with valid originals and memberships. Compare again, or Cancel to choose another phrase.</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={removeButton} type="button" className="primary" disabled={busy || !draft || unavailable || !preview || !preview.removedCount} onClick={() => { void save(); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }}>Remove captured variant MIDI notes</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant MIDI note phrase removal draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="MIDI note phrase removal draft feedback" aria-live="polite">{message}</p>}
  </>;
}
