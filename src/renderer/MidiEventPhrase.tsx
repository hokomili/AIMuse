import { useEffect, useRef, useState } from 'react';
import type { AIMuseProject, MidiClip, ProjectTransaction } from '@aimuse/core';
import type { MidiEventClipboard } from '../common/midi-event-clipboard';
import { insertMidiEventPhrase } from './midi-event-phrase';
import { transaction, type UiEditOptions } from './editor-helpers';

export interface MidiEventPhraseDraft { clip: MidiClip; phrase: MidiEventClipboard; mode: 'paste' | 'duplicate'; destination: number }
export function MidiEventPhrase({ project, clip, draft, onApply, onAdded, onCancel }: {
  project: AIMuseProject; clip: MidiClip; draft: MidiEventPhraseDraft;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>; onAdded(ids: string[]): void; onCancel(): void;
}) {
  const [destination, setDestination] = useState(Number.isSafeInteger(draft.destination) ? String(draft.destination) : ''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const pending = useRef(false); const base = useRef<MidiClip | undefined>(draft.clip); const alive = useRef(true); const input = useRef<HTMLInputElement>(null);
  useEffect(() => { alive.current = true; input.current?.focus(); return () => { alive.current = false; }; }, []);
  const submit = async () => {
    if (pending.current) return;
    let insertion: ReturnType<typeof insertMidiEventPhrase>;
    try { insertion = insertMidiEventPhrase(base.current ?? clip, draft.phrase, draft.phrase.kind, destination); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); return; }
    pending.current = true; setBusy(true); setError('');
    const retained = 'Captured events and destination are kept. Retry uses the current clip; cancel and reopen to recapture the phrase.';
    try {
      const done = await onApply(transaction(project, draft.mode === 'paste' ? 'Paste MIDI events' : 'Duplicate MIDI events', insertion.operations), { preserveRevisions: true });
      if (!alive.current) return;
      if (done) onAdded(insertion.ids); else { base.current = undefined; setError(`Events were not inserted. ${retained}`); }
    } catch (cause) { if (alive.current) { base.current = undefined; setError(`${cause instanceof Error ? cause.message : String(cause)} ${retained}`); } }
    finally { pending.current = false; if (alive.current) setBusy(false); }
  };
  const span = Math.max(...draft.phrase.events.map(event => event.tick)); const audibleLength = Math.min(clip.durationTicks, clip.loopEnabled ? clip.loopLengthTicks ?? clip.durationTicks : clip.durationTicks);
  return <form className="midi-event-phrase" aria-label="Insert MIDI event phrase" noValidate onSubmit={event => { event.preventDefault(); void submit(); }} onKeyDown={event => {
    event.stopPropagation(); if (event.nativeEvent.isComposing) { if (event.key === 'Enter') event.preventDefault(); return; }
    if (event.key === 'Escape') { event.preventDefault(); if (!pending.current) onCancel(); }
  }}>
    <div className="midi-event-toolbar">
      <label>Copy phrase to tick <input ref={input} aria-label="MIDI event phrase start tick" type="number" step="1" min="0" max={Number.MAX_SAFE_INTEGER - span} value={destination} disabled={busy} onChange={event => setDestination(event.target.value)} /></label>
      <button type="submit" aria-label="Insert MIDI event phrase" disabled={busy}>{busy ? 'Inserting…' : draft.mode === 'paste' ? 'Paste' : 'Duplicate'}</button>
      <button type="button" aria-label="Cancel MIDI event phrase" disabled={busy} onClick={() => { if (!pending.current) onCancel(); }}>Cancel</button>
    </div>
    <p className="midi-event-description">{draft.phrase.events.length} events · {span} ticks. Channels, controllers and captured order stay intact. Existing events remain; copies append after them, including at equal ticks.</p>
    {error ? <p className="midi-note-hint" role="alert">{error}</p> : <p className="midi-event-description">Enter inserts · Escape cancels. Instrument support determines playback.{Number(destination) + span >= audibleLength ? ' Events extend beyond the clip or loop playback range.' : ''}</p>}
  </form>;
}
