import { useDraftSubmission, reviewChanged, useDraftCancel } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantMidiEventPhraseRemovalKind, HumanVariantRequest } from '../common/human-variants';
import { humanVariantMidiEventPhraseRemovalPreview } from '../common/human-variants';
import type { VariantReview } from './variant-dialog-model';
import { captureMidiEventGroupDraft, midiEventGroupDraftContext, midiEventGroupEditRequest, type MidiEventGroupDraftCapture } from './variant-midi-event-group-drafts';

type PhraseRemovalRequest = Extract<HumanVariantRequest, { action: 'delete-midi-events' }>;
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  const [expanded, setExpanded] = useState(open);
  return <details className="variants-text-detail" open={expanded} onToggle={event => { const next = event.currentTarget.open; if (next !== expanded) setExpanded(next); }}><summary>{label}</summary>
    {expanded && <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>}
  </details>;
}
export function VariantMidiEventPhraseRemovalDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant MIDI event phrase removal proposal draft" summary="Remove variant MIDI events"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: PhraseRemovalRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<MidiEventGroupDraftCapture>(), [trackId, setTrackId] = useState(''), [clipId, setClipId] = useState('');
  const [eventIds, setEventIds] = useState<string[]>([]), [eventPage, setEventPage] = useState(0), [eventKind, setEventKind] = useState<HumanVariantMidiEventPhraseRemovalKind | ''>('');
  const removeButton = useRef<HTMLButtonElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) removeButton.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return { context: midiEventGroupDraftContext('delete-midi-events', review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
  const originals = draft?.context ?? available.context;
  const tracks = originals ? Object.values(originals.tracks).filter(row => row.kind === 'midi' || row.kind === 'instrument') : [];
  const choice = draft?.track.id ?? (tracks.some(row => row.id === trackId) ? trackId : '');
  const trackClips = originals ? Object.values(originals.clips).filter(row => row.trackId === choice && row.kind === 'midi') : [];
  const clipChoice = draft?.clip.id ?? (trackClips.some(row => row.id === clipId) ? clipId : '');
  const selectedIds = draft?.eventIds ?? eventIds, sourceClip = originals?.clips[clipChoice];
  const kindChoice = draft?.eventKind ?? eventKind;
  const sourceEvents = sourceClip?.kind === 'midi' ? kindChoice === 'control' ? sourceClip.controls : kindChoice === 'bend' ? sourceClip.pitchBends : undefined : undefined;
  const sourceOrder = sourceClip?.kind === 'midi' ? kindChoice === 'control' ? sourceClip.controlOrder : kindChoice === 'bend' ? sourceClip.pitchBendOrder : [] : [], maxPage = Math.max(0, Math.ceil(sourceOrder.length / 128) - 1), page = Math.min(eventPage, maxPage);
  const shownEvents = sourceEvents ? sourceOrder.slice(page * 128, (page + 1) * 128).flatMap((id, index) => Object.hasOwn(sourceEvents, id) ? [{ record: sourceEvents[id], index: page * 128 + index }] : []) : [];
  const fresh = useMemo(() => { try { return choice && clipChoice && kindChoice ? captureMidiEventGroupDraft('delete-midi-events', review, project, variant, choice, clipChoice, kindChoice, selectedIds) : undefined; } catch { return undefined; } }, [review, project, variant, choice, clipChoice, kindChoice, selectedIds]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.track) !== JSON.stringify(fresh.track) || JSON.stringify(draft.clip) !== JSON.stringify(fresh.clip)
    || draft.eventKind !== fresh.eventKind || JSON.stringify(draft.eventIds) !== JSON.stringify(fresh.eventIds) || JSON.stringify(draft.events) !== JSON.stringify(fresh.events)
    || reviewChanged(draft, fresh)));
  const preview = useMemo(() => { try { return draft ? humanVariantMidiEventPhraseRemovalPreview(draft.clip, draft.eventKind, draft.eventIds) : undefined; } catch { return undefined; } }, [draft]);
  const load = () => { if (busy || pending.current || !fresh) return; setTrackId(fresh.track.id); setClipId(fresh.clip.id); setEventKind(fresh.eventKind); setEventIds([...fresh.eventIds]); setDraft(fresh); setMessage(''); };
  const clearEvents = () => { setEventIds([]); setEventPage(0); setMessage(''); };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setTrackId(''); setClipId(''); setEventKind(''); clearEvents(); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !preview || !preview.removedCount) return;
    if (changed) { setMessage('The recorded track, clip, selected events, memberships, comp ranges or comparison changed. Reload the full originals and same selected events before removing.'); return; }
    let request: PhraseRemovalRequest;
    try { request = midiEventGroupEditRequest('delete-midi-events', draft, project, variant, []); }
    catch { setMessage('Compare this active variant again and reload complete recorded events with safe original timing, order and clip revision steps.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); setEventIds([]); setEventPage(0); },
      'Variant MIDI event removal was not confirmed. Compare again and explicitly choose recorded events before another proposal.');
  };
  const lanes = draft ? Object.values(draft.context.takeLanes).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const clips = draft ? Object.values(draft.context.clips).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const ranges = draft ? Object.values(draft.context.compSegments).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const lane = draft?.clip.takeLaneId ? draft.context.takeLanes[draft.clip.takeLaneId] : null;
  const sourceStart = draft ? Math.min(...draft.events.map(record => record.tick)) : 0, sourceEnd = draft ? Math.max(...draft.events.map(record => record.tick)) : 0;
  const audibleEnd = draft ? Math.min(draft.clip.durationTicks, draft.clip.loopEnabled ? draft.clip.loopLengthTicks ?? draft.clip.durationTicks : draft.clip.durationTicks) : 0;
  useDraftCancel(draft ? cancel : undefined);
  return <>
    <small>Choose a recorded MIDI or instrument track, one MIDI clip, an event type and 1–512 source events. Review complete originals and the exact removal scope. One atomic proposal removes those events in recorded order; the explicit caller selection stays visible separately. Every surviving event, the opposite event type, notes, clip settings, loop and arrangement length stay recorded. The clip receives one revision step per removed event; deleted events receive no metadata update. Undo restores previous events.</small>
    <small role="note" aria-label="MIDI event phrase removal instrument scope">Removing a controller or bend can change later playback state. Notes, the opposite event type and instrument assignments stay recorded. Stored events outside the clip or loop can also be selected for removal.</small>
    <label>Compared variant track for MIDI event phrase removal<select aria-label="Compared variant track for MIDI event phrase removal" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !tracks.length} onChange={event => { setTrackId(event.target.value); setClipId(''); setEventKind(''); clearEvents(); }}>
      <option value="">{tracks.length ? 'Choose a compared MIDI or instrument track.' : available.supported ? 'Compared variant has no supported recorded tracks.' : 'Compare to obtain complete originals.'}</option>
      {tracks.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <label>Compared variant MIDI clip for event phrase removal<select aria-label="Compared variant MIDI clip for event phrase removal" value={clipChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !choice || !trackClips.length} onChange={event => { setClipId(event.target.value); setEventKind(''); clearEvents(); }}>
      <option value="">{trackClips.length ? 'Choose a recorded MIDI clip.' : 'This track has no recorded MIDI clips.'}</option>
      {trackClips.map(row => <option key={row.id} value={row.id}>{row.name} · {row.id}</option>)}
    </select></label>
    <label>Compared variant MIDI event type for removal<select aria-label="Compared variant MIDI event type for removal" value={kindChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !clipChoice} onChange={event => { const value = event.target.value; setEventKind(value === 'control' || value === 'bend' ? value : ''); clearEvents(); }}>
      <option value="">Choose a recorded event type.</option><option value="control">Controllers</option><option value="bend">Pitch bends</option>
    </select></label>
    {!draft && <fieldset aria-label="Recorded source events for variant event phrase removal" disabled={busy || !clipChoice || !kindChoice} style={{ minWidth: 0, margin: 0 }}>
      <legend>Choose source MIDI events · {eventIds.length} selected</legend>
      <small>Explicit caller selection stays visible. Main removes events in their complete recorded event order. At most 512 events may be removed in one proposal.</small>
      <div className="variants-meter-actions">
        <button type="button" disabled={busy || page === 0} onClick={() => setEventPage(page - 1)}>Previous source MIDI events</button>
        <button type="button" disabled={busy || page >= maxPage} onClick={() => setEventPage(page + 1)}>Next source MIDI events</button>
        <button type="button" disabled={busy || !eventIds.length} onClick={clearEvents}>Clear source MIDI event selection</button>
      </div>
      <small aria-label="Source MIDI event page">{sourceOrder.length ? page * 128 + 1 : 0}–{Math.min(sourceOrder.length, (page + 1) * 128)} of {sourceOrder.length} recorded events</small>
      <div style={{ maxHeight: 320, overflowY: 'auto', overflowX: 'hidden' }}>
        {shownEvents.map(({ record, index }) => <label key={record.id + ':' + index} style={{ display: 'flex', alignItems: 'flex-start', gap: 6, overflowWrap: 'anywhere' }}>
          <input type="checkbox" aria-label={'Choose recorded source MIDI event ' + record.id} checked={eventIds.includes(record.id)} disabled={busy || eventIds.length >= 512 && !eventIds.includes(record.id)} style={{ width: 'auto', flex: '0 0 auto' }} onChange={event => { const checked = event.target.checked; setEventIds(ids => checked ? ids.includes(record.id) ? ids : [...ids, record.id] : ids.filter(id => id !== record.id)); setMessage(''); }} />
          <span>{record.id} · tick {record.tick}{'controller' in record ? ' · CC ' + record.controller : ''} · value {record.value} · channel {record.channel}</span>
        </label>)}
      </div>
    </fieldset>}
    <div className="variants-lyric-load">
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant MIDI event phrase removal draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant MIDI event phrase removal</button>}
      <small>Begin captures explicit IDs and focuses Remove. Invalid source timing, orders, memberships or the complete clip revision budget withhold capture. Safe-maximum event revisions are allowed because deleted records receive no metadata update. Reload keeps the same event type and IDs. Cancel clears every choice; any removal attempt retires the draft and clears selected events.</small>
    </div>
    {draft && <>
      <dl className="variants-meter-scope" aria-label="Variant MIDI event phrase removal draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen track</dt><dd>{draft.track.name}</dd><dd>{draft.track.id}</dd><dd>{draft.track.kind} · revision {draft.track.revision}</dd></div><div><dt>Chosen MIDI clip</dt><dd>{draft.clip.name}</dd><dd>{draft.clip.id}</dd><dd>revision {draft.clip.revision}</dd></div>
        <div><dt>Recorded take lane</dt><dd>{lane?.name ?? 'Unlaned'}</dd><dd>{lane?.id ?? 'No lane binding'}</dd></div><div><dt>Event type</dt><dd>{draft.eventKind === 'control' ? 'Controllers' : 'Pitch bends'}</dd></div><div><dt>Selected events</dt><dd>{draft.eventIds.length}</dd></div>
        <div><dt>Source phrase start</dt><dd>{sourceStart}</dd></div><div><dt>Source phrase end</dt><dd>{sourceEnd}</dd></div><div><dt>Records selected for removal</dt><dd>{preview?.removedCount ?? 'Unavailable'}</dd></div><div><dt>Remaining recorded events</dt><dd>{preview?.remainingEventCount ?? 'Unavailable'}</dd></div><div><dt>Event metadata updates</dt><dd>{preview?.canonicalTouchedEventCount ?? 'Unavailable'}</dd></div><div><dt>Canonical clip revision steps when saved</dt><dd>{preview?.canonicalClipRevisionIncrement ?? 'Unavailable'}</dd></div><div><dt>Audible clip/loop end</dt><dd>{audibleEnd}</dd></div>
      </dl>
      {preview && preview.sourceEndTick >= audibleEnd && <small role="status" aria-label="MIDI removal stored source range">Some selected events are stored at or beyond the clip or loop end. Removal keeps the arrangement length unchanged.</small>}
      <div aria-label="Chosen variant MIDI event phrase removal originals">
        <RecordedOriginal row={draft.track} label="Chosen recorded MIDI removal track" open />
        <RecordedOriginal row={draft.clip} label="Chosen recorded MIDI removal clip" />
        <RecordedOriginal row={lane} label="Recorded MIDI removal take lane or Unlaned" />
        <RecordedOriginal row={lanes} label="Recorded MIDI removal lane set" />
        <RecordedOriginal row={clips} label="Recorded MIDI removal track clips" />
        <RecordedOriginal row={ranges} label="Recorded MIDI removal comp ranges" />
        <RecordedOriginal row={draft.eventIds} label="Captured removal source event IDs" />
        <RecordedOriginal row={draft.events} label="Captured removal selected event originals" />
      </div>
      <details className="variants-text-detail"><summary>Recorded events selected for removal</summary><div aria-label="Captured MIDI event phrase removal preview">
        {preview ? <RecordedOriginal row={preview} label="Derived MIDI removal scope" /> : <small>Capture valid complete recorded events to review their removal.</small>}
        <small>Linked musical rows and full originals identify captured source events in recorded deletion order. Caller IDs stay separate. Remaining full records, order and count retain every unselected event. No new identity or value is inferred. Event metadata updates remain zero; clip revision steps equal the removal count.</small>
      </div></details>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured MIDI event phrase removal proposal frames">
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured complete MIDI event phrase removal originals</summary><div aria-label="Captured variant MIDI event phrase removal content">
        {(['tracks', 'clips', 'takeLanes', 'compSegments'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.context[kind]).length} originals</summary>
          {Object.values(draft.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured MIDI event phrase removal availability">This comparison cannot recapture the same chosen MIDI clip, event type and event IDs with valid originals and memberships. Compare again, or Cancel to choose another phrase.</small>}
    </>}
    <div className="variants-meter-actions">
      <button ref={removeButton} type="button" className="primary" disabled={busy || !draft || unavailable || !preview || !preview.removedCount} onClick={() => { void save(); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }}>Remove captured variant MIDI events</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant MIDI event phrase removal draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="MIDI event phrase removal draft feedback" aria-live="polite">{message}</p>}
  </>;
}
