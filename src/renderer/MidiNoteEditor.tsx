import { useRef, useState } from 'react';
import type { AIMuseProject, MidiClip, ProjectTransaction } from '@aimuse/core';
import { CommitNumberInput } from './CommitControls';
import { transaction, type UiEditOptions } from './editor-helpers';
import { drumNoteLabel, drumNoteLabels } from './drum-note-labels';
import { noteGroupProperty, type NoteProperty } from './midi-note-group';

export function MidiNoteEditor({ project, clip, selectedNoteIds, selectedNoteId, onSelectNote, onDelete, onApply, disabled, notify }: { project: AIMuseProject; clip: MidiClip; selectedNoteIds: string[]; selectedNoteId?: string; onSelectNote(id?: string): void; onDelete(): void; onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>; disabled: boolean; notify(message: string): void }) {
  const note = selectedNoteId ? clip.notes[selectedNoteId] : undefined;
  const drumLabels = drumNoteLabels(project, clip.trackId);
  const pending = useRef(false); const [busy, setBusy] = useState(false); const [resetKey, setResetKey] = useState(0);
  const base = useRef<{ clip: MidiClip; ids: string[]; primaryId?: string } | undefined>(undefined);
  const capture = () => { base.current = { clip, ids: selectedNoteIds, primaryId: selectedNoteId }; };
  const update = async (property: NoteProperty, value: number) => {
    if (!note || pending.current) return;
    const snapshot = base.current ?? { clip, ids: selectedNoteIds, primaryId: selectedNoteId };
    pending.current = true; setBusy(true);
    try {
      const operations = noteGroupProperty(snapshot.clip, snapshot.ids, snapshot.primaryId!, property, value);
      if (operations.length) await onApply(transaction(project, snapshot.ids.length > 1 ? 'Edit MIDI notes' : 'Edit MIDI note', operations), { preserveRevisions: true });
    } catch (cause) { notify(cause instanceof Error ? cause.message : String(cause)); }
    finally { pending.current = false; setBusy(false); setResetKey(value => value + 1); }
  };
  const input = (property: NoteProperty, label: string, value: number, min: number, max: number, convert = (next: number) => next) => <CommitNumberInput aria-label={label} min={min} max={max} integer value={value} disabled={!note || disabled || busy} resetKey={resetKey} commitUnchanged={selectedNoteIds.length > 1} onFocus={capture} onCommit={next => void update(property, convert(next))} />;
  return <><div className="midi-note-properties" role="group" aria-label="MIDI note properties">
    <label>Note<select aria-label="Selected MIDI note" value={note?.id ?? ''} disabled={disabled || busy} onChange={event => onSelectNote(event.target.value || undefined)}><option value="">Choose a note</option>{clip.noteOrder.map(id => clip.notes[id]).filter(Boolean).map(value => <option key={value.id} value={value.id}>{drumLabels ? drumNoteLabel(drumLabels, value.pitch) : `MIDI ${value.pitch}`} · tick {value.startTick}</option>)}</select></label>
    {drumLabels ? <label>Pad<select title={note ? drumNoteLabel(drumLabels, note.pitch) : 'Choose a note first'} aria-label="Drum note pad" value={note?.pitch ?? 36} disabled={!note || disabled || busy} onFocus={capture} onChange={event => void update('pitch', Number(event.target.value))}>{Array.from({ length: 128 }, (_, pitch) => <option key={pitch} value={pitch}>{drumNoteLabel(drumLabels, pitch)}</option>)}</select></label> : <label>Pitch{input('pitch', 'MIDI note pitch', note?.pitch ?? 60, 0, 127)}</label>}
    <label>Start (tick){input('startTick', 'MIDI note start tick', note?.startTick ?? 0, 0, Number.MAX_SAFE_INTEGER)}</label>
    <label>Length (tick){input('durationTicks', 'MIDI note length ticks', note?.durationTicks ?? 480, 1, Number.MAX_SAFE_INTEGER)}</label>
    <label>Velocity{input('velocity', 'MIDI note velocity', Math.round((note?.velocity ?? 0.8) * 127), 0, 127, value => value / 127)}</label>
    <label>Channel{input('channel', 'MIDI note channel', (note?.channel ?? 0) + 1, 1, 16, value => value - 1)}</label>
    <button aria-label={selectedNoteIds.length > 1 ? 'Delete selected MIDI notes' : 'Delete selected MIDI note'} disabled={!note || disabled || busy} onClick={onDelete}>Delete</button>
  </div>{selectedNoteIds.length > 1 && <p className="midi-note-hint">Values show the active note. Pitch, Start and Length shift the whole selection; Velocity and Channel set every selected note.</p>}{drumLabels && <p className="midi-note-hint">Drum Rack: note numbers choose samples. Note length does not cut one-shots.</p>}{note && note.startTick + note.durationTicks > clip.durationTicks && <p className="midi-note-hint">This note extends past the clip. Increase Length in the Inspector to hear its full duration.</p>}</>;
}
