import { useEffect, useRef, useState } from 'react';
import type { AIMuseProject, MidiClip, MidiNote, ProjectTransaction } from '@aimuse/core';
import { transaction, type UiEditOptions } from './editor-helpers';
import { noteFromDraft, type MidiNoteDraft } from './midi-note-creation';

export function MidiNoteCreation({ project, clip, initial, onApply, onAdded, onCancel }: {
  project: AIMuseProject; clip: MidiClip; initial: MidiNoteDraft;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
  onAdded(note: MidiNote): void; onCancel(): void;
}) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const pending = useRef(false); const alive = useRef(true);
  const base = useRef<MidiClip | undefined>(clip);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { alive.current = true; first.current?.focus(); return () => { alive.current = false; }; }, []);
  const cancel = () => { if (!pending.current) onCancel(); };
  const add = async () => {
    if (pending.current) return;
    let note: MidiNote;
    try { note = noteFromDraft(draft); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); return; }
    const snapshot = base.current ?? clip;
    pending.current = true; setBusy(true); setError('');
    try {
      const done = await onApply(transaction(project, 'Add MIDI note', [{ kind: 'midi.note.add', clipId: snapshot.id, note, expectedRevision: snapshot.revision }]), { preserveRevisions: true });
      if (!alive.current) return;
      if (done) onAdded(note);
      else { base.current = undefined; setError('Note was not added. Your draft is kept; review the clip and try again.'); }
    } catch (cause) {
      if (alive.current) { base.current = undefined; setError(`${cause instanceof Error ? cause.message : String(cause)} Your draft is kept; review the clip and try again.`); }
    } finally { pending.current = false; if (alive.current) setBusy(false); }
  };
  const field = (key: keyof MidiNoteDraft, label: string, accessible: string, min: number, max: number) => <label>{label}<input ref={key === 'startTick' ? first : undefined} type="number" step="1" min={min} max={max} value={draft[key]} aria-label={`New note ${accessible}`} disabled={busy} onChange={event => setDraft(previous => ({ ...previous, [key]: event.target.value }))} /></label>;
  const endTick = Number(draft.startTick) + Number(draft.durationTicks);
  const audibleLength = clip.loopEnabled ? clip.loopLengthTicks ?? clip.durationTicks : clip.durationTicks;
  return <form className="midi-note-creation" aria-label="Create MIDI note" noValidate onSubmit={event => { event.preventDefault(); void add(); }} onKeyDown={event => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) { if (event.key === 'Enter') event.preventDefault(); return; }
    if (event.key === 'Escape') { event.preventDefault(); cancel(); }
  }}>
    <div className="midi-note-properties midi-note-create-fields">
      {field('startTick', 'Start (tick)', 'start tick', 0, Number.MAX_SAFE_INTEGER - 1)}
      {field('durationTicks', 'Length (tick)', 'length ticks', 1, Number.MAX_SAFE_INTEGER - Number(draft.startTick || 0))}
      {field('pitch', 'Pitch (MIDI)', 'pitch', 0, 127)}
      {field('velocity', 'Velocity', 'velocity', 0, 127)}
      {field('channel', 'Channel', 'channel', 1, 16)}
      <button type="submit" aria-label="Create MIDI note" disabled={busy}>{busy ? 'Adding…' : 'Create'}</button>
      <button type="button" aria-label="Cancel MIDI note creation" disabled={busy} onClick={cancel}>Cancel</button>
    </div>
    {error ? <p className="midi-note-hint" role="alert">{error}</p> : <p className="midi-note-hint">Exact values · Enter creates · Escape cancels{endTick > audibleLength ? ' · This note extends beyond the clip or loop playback range.' : ''}</p>}
  </form>;
}
