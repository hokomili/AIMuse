import { useDraftSubmission, reviewChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest, HumanVariantMidiEventPhraseDuplicationKind } from '../common/human-variants';
import { humanVariantMidiEventPhraseDuplicationPreview } from '../common/human-variants';
import type { VariantReview } from './variant-dialog-model';
import { captureMidiEventGroupDraft, midiEventGroupDraftContext, midiEventGroupEditRequest, type MidiEventGroupDraftCapture } from './variant-midi-event-group-drafts';

type PhraseRequest = Extract<HumanVariantRequest, { action: 'duplicate-midi-event-phrase' }>;
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  const [expanded, setExpanded] = useState(open);
  return <details className="variants-text-detail" open={expanded} onToggle={event => { const next = event.currentTarget.open; if (next !== expanded) setExpanded(next); }}><summary>{label}</summary>
    {expanded && <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>}
  </details>;
}
export function VariantMidiEventPhraseDuplicationDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant MIDI event phrase duplication proposal draft" summary="Duplicate a variant MIDI event phrase"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: PhraseRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<MidiEventGroupDraftCapture>(), [trackId, setTrackId] = useState(''), [clipId, setClipId] = useState('');
  const [eventIds, setEventIds] = useState<string[]>([]), [eventKind, setEventKind] = useState<HumanVariantMidiEventPhraseDuplicationKind | ''>(''), [eventPage, setEventPage] = useState(0), [destination, setDestination] = useState('');
  const destinationInput = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) destinationInput.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return { context: midiEventGroupDraftContext('duplicate-midi-event-phrase', review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.context ?? available.context;
  const tracks = originals ? Object.values(originals.tracks).filter(row => row.kind === 'midi' || row.kind === 'instrument') : [];
  const choice = draft?.track.id ?? (tracks.some(row => row.id === trackId) ? trackId : '');
  const trackClips = originals ? Object.values(originals.clips).filter(row => row.trackId === choice && row.kind === 'midi') : [];
  const clipChoice = draft?.clip.id ?? (trackClips.some(row => row.id === clipId) ? clipId : '');
  const selectedIds = draft?.eventIds ?? eventIds, sourceClip = originals?.clips[clipChoice], kindChoice = draft?.eventKind ?? eventKind;
  const sourceOrder = sourceClip?.kind === 'midi' ? kindChoice === 'control' ? sourceClip.controlOrder : kindChoice === 'bend' ? sourceClip.pitchBendOrder : [] : [];
  const sourceValues = sourceClip?.kind === 'midi' ? kindChoice === 'control' ? sourceClip.controls : kindChoice === 'bend' ? sourceClip.pitchBends : undefined : undefined;
  const maxPage = Math.max(0, Math.ceil(sourceOrder.length / 128) - 1), page = Math.min(eventPage, maxPage);
  const shownEvents = sourceValues ? sourceOrder.slice(page * 128, (page + 1) * 128).flatMap((id, index) => Object.hasOwn(sourceValues, id) ? [{ event: sourceValues[id], index: page * 128 + index }] : []) : [];
  const fresh = useMemo(() => { try { return choice && clipChoice && kindChoice ? captureMidiEventGroupDraft('duplicate-midi-event-phrase', review, project, variant, choice, clipChoice, kindChoice, selectedIds) : undefined; } catch { return undefined; } }, [review, project, variant, choice, clipChoice, kindChoice, selectedIds]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.track) !== JSON.stringify(fresh.track) || JSON.stringify(draft.clip) !== JSON.stringify(fresh.clip)
    || draft.eventKind !== fresh.eventKind || JSON.stringify(draft.eventIds) !== JSON.stringify(fresh.eventIds) || JSON.stringify(draft.events) !== JSON.stringify(fresh.events)
    || reviewChanged(draft, fresh)));
  const preview = useMemo(() => { try { if (!draft || !destination.trim()) return undefined; const value = Number(destination); return humanVariantMidiEventPhraseDuplicationPreview(draft.clip, draft.eventKind, draft.eventIds, value); } catch { return undefined; } }, [draft, destination]);
  const load = () => { if (busy || pending.current || !fresh) return; setTrackId(fresh.track.id); setClipId(fresh.clip.id); setEventKind(fresh.eventKind); setEventIds([...fresh.eventIds]); if (!draft) setDestination(''); setDraft(fresh); setMessage(''); };
  const clearEvents = () => { setEventIds([]); setEventPage(0); setDestination(''); setMessage(''); };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setTrackId(''); setClipId(''); setEventKind(''); clearEvents(); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !preview) return;
    if (changed) { setMessage('The recorded track, clip, event kind, events, memberships, comp ranges or comparison changed. Reload the full originals and selected events before duplicating.'); return; }
    let request: PhraseRequest;
    try { request = midiEventGroupEditRequest('duplicate-midi-event-phrase', draft, project, variant, [preview.destinationTick]); }
    catch { setMessage('Compare this active variant again and reload complete MIDI event phrase originals, then enter a safe whole destination tick.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant MIDI event phrase duplication was not confirmed. Compare again before drafting another proposal.');
  };
  const lanes = draft ? Object.values(draft.context.takeLanes).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const clips = draft ? Object.values(draft.context.clips).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const ranges = draft ? Object.values(draft.context.compSegments).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const lane = draft?.clip.takeLaneId ? draft.context.takeLanes[draft.clip.takeLaneId] : null;
  const sourceStart = draft ? Math.min(...draft.events.map(event => event.tick)) : 0, sourceLast = draft ? Math.max(...draft.events.map(event => event.tick)) : 0;
  const audibleEnd = draft ? Math.min(draft.clip.durationTicks, draft.clip.loopEnabled ? draft.clip.loopLengthTicks ?? draft.clip.durationTicks : draft.clip.durationTicks) : 0;
  return <>
    <small>Choose a recorded MIDI or instrument track, one MIDI clip, controller or pitch-bend events and 1–512 source events. Copies preserve recorded event order, relative timing, exact values, channels and controllers. Existing events remain; equal-tick copies append after them with fresh identities. Notes, fades, loop and arrangement length stay recorded. Instrument support determines playback. Review the complete originals and author a destination tick. Undo restores the previous clip.</small>
    <label>Compared variant track for MIDI event phrase duplication<select aria-label="Compared variant track for MIDI event phrase duplication" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !tracks.length} onChange={event => { setTrackId(event.target.value); setClipId(''); setEventKind(''); clearEvents(); }}>
      <option value="">{tracks.length ? 'Choose a compared MIDI or instrument track.' : available.supported ? 'Compared variant has no supported recorded tracks.' : 'Compare to obtain complete originals.'}</option>
      {tracks.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <label>Compared variant MIDI clip for event phrase duplication<select aria-label="Compared variant MIDI clip for event phrase duplication" value={clipChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !choice || !trackClips.length} onChange={event => { setClipId(event.target.value); setEventKind(''); clearEvents(); }}>
      <option value="">{trackClips.length ? 'Choose a recorded MIDI clip.' : 'This track has no recorded MIDI clips.'}</option>
      {trackClips.map(row => <option key={row.id} value={row.id}>{row.name} · {row.id}</option>)}
    </select></label>
    <label>Recorded MIDI event phrase kind<select aria-label="Recorded MIDI event phrase kind" value={kindChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !clipChoice} onChange={event => { setEventKind(event.target.value as HumanVariantMidiEventPhraseDuplicationKind | ''); clearEvents(); }}>
      <option value="">Choose recorded controller or pitch-bend events.</option><option value="control">Controller events</option><option value="bend">Pitch bends</option>
    </select></label>
    {!draft && <fieldset aria-label="Recorded source events for variant phrase duplication" disabled={busy || !clipChoice || !kindChoice} style={{ minWidth: 0, margin: 0 }}>
      <legend>Choose source MIDI events · {eventIds.length} selected</legend>
      <small>Recorded event order and equal-tick precedence are retained. At most 512 events may be copied in one proposal.</small>
      <div className="variants-meter-actions">
        <button type="button" disabled={busy || page === 0} onClick={() => setEventPage(page - 1)}>Previous source MIDI events</button>
        <button type="button" disabled={busy || page >= maxPage} onClick={() => setEventPage(page + 1)}>Next source MIDI events</button>
        <button type="button" disabled={busy || !eventIds.length} onClick={clearEvents}>Clear source MIDI event selection</button>
      </div>
      <small aria-label="Source MIDI event page">{sourceOrder.length ? page * 128 + 1 : 0}–{Math.min(sourceOrder.length, (page + 1) * 128)} of {sourceOrder.length} recorded events</small>
      <div style={{ maxHeight: 320, overflowY: 'auto', overflowX: 'hidden' }}>
        {shownEvents.map(({ event, index }) => <label key={event.id + ':' + index} style={{ display: 'flex', alignItems: 'flex-start', gap: 6, overflowWrap: 'anywhere' }}>
          <input type="checkbox" aria-label={'Choose recorded source MIDI event ' + event.id} checked={eventIds.includes(event.id)} disabled={busy || eventIds.length >= 512 && !eventIds.includes(event.id)} style={{ width: 'auto', flex: '0 0 auto' }} onChange={change => { const checked = change.target.checked; setEventIds(ids => checked ? ids.includes(event.id) ? ids : [...ids, event.id] : ids.filter(id => id !== event.id)); setMessage(''); }} />
          <span>{event.id} · {kindChoice === 'control' && sourceClip?.kind === 'midi' ? 'CC ' + sourceClip.controls[event.id].controller : 'Pitch bend'} · tick {event.tick} · value {event.value} · channel {event.channel}</span>
        </label>)}
      </div>
    </fieldset>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant MIDI event phrase duplication draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant MIDI event phrase duplication</button>}
      <small>Begin captures the explicit event selection; unsafe timing, invalid orders/memberships or clip event capacity withhold capture. Reload keeps the same track, clip, event kind and event IDs, with your authored destination. Cancel clears every choice and the destination.</small>
    </div>
    {draft && <>
      <label>Variant MIDI event phrase destination tick<input ref={destinationInput} aria-label="Variant MIDI event phrase destination tick" type="number" min={0} max={Number.MAX_SAFE_INTEGER - (sourceLast - sourceStart)} step={1} value={destination} disabled={busy} onChange={event => { setDestination(event.target.value); setMessage(''); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }} /></label>
      {destination.trim() && !preview && <small role="status" aria-label="MIDI event phrase destination feedback">Enter a whole destination from 0 to {Number.MAX_SAFE_INTEGER - (sourceLast - sourceStart)}.</small>}
      <dl className="variants-meter-scope" aria-label="Variant MIDI event phrase duplication draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen track</dt><dd>{draft.track.name}</dd><dd>{draft.track.id}</dd><dd>{draft.track.kind} · revision {draft.track.revision}</dd></div><div><dt>Chosen MIDI clip</dt><dd>{draft.clip.name}</dd><dd>{draft.clip.id}</dd><dd>revision {draft.clip.revision}</dd></div>
        <div><dt>Recorded take lane</dt><dd>{lane?.name ?? 'Unlaned'}</dd><dd>{lane?.id ?? 'No lane binding'}</dd></div><div><dt>Recorded event kind</dt><dd>{draft.eventKind === 'control' ? 'Controller events' : 'Pitch bends'}</dd></div><div><dt>Selected events</dt><dd>{draft.eventIds.length}</dd></div>
        <div><dt>Source phrase start</dt><dd>{sourceStart}</dd></div><div><dt>Source last event</dt><dd>{sourceLast}</dd></div><div><dt>Phrase span</dt><dd>{sourceLast - sourceStart} ticks</dd></div><div><dt>Authored destination</dt><dd>{preview?.destinationTick ?? 'Enter destination'}</dd></div><div><dt>Derived destination last event</dt><dd>{preview?.destinationLastTick ?? 'Enter destination'}</dd></div><div><dt>Audible clip/loop end</dt><dd>{audibleEnd}</dd></div>
      </dl>
      {preview && preview.destinationLastTick >= audibleEnd && <small role="status" aria-label="MIDI event phrase audible range">Some copied events are stored at or beyond the clip or loop playback end. The arrangement length stays unchanged.</small>}
      <div aria-label="Chosen variant MIDI event phrase duplication originals">
        <RecordedOriginal row={draft.track} label="Chosen recorded MIDI event phrase track" open />
        <RecordedOriginal row={draft.clip} label="Chosen recorded MIDI event phrase clip" />
        <RecordedOriginal row={lane} label="Recorded MIDI event phrase take lane or Unlaned" />
        <RecordedOriginal row={lanes} label="Recorded MIDI event phrase lane set" />
        <RecordedOriginal row={clips} label="Recorded MIDI event phrase track clips" />
        <RecordedOriginal row={ranges} label="Recorded MIDI event phrase comp ranges" />
        <RecordedOriginal row={draft.eventIds} label="Captured phrase source event IDs" />
        <RecordedOriginal row={draft.events} label="Captured phrase selected event originals" />
      </div>
      <details className="variants-text-detail"><summary>Proposed musical phrase and timing</summary><div aria-label="Captured MIDI event phrase duplication preview">
        {preview ? <RecordedOriginal row={preview} label="Derived MIDI event phrase musical values and timing" /> : <small>Author a valid destination to review the proposed events.</small>}
        <small>New event identities and editor metadata are assigned when saved. These musical values do not replace the full recorded originals.</small>
      </div></details>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured MIDI event phrase duplication proposal frames">
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured complete MIDI event phrase duplication originals</summary><div aria-label="Captured variant MIDI event phrase duplication content">
        {(['tracks', 'clips', 'takeLanes', 'compSegments'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.context[kind]).length} originals</summary>
          {Object.values(draft.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured MIDI event phrase duplication availability">This comparison cannot recapture the same chosen MIDI clip, event kind and event IDs with valid originals and memberships. Compare again, or Cancel to choose another phrase.</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || !preview} onClick={() => { void save(); }}>Save captured variant MIDI event phrase duplication proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant MIDI event phrase duplication draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="MIDI event phrase duplication draft feedback" aria-live="polite">{message}</p>}
  </>;
}
