import { useDraftSubmission, reviewChanged, useDraftCancel } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest } from '../common/human-variants';
import type { VariantReview } from './variant-dialog-model';
import { captureMidiNoteGroupDraft, midiNoteGroupDraftContext, midiNoteGroupEditRequest, type MidiNoteGroupClip, type MidiNoteGroupDraftAction, type MidiNoteGroupDraftCapture } from './variant-midi-note-group-drafts';

// One shared editor for the MIDI note group edits: transpose, quantize, humanize, arpeggiate, legato, move, resize and
// shift velocities. Each MidiNoteGroupEditor in variant-midi-note-group-editors.ts replaces one copied component; the
// markup, checks and messages are unchanged.

/** The authored settings as typed, keyed by field. */
export type MidiNoteGroupSettings = Record<string, string>;
type SettingsText = MidiNoteGroupSettings;
type Request = Extract<HumanVariantRequest, { action: MidiNoteGroupDraftAction }>;
/** A number input for one authored setting. The first field takes focus when a draft begins. */
export interface MidiNoteGroupField { key: string; label: string; min: number; max: number; step: number | 'any' }
/** One editor. V is its preview of the selected notes under the authored settings. */
export interface MidiNoteGroupEditorSpec<V extends { changedCount: number }> {
  action: MidiNoteGroupDraftAction;
  /** Names the edit in the labels, buttons and messages. */
  noun: string;
  summary: string;
  help: string;
  /** The note on what instruments make of the edit, if the editor has one. */
  instrument?: string;
  selectionHelp: string;
  beginHelp: string;
  fields: MidiNoteGroupField[];
  /** The preview for complete settings, or undefined for settings it refuses before previewing. It may also throw. */
  preview(clip: MidiNoteGroupClip, noteIds: string[], settings: MidiNoteGroupSettings): V | undefined;
  /** The authored values the request is built from, in the old request producer's order. */
  values(preview: V): unknown[];
  settingsFeedback: string;
  noChanges: string;
  /** The rows between the source phrase and the audible end, as label and value. */
  rows(preview: V | undefined, settings: MidiNoteGroupSettings): [label: string, value: string | number][];
  /** The stored end compared with the clip or loop playback end. */
  end(preview: V, sourceEnd: number): number;
  /** Which notes the audible-range warning names: selected, quantized or proposed. */
  audibleNotes: string;
  previewEmpty: string;
  previewHelp: string;
  /** Shown when the captured originals changed before saving. */
  staleSave: string;
  /** Shown when no strict request can be built from the draft. */
  requestFailed: string;
  /** Escape in the editor cancels a draft, and Enter on the save button saves. */
  keys?: boolean;
}
export type MidiNoteGroupEditor = MidiNoteGroupEditorSpec<any>;
function wordingOf(editor: MidiNoteGroupEditor) {
  const noun = editor.noun;
  return {
    notConfirmed: `Variant MIDI note ${noun} was not confirmed. Compare again before drafting another proposal.`,
    title: `Variant MIDI note ${noun} proposal draft`,
    instrument: `MIDI note ${noun} instrument scope`,
    track: `Compared variant track for MIDI note ${noun}`,
    clip: `Compared variant MIDI clip for note ${noun}`,
    notes: `Recorded source notes for variant note ${noun}`,
    begin: `Begin variant MIDI note ${noun} draft`,
    reload: `Reload compared variant MIDI note ${noun}`,
    settingsFeedback: `MIDI note ${noun} settings feedback`,
    noChanges: `MIDI note ${noun} no changes`,
    scope: `Variant MIDI note ${noun} draft scope`,
    audible: `MIDI ${noun} audible range`,
    audibleText: `Some ${editor.audibleNotes} notes are stored beyond the clip or loop playback range. The arrangement length stays unchanged.`,
    originals: `Chosen variant MIDI note ${noun} originals`,
    chosenTrack: `Chosen recorded MIDI ${noun} track`,
    chosenClip: `Chosen recorded MIDI ${noun} clip`,
    lane: `Recorded MIDI ${noun} take lane or Unlaned`,
    lanes: `Recorded MIDI ${noun} lane set`,
    trackClips: `Recorded MIDI ${noun} track clips`,
    ranges: `Recorded MIDI ${noun} comp ranges`,
    noteIds: `Captured ${noun} source note IDs`,
    selectedNotes: `Captured ${noun} selected note originals`,
    proposed: `Proposed musical note ${noun}`,
    preview: `Captured MIDI note ${noun} preview`,
    derived: `Derived MIDI ${noun} musical values and timing`,
    frames: `Captured MIDI note ${noun} proposal frames`,
    complete: `Captured complete MIDI note ${noun} originals`,
    content: `Captured variant MIDI note ${noun} content`,
    availability: `Captured MIDI note ${noun} availability`,
    save: `Save captured variant MIDI note ${noun} proposal`,
    cancel: `Cancel variant MIDI note ${noun} draft`,
    feedback: `MIDI note ${noun} draft feedback`,
  };
}
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  const [expanded, setExpanded] = useState(open);
  return <details className="variants-text-detail" open={expanded} onToggle={event => { const next = event.currentTarget.open; if (next !== expanded) setExpanded(next); }}><summary>{label}</summary>
    {expanded && <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>}
  </details>;
}
export function MidiNoteGroupDraft(props: Parameters<typeof Fields>[0]) {
  const editor = props.editor, w = wordingOf(editor);
  return <DraftPanel label={w.title} summary={editor.summary}><Fields {...props} /></DraftPanel>;
}

function Fields({ editor, project, variant, review, disabled, onSave }: {
  editor: MidiNoteGroupEditor; project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: Request): Promise<void>;
}) {
  const w = wordingOf(editor), fields = editor.fields, blankSettings = (): SettingsText => Object.fromEntries(fields.map(field => [field.key, '']));
  const [draft, setDraft] = useState<MidiNoteGroupDraftCapture>(), [trackId, setTrackId] = useState(''), [clipId, setClipId] = useState('');
  const [noteIds, setNoteIds] = useState<string[]>([]), [notePage, setNotePage] = useState(0), [settings, setSettings] = useState<SettingsText>(blankSettings);
  const firstInput = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) firstInput.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return { context: midiNoteGroupDraftContext(editor.action, review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [editor.action, review, project, variant]);
  const originals = draft?.context ?? available.context;
  const tracks = originals ? Object.values(originals.tracks).filter(row => row.kind === 'midi' || row.kind === 'instrument') : [];
  const choice = draft?.track.id ?? (tracks.some(row => row.id === trackId) ? trackId : '');
  const trackClips = originals ? Object.values(originals.clips).filter(row => row.trackId === choice && row.kind === 'midi') : [];
  const clipChoice = draft?.clip.id ?? (trackClips.some(row => row.id === clipId) ? clipId : '');
  const selectedIds = draft?.noteIds ?? noteIds, sourceClip = originals?.clips[clipChoice];
  const sourceOrder = sourceClip?.kind === 'midi' ? sourceClip.noteOrder : [], maxPage = Math.max(0, Math.ceil(sourceOrder.length / 128) - 1), page = Math.min(notePage, maxPage);
  const shownNotes = sourceClip?.kind === 'midi' ? sourceOrder.slice(page * 128, (page + 1) * 128).flatMap((id, index) => Object.hasOwn(sourceClip.notes, id) ? [{ note: sourceClip.notes[id], index: page * 128 + index }] : []) : [];
  const fresh = useMemo(() => { try { return choice && clipChoice ? captureMidiNoteGroupDraft(editor.action, review, project, variant, choice, clipChoice, selectedIds) : undefined; } catch { return undefined; } }, [editor.action, review, project, variant, choice, clipChoice, selectedIds]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.track) !== JSON.stringify(fresh.track) || JSON.stringify(draft.clip) !== JSON.stringify(fresh.clip)
    || JSON.stringify(draft.noteIds) !== JSON.stringify(fresh.noteIds) || JSON.stringify(draft.notes) !== JSON.stringify(fresh.notes)
    || reviewChanged(draft, fresh)));
  const preview = useMemo(() => { try {
    if (!draft || Object.values(settings).some(value => !value.trim())) return undefined;
    return editor.preview(draft.clip, draft.noteIds, settings);
  } catch { return undefined; } }, [editor, draft, settings]);
  const load = () => { if (busy || pending.current || !fresh) return; setTrackId(fresh.track.id); setClipId(fresh.clip.id); setNoteIds([...fresh.noteIds]); if (!draft) setSettings(blankSettings()); setDraft(fresh); setMessage(''); };
  const clearNotes = () => { setNoteIds([]); setNotePage(0); setSettings(blankSettings()); setMessage(''); };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setTrackId(''); setClipId(''); clearNotes(); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !preview || !preview.changedCount) return;
    if (changed) { setMessage(editor.staleSave); return; }
    let request: Request;
    try { request = midiNoteGroupEditRequest(editor.action, draft, project, variant, editor.values(preview)); }
    catch { setMessage(editor.requestFailed); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      w.notConfirmed);
  };
  const lanes = draft ? Object.values(draft.context.takeLanes).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const clips = draft ? Object.values(draft.context.clips).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const ranges = draft ? Object.values(draft.context.compSegments).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const lane = draft?.clip.takeLaneId ? draft.context.takeLanes[draft.clip.takeLaneId] : null;
  const sourceStart = draft ? Math.min(...draft.notes.map(note => note.startTick)) : 0, sourceEnd = draft ? Math.max(...draft.notes.map(note => note.startTick + note.durationTicks)) : 0;
  const audibleEnd = draft ? Math.min(draft.clip.durationTicks, draft.clip.loopEnabled ? draft.clip.loopLengthTicks ?? draft.clip.durationTicks : draft.clip.durationTicks) : 0;
  useDraftCancel(editor.keys && draft ? cancel : undefined);
  return <>
    <small>{editor.help}</small>
    {editor.instrument && <small role="note" aria-label={w.instrument}>{editor.instrument}</small>}
    <label>{w.track}<select aria-label={w.track} value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !tracks.length} onChange={event => { setTrackId(event.target.value); setClipId(''); clearNotes(); }}>
      <option value="">{tracks.length ? 'Choose a compared MIDI or instrument track.' : available.supported ? 'Compared variant has no supported recorded tracks.' : 'Compare to obtain complete originals.'}</option>
      {tracks.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <label>{w.clip}<select aria-label={w.clip} value={clipChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !choice || !trackClips.length} onChange={event => { setClipId(event.target.value); clearNotes(); }}>
      <option value="">{trackClips.length ? 'Choose a recorded MIDI clip.' : 'This track has no recorded MIDI clips.'}</option>
      {trackClips.map(row => <option key={row.id} value={row.id}>{row.name} · {row.id}</option>)}
    </select></label>
    {!draft && <fieldset aria-label={w.notes} disabled={busy || !clipChoice} style={{ minWidth: 0, margin: 0 }}>
      <legend>Choose source MIDI notes · {noteIds.length} selected</legend>
      <small>{editor.selectionHelp}</small>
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
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>{w.begin}</button> : <button type="button" disabled={busy || !fresh} onClick={load}>{w.reload}</button>}
      <small>{editor.beginHelp}</small>
    </div>
    {draft && <>
      {fields.map(field => <label key={field.key}>{field.label}<input ref={field.key === fields[0].key ? firstInput : undefined} aria-label={field.label} type="number" min={field.min} max={field.max} step={field.step} value={settings[field.key]} disabled={busy} onChange={event => { const value = event.target.value; setSettings(previous => ({ ...previous, [field.key]: value })); setMessage(''); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }} /></label>)}
      {Object.values(settings).some(value => value.trim()) && !preview && <small role="status" aria-label={w.settingsFeedback}>{editor.settingsFeedback}</small>}
      {preview && !preview.changedCount && <small role="status" aria-label={w.noChanges}>{editor.noChanges}</small>}
      <dl className="variants-meter-scope" aria-label={w.scope}>
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen track</dt><dd>{draft.track.name}</dd><dd>{draft.track.id}</dd><dd>{draft.track.kind} · revision {draft.track.revision}</dd></div><div><dt>Chosen MIDI clip</dt><dd>{draft.clip.name}</dd><dd>{draft.clip.id}</dd><dd>revision {draft.clip.revision}</dd></div>
        <div><dt>Recorded take lane</dt><dd>{lane?.name ?? 'Unlaned'}</dd><dd>{lane?.id ?? 'No lane binding'}</dd></div><div><dt>Selected notes</dt><dd>{draft.noteIds.length}</dd></div>
        <div><dt>Source phrase start</dt><dd>{sourceStart}</dd></div><div><dt>Source phrase end</dt><dd>{sourceEnd}</dd></div>{editor.rows(preview, settings).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}<div><dt>Audible clip/loop end</dt><dd>{audibleEnd}</dd></div>
      </dl>
      {preview && editor.end(preview, sourceEnd) > audibleEnd && <small role="status" aria-label={w.audible}>{w.audibleText}</small>}
      <div aria-label={w.originals}>
        <RecordedOriginal row={draft.track} label={w.chosenTrack} open />
        <RecordedOriginal row={draft.clip} label={w.chosenClip} />
        <RecordedOriginal row={lane} label={w.lane} />
        <RecordedOriginal row={lanes} label={w.lanes} />
        <RecordedOriginal row={clips} label={w.trackClips} />
        <RecordedOriginal row={ranges} label={w.ranges} />
        <RecordedOriginal row={draft.noteIds} label={w.noteIds} />
        <RecordedOriginal row={draft.notes} label={w.selectedNotes} />
      </div>
      <details className="variants-text-detail"><summary>{w.proposed}</summary><div aria-label={w.preview}>
        {preview ? <RecordedOriginal row={preview} label={w.derived} /> : <small>{editor.previewEmpty}</small>}
        <small>{editor.previewHelp}</small>
      </div></details>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label={w.frames}>
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>{w.complete}</summary><div aria-label={w.content}>
        {(['tracks', 'clips', 'takeLanes', 'compSegments'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.context[kind]).length} originals</summary>
          {Object.values(draft.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label={w.availability}>This comparison cannot recapture the same chosen MIDI clip and note IDs with valid originals and memberships. Compare again, or Cancel to choose another phrase.</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || !preview || !preview.changedCount} onKeyDown={editor.keys ? event => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); if (!event.nativeEvent.isComposing) void save(); } } : undefined} onClick={() => { void save(); }}>{w.save}</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>{w.cancel}</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label={w.feedback} aria-live="polite">{message}</p>}
  </>;
}
