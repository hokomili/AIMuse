import { useEffect, useRef, useState } from 'react';
import type { AIMuseProject, MidiClip, ProjectTransaction } from '@aimuse/core';
import { transaction, type UiEditOptions } from './editor-helpers';
import { captureMidiEventTransform, transformMidiEvents, type MidiEventTransformDraft, type MidiEventTransformSource } from './midi-event-transform';

export function MidiEventTransform({ project, clip, source, externalBusy, onApply, onTransformed, onCancel }: {
  project: AIMuseProject; clip: MidiClip; source: MidiEventTransformSource; externalBusy: boolean;
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>; onTransformed(ids: string[]): void; onCancel(): void;
}) {
  const [captured, setCaptured] = useState(source);
  const [draft, setDraft] = useState<MidiEventTransformDraft>({ startTick: String(source.startTick), timeScale: '1', valueScale: '1', valueCenter: '0' });
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [message, setMessage] = useState(''); const [refreshRequired, setRefreshRequired] = useState(false);
  const pending = useRef(false); const alive = useRef(true); const first = useRef<HTMLInputElement>(null);
  useEffect(() => { alive.current = true; first.current?.focus(); return () => { alive.current = false; }; }, []);
  const stale = refreshRequired || captured.clipId !== clip.id || captured.revision !== clip.revision;
  const disabled = busy || externalBusy; const min = captured.kind === 'control' ? 0 : -1; const max = captured.kind === 'control' ? 127 : 1;
  const cancel = () => { if (!pending.current && !externalBusy) onCancel(); };
  const refresh = () => {
    if (pending.current || externalBusy) return;
    try { setCaptured(captureMidiEventTransform(clip, captured.kind, captured.events.map(event => event.id))); setRefreshRequired(false); setError(''); setMessage('Current events captured. Settings are kept; review before applying.'); }
    catch { setError('Selected events are no longer available. Cancel and select the events to transform.'); }
  };
  const submit = async () => {
    if (pending.current || externalBusy) return;
    if (stale) { setError('Refresh captured events before applying. Settings are kept.'); return; }
    let result: ReturnType<typeof transformMidiEvents>;
    try { result = transformMidiEvents(captured, draft); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); setMessage(''); return; }
    if (!result.operations.length) { setError(''); setMessage('These settings leave the selected events unchanged.'); return; }
    pending.current = true; setBusy(true); setError(''); setMessage('');
    try {
      const done = await onApply(transaction(project, 'Transform MIDI events', result.operations), { preserveRevisions: true });
      if (!alive.current) return;
      if (done) onTransformed(result.events.map(event => event.id));
      else { setRefreshRequired(true); setError('Events were not transformed. Refresh captured events before retrying. Settings are kept.'); }
    } catch (cause) { if (alive.current) { setRefreshRequired(true); setError(`${cause instanceof Error ? cause.message : String(cause)} Refresh captured events before retrying.`); } }
    finally { pending.current = false; if (alive.current) setBusy(false); }
  };
  const field = (key: keyof MidiEventTransformDraft, value: string) => { if (!pending.current && !externalBusy) { setDraft(previous => ({ ...previous, [key]: value })); setMessage(''); } };
  const lastTick = Number(draft.startTick) + Math.round((captured.endTick - captured.startTick) * Number(draft.timeScale));
  const audibleLength = Math.min(clip.durationTicks, clip.loopEnabled ? clip.loopLengthTicks ?? clip.durationTicks : clip.durationTicks);
  return <form className="midi-event-transform" aria-label="Transform MIDI event selection" noValidate onSubmit={event => { event.preventDefault(); void submit(); }} onKeyDown={event => {
    event.stopPropagation(); if (event.nativeEvent.isComposing) { if (event.key === 'Enter') event.preventDefault(); return; }
    if (event.key === 'Escape') { event.preventDefault(); cancel(); }
  }}>
    <div className="midi-event-toolbar">
      <label>Start tick <input ref={first} type="number" step="1" min="0" max={Number.MAX_SAFE_INTEGER} aria-label="Transform MIDI start tick" value={draft.startTick} disabled={disabled} onChange={event => field('startTick', event.target.value)} /></label>
      <label>Time × <input type="number" step="any" aria-label="MIDI event time multiplier" value={draft.timeScale} disabled={disabled} onChange={event => field('timeScale', event.target.value)} /></label>
      <label>Value × <input type="number" step="any" aria-label="MIDI event value multiplier" value={draft.valueScale} disabled={disabled} onChange={event => field('valueScale', event.target.value)} /></label>
      <label>Center ({min}…{max}) <input type="number" step="any" min={min} max={max} aria-label="MIDI event value center" value={draft.valueCenter} disabled={disabled} onChange={event => field('valueCenter', event.target.value)} /></label>
      <button type="submit" aria-label="Apply MIDI event transform" disabled={disabled || stale}>{busy ? 'Applying…' : 'Apply'}</button>
      <button type="button" aria-label="Cancel MIDI event transform" disabled={disabled} onClick={cancel}>Cancel</button>
    </div>
    <p className="midi-event-description">{captured.events.length} events · ticks {captured.startTick}–{captured.endTick}. Time scales from the first tick and rounds to whole ticks. Values scale around the center; 0 flattens, negative multipliers invert. Equal-tick order stays intact.</p>
    {stale && !busy && <p className="midi-event-description" role="status">The captured clip changed. <button type="button" disabled={disabled} onClick={refresh}>Refresh captured events</button></p>}
    {error ? <p className="midi-note-hint" role="alert">{error}</p> : <p className="midi-event-description" role="status">{message || 'Enter applies · Escape cancels. Out-of-range values reject the whole edit.'}</p>}
    {lastTick >= audibleLength && <p className="midi-event-description">Events extend beyond the clip or loop playback range; its length stays unchanged.</p>}
  </form>;
}
