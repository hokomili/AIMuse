import { useDraftSubmission, reviewChanged } from './draft-lifecycle';
import { DraftPanel } from './DraftPanel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantRequest, HumanVariantMidiEventPhraseTransformKind, HumanVariantMidiEventPhraseTransformSettings } from '../common/human-variants';
import { humanVariantMidiEventPhraseTransformPreview } from '../common/human-variants';
import type { VariantReview } from './variant-dialog-model';
import { captureMidiEventGroupDraft, midiEventGroupDraftContext, midiEventGroupEditRequest, type MidiEventGroupDraftCapture } from './variant-midi-event-group-drafts';

type SettingsText = Record<keyof HumanVariantMidiEventPhraseTransformSettings, string>;
const blankSettings = (): SettingsText => ({ startTick: '', timeScale: '', valueScale: '', valueCenter: '' });
type PhraseRequest = Extract<HumanVariantRequest, { action: 'transform-midi-event-phrase' }>;
function RecordedOriginal({ row, label, open = false }: { row: unknown; label: string; open?: boolean }) {
  const [expanded, setExpanded] = useState(open);
  return <details className="variants-text-detail" open={expanded} onToggle={event => { const next = event.currentTarget.open; if (next !== expanded) setExpanded(next); }}><summary>{label}</summary>
    {expanded && <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(row, null, 2)}</pre>}
  </details>;
}
export function VariantMidiEventPhraseTransformDraft(props: Parameters<typeof Fields>[0]) {
  return <DraftPanel label="Variant MIDI event phrase transformation proposal draft" summary="Transform a variant MIDI event phrase"><Fields {...props} /></DraftPanel>;
}

function Fields({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: PhraseRequest): Promise<void>;
}) {
  const [draft, setDraft] = useState<MidiEventGroupDraftCapture>(), [trackId, setTrackId] = useState(''), [clipId, setClipId] = useState('');
  const [eventIds, setEventIds] = useState<string[]>([]), [eventKind, setEventKind] = useState<HumanVariantMidiEventPhraseTransformKind | ''>(''), [eventPage, setEventPage] = useState(0), [settings, setSettings] = useState<SettingsText>(blankSettings);
  const startInput = useRef<HTMLInputElement>(null);
  const { pending, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) startInput.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return { context: midiEventGroupDraftContext('transform-midi-event-phrase', review, project, variant), supported: true }; } catch { return { context: undefined, supported: false }; } }, [review, project, variant]);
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
  const fresh = useMemo(() => { try { return choice && clipChoice && kindChoice ? captureMidiEventGroupDraft('transform-midi-event-phrase', review, project, variant, choice, clipChoice, kindChoice, selectedIds) : undefined; } catch { return undefined; } }, [review, project, variant, choice, clipChoice, kindChoice, selectedIds]);
  const busy = disabled || saving, unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.track) !== JSON.stringify(fresh.track) || JSON.stringify(draft.clip) !== JSON.stringify(fresh.clip)
    || draft.eventKind !== fresh.eventKind || JSON.stringify(draft.eventIds) !== JSON.stringify(fresh.eventIds) || JSON.stringify(draft.events) !== JSON.stringify(fresh.events)
    || reviewChanged(draft, fresh)));
  const preview = useMemo(() => { try {
    if (!draft || Object.values(settings).some(value => !value.trim())) return undefined;
    return humanVariantMidiEventPhraseTransformPreview(draft.clip, draft.eventKind, draft.eventIds, { startTick: Number(settings.startTick), timeScale: Number(settings.timeScale), valueScale: Number(settings.valueScale), valueCenter: Number(settings.valueCenter) });
  } catch { return undefined; } }, [draft, settings]);
  const load = () => { if (busy || pending.current || !fresh) return; setTrackId(fresh.track.id); setClipId(fresh.clip.id); setEventKind(fresh.eventKind); setEventIds([...fresh.eventIds]); if (!draft) setSettings(blankSettings()); setDraft(fresh); setMessage(''); };
  const clearEvents = () => { setEventIds([]); setEventPage(0); setSettings(blankSettings()); setMessage(''); };
  const cancel = () => { if (busy || pending.current) return; setDraft(undefined); setTrackId(''); setClipId(''); setEventKind(''); clearEvents(); };
  const save = async () => {
    if (busy || pending.current || !draft || unavailable || !preview || !preview.changedCount) return;
    if (changed) { setMessage('The recorded track, clip, event kind, events, memberships, comp ranges or comparison changed. Reload the full originals and selected events before transforming.'); return; }
    let request: PhraseRequest;
    try { request = midiEventGroupEditRequest('transform-midi-event-phrase', draft, project, variant, [preview.settings]); }
    catch { setMessage('Compare this active variant again and reload complete MIDI event phrase originals, then author valid timing and value settings.'); return; }
    await submit(() => onSave(request), () => { setDraft(undefined); },
      'Variant MIDI event phrase transformation was not confirmed. Compare again before drafting another proposal.');
  };
  const lanes = draft ? Object.values(draft.context.takeLanes).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const clips = draft ? Object.values(draft.context.clips).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const ranges = draft ? Object.values(draft.context.compSegments).filter(row => row.trackId === draft.track.id).sort((a, b) => a.id.localeCompare(b.id)) : [];
  const lane = draft?.clip.takeLaneId ? draft.context.takeLanes[draft.clip.takeLaneId] : null;
  const sourceStart = draft ? Math.min(...draft.events.map(event => event.tick)) : 0, sourceLast = draft ? Math.max(...draft.events.map(event => event.tick)) : 0;
  const audibleEnd = draft ? Math.min(draft.clip.durationTicks, draft.clip.loopEnabled ? draft.clip.loopLengthTicks ?? draft.clip.durationTicks : draft.clip.durationTicks) : 0;
  const fields: { key: keyof SettingsText; label: string; min?: number; max?: number; step: number | 'any' }[] = [
    { key: 'startTick', label: 'Variant MIDI event transform start tick', min: 0, max: Number.MAX_SAFE_INTEGER, step: 1 },
    { key: 'timeScale', label: 'Variant MIDI event transform time multiplier', min: 0, step: 'any' },
    { key: 'valueScale', label: 'Variant MIDI event transform value multiplier', step: 'any' },
    { key: 'valueCenter', label: 'Variant MIDI event transform value center', min: kindChoice === 'control' ? 0 : -1, max: kindChoice === 'control' ? 127 : 1, step: 'any' },
  ];
  return <>
    <small>Choose a recorded MIDI or instrument track, one MIDI clip, controller or pitch-bend kind and 1–512 source events. Transform timing and values while keeping event identities, recorded order, channels and controllers. Time scales from the first tick and rounds to whole ticks. A zero value multiplier flattens around the center; negative values invert. Out-of-range results reject the whole edit. Notes, other events, fades, loop and arrangement length stay recorded. Instrument support determines playback. Review complete originals and author all four settings. Undo restores the previous clip.</small>
    <label>Compared variant track for MIDI event phrase transformation<select aria-label="Compared variant track for MIDI event phrase transformation" value={choice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !tracks.length} onChange={event => { setTrackId(event.target.value); setClipId(''); setEventKind(''); clearEvents(); }}>
      <option value="">{tracks.length ? 'Choose a compared MIDI or instrument track.' : available.supported ? 'Compared variant has no supported recorded tracks.' : 'Compare to obtain complete originals.'}</option>
      {tracks.map(row => <option key={row.id} value={row.id}>{row.name} · {row.kind} · {row.id}</option>)}
    </select></label>
    <label>Compared variant MIDI clip for event phrase transformation<select aria-label="Compared variant MIDI clip for event phrase transformation" value={clipChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !choice || !trackClips.length} onChange={event => { setClipId(event.target.value); setEventKind(''); clearEvents(); }}>
      <option value="">{trackClips.length ? 'Choose a recorded MIDI clip.' : 'This track has no recorded MIDI clips.'}</option>
      {trackClips.map(row => <option key={row.id} value={row.id}>{row.name} · {row.id}</option>)}
    </select></label>
    <label>Recorded MIDI event transform kind<select aria-label="Recorded MIDI event transform kind" value={kindChoice} style={{ minWidth: 0 }} disabled={busy || Boolean(draft) || !clipChoice} onChange={event => { setEventKind(event.target.value as HumanVariantMidiEventPhraseTransformKind | ''); clearEvents(); }}>
      <option value="">Choose recorded controller or pitch-bend events.</option><option value="control">Controller events</option><option value="bend">Pitch bends</option>
    </select></label>
    {!draft && <fieldset aria-label="Recorded source events for variant phrase transformation" disabled={busy || !clipChoice || !kindChoice} style={{ minWidth: 0, margin: 0 }}>
      <legend>Choose source MIDI events · {eventIds.length} selected</legend>
      <small>Recorded event order and equal-tick precedence are retained. At most 512 events may be transformed in one proposal.</small>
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
      {!draft ? <button type="button" disabled={busy || !fresh} onClick={load}>Begin variant MIDI event phrase transformation draft</button> : <button type="button" disabled={busy || !fresh} onClick={load}>Reload compared variant MIDI event phrase transformation</button>}
      <small>Begin captures the explicit event selection and focuses four blank settings. Unsafe source timing or invalid orders/memberships withhold capture. Reload keeps the same track, clip, kind and event IDs with your authored settings. Cancel clears every choice and setting.</small>
    </div>
    {draft && <>
      {fields.map(field => <label key={field.key}>{field.label}<input ref={field.key === 'startTick' ? startInput : undefined} aria-label={field.label} type="number" min={field.min} max={field.max} step={field.step} value={settings[field.key]} disabled={busy} onChange={event => { const value = event.target.value; setSettings(previous => ({ ...previous, [field.key]: value })); setMessage(''); }} onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing) void save(); } else if (event.key === 'Escape') { event.preventDefault(); cancel(); } }} /></label>)}
      {Object.values(settings).some(value => value.trim()) && !preview && <small role="status" aria-label="MIDI event transform settings feedback">Enter all four settings: a safe whole start tick, positive finite time multiplier, finite value multiplier and a center from {kindChoice === 'control' ? '0 to 127' : '−1 to 1'}. Results must remain within safe timing and value bounds.</small>}
      {preview && !preview.changedCount && <small role="status" aria-label="MIDI event transform no changes">These settings leave the selected events unchanged. Change timing or values to save a proposal.</small>}
      <dl className="variants-meter-scope" aria-label="Variant MIDI event phrase transformation draft scope">
        <div><dt>Project</dt><dd>{draft.projectName}</dd><dd>{draft.review.expectedProject.projectId}</dd></div><div><dt>Project creation</dt><dd>{draft.review.expectedProject.createdAt}</dd></div><div><dt>Project revision</dt><dd>{draft.review.expectedProject.revision}</dd></div>
        <div><dt>Variant proposal</dt><dd>{draft.variantName}</dd><dd>{draft.review.expectedVariant.variantId}</dd></div><div><dt>Variant creation</dt><dd>{draft.review.expectedVariant.createdAt}</dd></div><div><dt>Variant revision</dt><dd>{draft.review.expectedVariant.revision}</dd></div>
        <div><dt>Chosen track</dt><dd>{draft.track.name}</dd><dd>{draft.track.id}</dd><dd>{draft.track.kind} · revision {draft.track.revision}</dd></div><div><dt>Chosen MIDI clip</dt><dd>{draft.clip.name}</dd><dd>{draft.clip.id}</dd><dd>revision {draft.clip.revision}</dd></div>
        <div><dt>Recorded take lane</dt><dd>{lane?.name ?? 'Unlaned'}</dd><dd>{lane?.id ?? 'No lane binding'}</dd></div><div><dt>Recorded event kind</dt><dd>{draft.eventKind === 'control' ? 'Controller events' : 'Pitch bends'}</dd></div><div><dt>Selected events</dt><dd>{draft.eventIds.length}</dd></div>
        <div><dt>Source phrase start</dt><dd>{sourceStart}</dd></div><div><dt>Source last event</dt><dd>{sourceLast}</dd></div><div><dt>Phrase span</dt><dd>{sourceLast - sourceStart} ticks</dd></div><div><dt>Authored start tick</dt><dd>{preview?.settings.startTick ?? 'Enter settings'}</dd></div><div><dt>Time multiplier</dt><dd>{preview?.settings.timeScale ?? 'Enter settings'}</dd></div><div><dt>Value multiplier</dt><dd>{preview?.settings.valueScale ?? 'Enter settings'}</dd></div><div><dt>Value center</dt><dd>{preview?.settings.valueCenter ?? 'Enter settings'}</dd></div><div><dt>Derived last event</dt><dd>{preview?.destinationLastTick ?? 'Enter settings'}</dd></div><div><dt>Changed events</dt><dd>{preview?.changedCount ?? 'Enter settings'}</dd></div><div><dt>Audible clip/loop end</dt><dd>{audibleEnd}</dd></div>
      </dl>
      {preview && preview.destinationLastTick >= audibleEnd && <small role="status" aria-label="MIDI event transform audible range">Some transformed events are stored at or beyond the clip or loop playback end. The arrangement length stays unchanged.</small>}
      <div aria-label="Chosen variant MIDI event phrase transformation originals">
        <RecordedOriginal row={draft.track} label="Chosen recorded MIDI event transform track" open />
        <RecordedOriginal row={draft.clip} label="Chosen recorded MIDI event transform clip" />
        <RecordedOriginal row={lane} label="Recorded MIDI event transform take lane or Unlaned" />
        <RecordedOriginal row={lanes} label="Recorded MIDI event transform lane set" />
        <RecordedOriginal row={clips} label="Recorded MIDI event transform track clips" />
        <RecordedOriginal row={ranges} label="Recorded MIDI event transform comp ranges" />
        <RecordedOriginal row={draft.eventIds} label="Captured transform source event IDs" />
        <RecordedOriginal row={draft.events} label="Captured transform selected event originals" />
      </div>
      <details className="variants-text-detail"><summary>Proposed musical event transformation</summary><div aria-label="Captured MIDI event phrase transformation preview">
        {preview ? <RecordedOriginal row={preview} label="Derived MIDI event transform musical values and timing" /> : <small>Author all four valid settings to review proposed event values.</small>}
        <small>Existing event identities, channels, controllers and recorded order stay intact. Only changed events update; settings that leave them unchanged cannot be saved. Musical values remain separate from the full recorded originals.</small>
      </div></details>
      <details className="variants-text-detail"><summary>Captured proposal frames</summary><dl className="variants-meter-scope" aria-label="Captured MIDI event phrase transformation proposal frames">
        <div><dt>Variant status</dt><dd>{draft.review.expectedVariant.status}</dd></div><div><dt>Base checkpoint</dt><dd>{draft.review.expectedVariant.baseCheckpointId}</dd></div><div><dt>Variant snapshot</dt><dd>{draft.review.expectedVariant.snapshotAssetId ?? 'None'}</dd></div><div><dt>Variant project revision</dt><dd>{draft.review.expectedVariant.projectRevision}</dd></div>
        <div><dt>Comparison version</dt><dd>{draft.review.comparison.comparisonCapture?.version}</dd></div><div><dt>Comparison project</dt><dd>{draft.review.comparison.comparisonCapture?.projectId}</dd></div><div><dt>Comparison project revision</dt><dd>{draft.review.comparison.comparisonCapture?.projectRevision}</dd></div><div><dt>Comparison variant</dt><dd>{draft.review.comparison.comparisonCapture?.variantId}</dd></div><div><dt>Comparison variant revision</dt><dd>{draft.review.comparison.comparisonCapture?.variantRevision}</dd></div><div><dt>Comparison state digest</dt><dd>{draft.review.comparison.comparisonCapture?.stateSha256}</dd></div>
      </dl></details>
      <details className="variants-text-detail"><summary>Captured complete MIDI event phrase transformation originals</summary><div aria-label="Captured variant MIDI event phrase transformation content">
        {(['tracks', 'clips', 'takeLanes', 'compSegments'] as const).map(kind => <details key={kind} className="variants-text-detail"><summary>{kind} · {Object.keys(draft.context[kind]).length} originals</summary>
          {Object.values(draft.context[kind]).map((row, index) => <RecordedOriginal key={row.id} row={row} label={'Captured ' + kind + ' original ' + (index + 1) + ' · ' + row.id} />)}
        </details>)}
      </div></details>
      {unavailable && <small role="status" aria-label="Captured MIDI event phrase transformation availability">This comparison cannot recapture the same chosen MIDI clip, event kind and event IDs with valid originals and memberships. Compare again, or Cancel to choose another phrase.</small>}
    </>}
    <div className="variants-meter-actions">
      <button type="button" className="primary" disabled={busy || !draft || unavailable || !preview || !preview.changedCount} onClick={() => { void save(); }}>Save captured variant MIDI event phrase transformation proposal</button>
      <button type="button" disabled={busy || !draft} onClick={cancel}>Cancel variant MIDI event phrase transformation draft</button>
    </div>
    {message && <p className="variants-lyric-message" role="status" aria-label="MIDI event phrase transformation draft feedback" aria-live="polite">{message}</p>}
  </>;
}
