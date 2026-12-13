import { useEffect, useRef, useState } from 'react';
import type { AIMuseProject, MidiClip, ProjectTransaction } from '@aimuse/core';
import { transaction, type UiEditOptions } from './editor-helpers';
import { duplicateNotePhrase, type NotePhrase } from './midi-note-duplication';

export function MidiNoteDuplication({ project, clip, capturedClip, phrase, mode = 'duplicate', initialDestination, onApply, onAdded, onCancel }: {
  project: AIMuseProject; clip: MidiClip; capturedClip: MidiClip; phrase: NotePhrase; mode?: 'duplicate' | 'paste'; initialDestination?: number;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
  onAdded(ids: string[]): void; onCancel(): void;
}) {
  const paste = mode === 'paste';
  const [destination, setDestination] = useState(String(initialDestination ?? phrase.endTick));
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const pending = useRef(false); const alive = useRef(true); const base = useRef<MidiClip | undefined>(capturedClip);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { alive.current = true; first.current?.focus(); return () => { alive.current = false; }; }, []);
  const cancel = () => { if (!pending.current) onCancel(); };
  const duplicate = async () => {
    if (pending.current) return;
    let copied: ReturnType<typeof duplicateNotePhrase>;
    try { copied = duplicateNotePhrase(base.current ?? clip, phrase, destination); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); return; }
    pending.current = true; setBusy(true); setError('');
    const retained = `Your captured notes and destination are kept. Retry uses the current clip; cancel and reopen to ${paste ? 'read the clipboard again' : 'recapture changed notes'}.`;
    try {
      const done = await onApply(transaction(project, paste ? 'Paste MIDI notes' : 'Duplicate MIDI notes', copied.operations), { preserveRevisions: true });
      if (!alive.current) return;
      if (done) onAdded(copied.notes.map(note => note.id));
      else { base.current = undefined; setError(`Notes were not ${paste ? 'pasted' : 'duplicated'}. ${retained}`); }
    } catch (cause) { if (alive.current) { base.current = undefined; setError(`${cause instanceof Error ? cause.message : String(cause)} ${retained}`); } }
    finally { pending.current = false; if (alive.current) setBusy(false); }
  };
  const span = phrase.endTick - phrase.startTick;
  const audibleLength = Math.min(clip.durationTicks, clip.loopEnabled ? clip.loopLengthTicks ?? clip.durationTicks : clip.durationTicks);
  return <form className="midi-note-creation" aria-label={paste ? 'Paste MIDI phrase' : 'Duplicate MIDI phrase'} noValidate onSubmit={event => { event.preventDefault(); void duplicate(); }} onKeyDown={event => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) { if (event.key === 'Enter') event.preventDefault(); return; }
    if (event.key === 'Escape') { event.preventDefault(); cancel(); }
  }}>
    <div className="midi-note-properties midi-note-duplicate-fields">
      <label>Copy phrase to tick<input ref={first} type="number" step="1" min="0" max={Number.MAX_SAFE_INTEGER - span} aria-label={paste ? 'Paste phrase start tick' : 'Duplicate phrase start tick'} value={destination} disabled={busy} onChange={event => setDestination(event.target.value)} /></label>
      <span>{phrase.notes.length} captured notes · {span} ticks</span>
      <button type="submit" aria-label={paste ? 'Insert pasted MIDI notes' : 'Create MIDI duplicates'} disabled={busy}>{busy ? 'Inserting…' : paste ? 'Paste' : 'Duplicate'}</button>
      <button type="button" aria-label={paste ? 'Cancel MIDI paste' : 'Cancel MIDI duplication'} disabled={busy} onClick={cancel}>Cancel</button>
    </div>
    {error ? <p className="midi-note-hint" role="alert">{error}</p> : <p className="midi-note-hint">Exact start · Notes only · Enter {paste ? 'pastes' : 'duplicates'} · Escape cancels{Number(destination) + span > audibleLength ? ' · Copies extend beyond the clip or loop playback range.' : ''}</p>}
  </form>;
}
