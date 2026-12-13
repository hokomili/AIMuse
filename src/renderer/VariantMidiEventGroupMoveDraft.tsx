import { useDraftSubmission, reviewChanged, useDraftCancel } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantMidiEventGroupMoveKind, HumanVariantRequest } from '../common/human-variants';
import { humanVariantMidiEventGroupMovePreview } from '../common/human-variants';
import type { VariantReview } from './variant-dialog-model';
import { captureMidiEventGroupDraft, midiEventGroupDraftContext, midiEventGroupEditRequest, type MidiEventGroupDraftCapture } from './variant-midi-event-group-drafts';

type SettingsText = { deltaTicks: string; deltaValue: string };
const blankSettings = (): SettingsText => ({ deltaTicks: '', deltaValue: '' });
type MoveRequest = Extract<HumanVariantRequest, { action: 'move-midi-events' }>;
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  const [expanded, setExpanded] = useState(open);
  return <details className="variants-text-detail" open={expanded} onToggle={event => { const next = event.currentTarget.open; if (next !== expanded) setExpanded(next); }}><summary>{label}</summary>
    {expanded && <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>}
  </details>;
}
export function VariantMidiEventGroupMoveDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant MIDI event group move proposal draft" summary="Move variant MIDI events"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: MoveRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<MidiEventGroupDraftCapture>(), [trackId, setTrackId] = useState(''), [clipId, setClipId] = useState('');
  const [eventIds, setEventIds] = useState<string[]>([]), [eventPage, setEventPage] = useState(0), [eventKind, setEventKind] = useState<HumanVariantMidiEventGroupMoveKind | ''>('');
  const [settings, setSettings] = useState<SettingsText>(blankSettings);
  const tickInput = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) tickInput.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return { context: midiEventGroupDraftContext('move-midi-events', review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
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
  const fresh = useMemo(() => { try { return choice && clipChoice && kindChoice ? captureMidiEventGroupDraft('move-midi-events', review, project, variant, choice, clipChoice, kindChoice, selectedIds) : undefined; } catch { return undefined; } }, [review, project, variant, choice, clipChoice, kindChoice, selectedIds]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.track) !== JSON.stringify(fresh.track) || JSON.stringify(draft.clip) !== JSON.stringify(fresh.clip)
    || draft.eventKind !== fresh.eventKind || JSON.stringify(draft.eventIds) !== JSON.stringify(fresh.eventIds) || JSON.stringify(draft.events) !== JSON.stringify(fresh.events)
    || reviewChanged(draft, fresh)));
  const preview = useMemo(() => { try {
    if (!draft || Object.values(settings).some(value => !value.trim())) return undefined;
    return humanVariantMidiEventGroupMovePreview(draft.clip, draft.eventKind, draft.eventIds, Number(settings.deltaTicks), Number(settings.deltaValue));
  } catch { return undefined; } }, [draft, settings]);
  const load = () => { if (busy || pending.current || !fresh) return; setTrackId(fresh.track.id); setClipId(fresh.clip.id); setEventKind(fresh.eventKind); setEventIds([...fresh.eventIds]); if (!draft) setSettings(blankSettings()); setDraft(fresh); setMessage(''); };
  const clearEvents = () => { setEventIds([]); setEventPage(0); setSettings(blankSettings()); setMessage(''); };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setTrackId(''); setClipId(''); setEventKind(''); clearEvents(); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !preview || !preview.changedCount) return;
    if (changed) { setMessage('The recorded track, clip, selected events, memberships, comp ranges or comparison changed. Reload the full originals and same selected events before moving the group.'); return; }
    let request: MoveRequest;
    try { request = midiEventGroupEditRequest('move-midi-events', draft, project, variant, [preview.deltaTicks, preview.deltaValue]); }
    catch { setMessage('Compare this active variant again and reload complete recorded events, then author safe whole ticks and a finite normalized value delta with complete changed-event revision budgets.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant MIDI event group move was not confirmed. Compare again before drafting another proposal.');
  };
  const lanes = draft ? Object.values(draft.context.takeLanes).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const clips = draft ? Object.values(draft.context.clips).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const ranges = draft ? Object.values(draft.context.compSegments).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const lane = draft?.clip.takeLaneId ? draft.context.takeLanes[draft.clip.takeLaneId] : null;
  const sourceStart = draft ? Math.min(...draft.events.map(record => record.tick)) : 0, sourceEnd = draft ? Math.max(...draft.events.map(record => record.tick)) : 0;
  const audibleEnd = draft ? Math.min(draft.clip.durationTicks, draft.clip.loopEnabled ? draft.clip.loopLengthTicks ?? draft.clip.durationTicks : draft.clip.durationTicks) : 0;
  useDraftCancel(draft ? cancel : undefined);
  return <>
    <small>Choose a recorded MIDI or instrument track, one MIDI clip, an event type and 1–512 source events. Author both a whole tick change and a normalized value change, entering zero for an unused dimension. Values use controller units from 0 to 1 or bend units from −1 to 1; a value delta of 0.1 means one tenth of a normalized unit. Shared timing and value bounds keep the group within its musical limits. Review the entered and applied deltas, exact source and proposed values, and changed records before saving. Undo restores previous events.</small>
    <small role="note" aria-label="MIDI event group move instrument scope">Moving a controller or bend can change later playback state. Notes, the opposite event type, unselected events, instrument assignments, clip settings, loop and arrangement length stay recorded. Stored events at or beyond the clip or loop can also be moved.</small>
    <label>Compared variant track for MIDI event group move<select aria-label="Compared variant track for MIDI event group move" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !tracks.length} onChange={event => { setTrackId(event.target.value); setClipId(''); setEventKind(''); clearEvents(); }}>
      <option value="">{tracks.length ? 'Choose a compared MIDI or instrument track.' : available.supported ? 'Compared variant has no supported recorded tracks.' : 'Compare to obtain complete originals.'}</option>
      {tracks.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <label>Compared variant MIDI clip for event group move<select aria-label="Compared variant MIDI clip for event group move" value={clipChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !choice || !trackClips.length} onChange={event => { setClipId(event.target.value); setEventKind(''); clearEvents(); }}>
      <option value="">{trackClips.length ? 'Choose a recorded MIDI clip.' : 'This track has no recorded MIDI clips.'}</option>
      {trackClips.map(row => <option key={row.id} value={row.id}>{row.name} · {row.id}</option>)}
    </select></label>
    <label>Compared variant MIDI event type for group move<select aria-label="Compared variant MIDI event type for group move" value={kindChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !clipChoice} onChange={event => { const value = event.target.value; setEventKind(value === 'control' || value === 'bend' ? value : ''); clearEvents(); }}>
      <option value="">Choose a recorded event type.</option><option value="control">Controllers</option><option value="bend">Pitch bends</option>
    </select></label>
    {!draft && <fieldset aria-label="Recorded source events for variant event group move" disabled={busy || !clipChoice || !kindChoice} style={{ minWidth: 0, margin: 0 }}>
      <legend>Choose source MIDI events · {eventIds.length} selected</legend>
      <small>Explicit caller selection stays visible. Main applies changed records in their complete recorded event order, independently of selection and tick order. At most 512 events may be selected in one proposal.</small>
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
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant MIDI event group move draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant MIDI event group move</button>}
      <small>Begin captures explicit IDs and focuses the blank tick delta. Enter both deltas before reviewing a move. Only records that change receive a metadata update, and the clip receives one revision step per changed record; all touched revision steps must remain exact. Reload retains the same event type, IDs and entered deltas. Cancel clears every choice and field. Any save attempt retires this capture; the next Begin starts with blank deltas.</small>
    </div>
    {draft && <>
      <label>Variant MIDI event move tick delta<input ref={tickInput} aria-label="Variant MIDI event move tick delta" type="number" min={-Number.MAX_SAFE_INTEGER} max={Number.MAX_SAFE_INTEGER} step={1} value={settings.deltaTicks} disabled={busy} onChange={event => { const value = event.target.value; setSettings(previous => ({ ...previous, deltaTicks: value })); setMessage(''); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }} /></label>
      <label>Variant MIDI event move normalized value delta<input aria-label="Variant MIDI event move normalized value delta" type="number" min={-Number.MAX_VALUE} max={Number.MAX_VALUE} step="any" value={settings.deltaValue} disabled={busy} onChange={event => { const value = event.target.value; setSettings(previous => ({ ...previous, deltaValue: value })); setMessage(''); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }} /></label>
      {Object.values(settings).some(value => value.trim()) && !preview && <small role="status" aria-label="MIDI event group move settings feedback">Enter both a signed safe whole tick delta and a finite normalized value delta. Complete changed-event metadata and clip revision steps must remain exact.</small>}
      {preview && !preview.changedCount && <small role="status" aria-label="MIDI event group move no changes">This move leaves every selected event unchanged. Enter another tick or value delta to save a proposal.</small>}
      <dl className="variants-meter-scope" aria-label="Variant MIDI event group move draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen track</dt><dd>{draft.track.name}</dd><dd>{draft.track.id}</dd><dd>{draft.track.kind} · revision {draft.track.revision}</dd></div><div><dt>Chosen MIDI clip</dt><dd>{draft.clip.name}</dd><dd>{draft.clip.id}</dd><dd>revision {draft.clip.revision}</dd></div>
        <div><dt>Recorded take lane</dt><dd>{lane?.name ?? 'Unlaned'}</dd><dd>{lane?.id ?? 'No lane binding'}</dd></div><div><dt>Event type</dt><dd>{draft.eventKind === 'control' ? 'Controllers' : 'Pitch bends'}</dd></div><div><dt>Selected events</dt><dd>{draft.eventIds.length}</dd></div>
        <div><dt>Source phrase start</dt><dd>{sourceStart}</dd></div><div><dt>Source phrase end</dt><dd>{sourceEnd}</dd></div><div><dt>Authored tick delta</dt><dd>{preview?.deltaTicks ?? 'Enter both deltas'}</dd></div><div><dt>Authored normalized value delta</dt><dd>{preview?.deltaValue ?? 'Enter both deltas'}</dd></div><div><dt>Applied shared tick delta</dt><dd>{preview?.boundedDeltaTicks ?? 'Enter both deltas'}</dd></div><div><dt>Applied shared normalized value delta</dt><dd>{preview?.boundedDeltaValue ?? 'Enter both deltas'}</dd></div><div><dt>Proposed phrase start</dt><dd>{preview?.proposedStartTick ?? 'Enter both deltas'}</dd></div><div><dt>Proposed phrase end</dt><dd>{preview?.proposedEndTick ?? 'Enter both deltas'}</dd></div><div><dt>Changed musical events</dt><dd>{preview?.changedCount ?? 'Enter both deltas'}</dd></div><div><dt>Event metadata updates</dt><dd>{preview?.canonicalTouchedEventCount ?? 'Unavailable'}</dd></div><div><dt>Canonical clip revision steps when saved</dt><dd>{preview?.canonicalClipRevisionIncrement ?? 'Unavailable'}</dd></div><div><dt>Audible clip/loop end</dt><dd>{audibleEnd}</dd></div>
      </dl>
      {preview && preview.proposedEndTick >= audibleEnd && <small role="status" aria-label="MIDI event move audible range">Some proposed events are stored at or beyond the clip or loop end. The arrangement length stays unchanged.</small>}
      <div aria-label="Chosen variant MIDI event group move originals">
        <RecordedOriginal row={draft.track} label="Chosen recorded MIDI event move track" open />
        <RecordedOriginal row={draft.clip} label="Chosen recorded MIDI event move clip" />
        <RecordedOriginal row={lane} label="Recorded MIDI event move take lane or Unlaned" />
        <RecordedOriginal row={lanes} label="Recorded MIDI event move lane set" />
        <RecordedOriginal row={clips} label="Recorded MIDI event move track clips" />
        <RecordedOriginal row={ranges} label="Recorded MIDI event move comp ranges" />
        <RecordedOriginal row={draft.eventIds} label="Captured event move source event IDs" />
        <RecordedOriginal row={draft.events} label="Captured event move selected event originals" />
      </div>
      <details className="variants-text-detail"><summary>Recorded source and proposed MIDI event movement</summary><div aria-label="Captured MIDI event group move preview">
        {preview ? <RecordedOriginal row={preview} label="Derived MIDI event move scope" /> : <small>Enter both deltas to review exact source and proposed events.</small>}
        <small>Linked musical rows and full originals identify the same captured events before and after the bounded movement. Caller IDs stay separate from recorded canonical operation order. Tick, value and channel remain linked; controllers also retain the CC number. Only changed events consume metadata and clip revision steps. Every unselected event, opposite event type and note stays recorded.</small>
      </div></details>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured MIDI event group move proposal frames">
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured complete MIDI event group move originals</summary><div aria-label="Captured variant MIDI event group move content">
        {(['tracks', 'clips', 'takeLanes', 'compSegments'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.context[kind]).length} originals</summary>
          {Object.values(draft.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured MIDI event group move availability">This comparison cannot recapture the same chosen MIDI clip, event type and event IDs with valid originals and memberships. Compare again, or Cancel to choose another phrase.</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || !preview || !preview.changedCount} onClick={() => { void save(); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }}>Save captured variant MIDI event group move proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant MIDI event group move draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="MIDI event group move draft feedback" aria-live="polite">{message}</p>}
  </>;
}
