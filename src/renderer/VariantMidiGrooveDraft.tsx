import { useDraftSubmission } from './draft-lifecycle';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GrooveTemplateLibrary } from './GrooveTemplateLibrary';
import type { AIMuseProject, Variant } from '@aimuse/core';
import { HumanVariantMidiGrooveSettingsSchema, humanVariantMidiGroovePreview, type HumanVariantMidiGrooveSettings, type HumanVariantMidiGrooveScope, type HumanVariantRequest } from '../common/human-variants';
import { captureVariantMidiGrooveDraft, variantMidiGrooveDraftContext, variantMidiGrooveRequest, type VariantMidiGrooveDraftCapture, type VariantReview } from './variant-dialog-model';

type GrooveRequest = Extract<HumanVariantRequest, { action: 'groove-midi-notes' }>;
const blank = () => ({ grid: '', offsets: '', strength: '' });
const PAGE_SIZE = 128;
function RecordedOriginal({ value, label }: { value: unknown; label: string }) {
  const [open, setOpen] = useState(false);
  return <details className="variants-text-detail" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{label}</summary>{open && <pre aria-label={label + ' full original'} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{JSON.stringify(value, null, 2)}</pre>}
  </details>;
}
function authoredSettings(fields: ReturnType<typeof blank>): HumanVariantMidiGrooveSettings {
  const integer = (value: string) => /^[+-]?\d+$/.test(value.trim()) && Number.isSafeInteger(Number(value));
  if (!integer(fields.grid) || Number(fields.grid) < 1) throw new Error('Enter a positive safe integer grid.');
  const offsets = fields.offsets.split(',').map(value => value.trim());
  if (offsets.length < 2 || offsets.length > 64 || offsets.some(value => !integer(value))) throw new Error('Enter 2–64 signed safe integer offsets, separated by commas.');
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(fields.strength.trim())) throw new Error('Enter strength from 0 to 1.');
  const parsed = HumanVariantMidiGrooveSettingsSchema.safeParse({ gridTicks: Number(fields.grid), grooveOffsetsTicks: offsets.map(Number), strength: Number(fields.strength) });
  if (!parsed.success) throw new Error('Author a positive safe grid, 2–64 signed offsets, safe complete cycle and finite strength from 0 to 1.');
  return parsed.data;
}
export function VariantMidiGrooveDraft({ project, variant, review, disabled, onSave }: {
  project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: GrooveRequest): Promise<void>;
}) {
  const [trackId, setTrackId] = useState(''), [clipId, setClipId] = useState(''), [scope, setScope] = useState<'' | 'selected' | 'all'>('');
  const [noteIds, setNoteIds] = useState<string[]>([]), [notePage, setNotePage] = useState(0), [previewPage, setPreviewPage] = useState(0);
  const [draft, setDraft] = useState<VariantMidiGrooveDraftCapture>(), [fields, setFields] = useState(blank);
  const gridInput = useRef<HTMLInputElement>(null);
  const authorEpoch = useRef(0);
  const [renderedEpoch, setRenderedEpoch] = useState(0);
  const advanceAuthor = () => setRenderedEpoch(++authorEpoch.current);
  const templateSettings = useMemo(() => { try { return authoredSettings(fields); } catch { return undefined; } }, [fields]);
  const { pending, mounted, saving, message, setMessage, submit } = useDraftSubmission();
  useLayoutEffect(() => { if (draft) gridInput.current?.focus(); }, [draft]);
  const available = useMemo(() => { try { return variantMidiGrooveDraftContext(review, project, variant); } catch { return undefined; } }, [review, project, variant]);
  const originals = draft?.context ?? available, chosenTrackId = draft?.track.id ?? trackId, chosenClipId = draft?.clip.id ?? clipId;
  const tracks = originals ? Object.values(originals.tracks).filter(track => track.kind === 'instrument' || track.kind === 'midi') : [];
  const clips = originals ? Object.values(originals.clips).filter(clip => clip.trackId === chosenTrackId && clip.kind === 'midi') : [];
  const source = originals?.clips[chosenClipId], sourceClip = source?.kind === 'midi' ? source : undefined;
  const selection = useMemo<HumanVariantMidiGrooveScope | undefined>(() => draft?.selection ?? (scope === 'selected' ? { scope, noteIds: [...noteIds] } : scope === 'all' ? { scope } : undefined), [draft, scope, noteIds]);
  const fresh = useMemo(() => {
    if (!selection || !chosenTrackId || !chosenClipId) return undefined;
    try { return captureVariantMidiGrooveDraft(review, project, variant, chosenTrackId, chosenClipId, selection); } catch { return undefined; }
  }, [review, project, variant, chosenTrackId, chosenClipId, selection]);
  const unavailable = Boolean(draft && !fresh);
  const changed = Boolean(draft && fresh && (draft.review.observedProject !== project || JSON.stringify(draft.context) !== JSON.stringify(fresh.context) || JSON.stringify(draft.track) !== JSON.stringify(fresh.track)
    || JSON.stringify(draft.clip) !== JSON.stringify(fresh.clip) || JSON.stringify(draft.selection) !== JSON.stringify(fresh.selection) || JSON.stringify(draft.sourceNoteIds) !== JSON.stringify(fresh.sourceNoteIds)
    || JSON.stringify(draft.notes) !== JSON.stringify(fresh.notes) || draft.projectName !== fresh.projectName || draft.variantName !== fresh.variantName
    || JSON.stringify(draft.review.expectedProject) !== JSON.stringify(fresh.review.expectedProject) || JSON.stringify(draft.review.expectedVariant) !== JSON.stringify(fresh.review.expectedVariant)
    || JSON.stringify(draft.review.comparison.comparisonCapture) !== JSON.stringify(fresh.review.comparison.comparisonCapture)));
  const reviewed = useMemo(() => {
    if (!draft || Object.values(fields).every(value => !value.trim())) return {};
    try { return { preview: humanVariantMidiGroovePreview(draft.clip, { ...draft.selection, ...authoredSettings(fields) }) }; }
    catch (error) { return { error: error instanceof Error ? error.message : 'Groove preview is unavailable.' }; }
  }, [draft, fields]);
  const preview = reviewed.preview, busy = disabled || saving;
  const capacityUnavailable = Boolean(draft && [project.revision, variant?.revision, draft.context.revision].some(value => typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || !Number.isSafeInteger(value + 1)));
  const sourceOrder = sourceClip?.noteOrder ?? [], sourcePages = Math.max(1, Math.ceil(sourceOrder.length / PAGE_SIZE)), sourcePage = Math.min(notePage, sourcePages - 1);
  const sourceRows = sourceOrder.slice(sourcePage * PAGE_SIZE, (sourcePage + 1) * PAGE_SIZE);
  const resultPages = Math.max(1, Math.ceil((preview?.notes.length ?? 0) / PAGE_SIZE)), resultPage = Math.min(previewPage, resultPages - 1);
  const rows = preview?.notes.slice(resultPage * PAGE_SIZE, (resultPage + 1) * PAGE_SIZE) ?? [];
  const reset = () => { advanceAuthor(); setDraft(undefined); setTrackId(''); setClipId(''); setScope(''); setNoteIds([]); setNotePage(0); setPreviewPage(0); setFields(blank()); };
  const clearSelection = () => { setNoteIds([]); setNotePage(0); setMessage(''); };
  const load = () => {
    if (busy || pending.current || !fresh) return;
    advanceAuthor();
    if (!draft) setFields(blank());
    setDraft(fresh); setTrackId(fresh.track.id); setClipId(fresh.clip.id); setScope(fresh.selection.scope);
    setNoteIds(fresh.selection.scope === 'selected' ? [...fresh.selection.noteIds] : []); setPreviewPage(0); setMessage('');
  };
  const save = async () => {
    if (busy || pending.current || authorEpoch.current !== renderedEpoch || !draft || unavailable || changed || !preview?.changedCount || capacityUnavailable) return;
    let request: GrooveRequest;
    try { request = variantMidiGrooveRequest(draft, project, variant, authoredSettings(fields)); }
    catch { setMessage('Compare again and reload the same complete Groove originals before saving.'); return; }
    await submit(() => onSave(request), () => { reset(); },
      'The Groove proposal was not confirmed. Compare again before drafting another proposal.');
  };
  const edit = (field: keyof typeof fields, value: string) => { if (!pending.current && !disabled) { advanceAuthor(); setFields(old => ({ ...old, [field]: value })); setPreviewPage(0); setMessage(''); } };
  const loadTemplate = (value: HumanVariantMidiGrooveSettings) => {
    if (busy || pending.current || authorEpoch.current !== renderedEpoch || !draft || unavailable || changed) return false;
    advanceAuthor(); setFields({ grid: String(value.gridTicks), offsets: value.grooveOffsetsTicks.join(', '), strength: String(value.strength) }); setPreviewPage(0); setMessage('Template timing loaded. Review the new preview before explicitly saving a Groove proposal.'); return true;
  };
  const sourceIdsMissing = noteIds.filter(id => !sourceClip || !Object.hasOwn(sourceClip.notes, id));
  return <details className="variants-lyric-draft" aria-label="Variant MIDI Groove proposal draft" onKeyDown={event => {
    event.stopPropagation();
    if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)) event.preventDefault();
  }}>
    <summary>Groove variant MIDI notes</summary>
    <small>Choose a compared track, MIDI clip and explicit selected/all scope. Capture full originals, then author a grid, 2–64 signed timing offsets and strength from 0 to 1. The shared timing pattern adds to original starts without snapping. This saves a variant proposal; Main stays unchanged until an explicit merge.</small>
    <label>Compared track for Groove<select aria-label="Compared variant track for Groove" value={chosenTrackId} disabled={busy || Boolean(draft) || !available} style={{ minWidth: 0 }} onChange={event => { setTrackId(event.target.value); setClipId(''); setScope(''); clearSelection(); }}>
      <option value="">{available ? 'Choose a compared MIDI or instrument track.' : 'Compare to obtain complete Groove originals.'}</option>
      {chosenTrackId && !tracks.some(track => track.id === chosenTrackId) && <option value={chosenTrackId} disabled>Unavailable recorded track · {chosenTrackId}</option>}
      {tracks.map(track => <option key={track.id} value={track.id}>{track.name} · {track.kind} · {track.id}</option>)}
    </select></label>
    <label>Compared MIDI clip for Groove<select aria-label="Compared variant MIDI clip for Groove" value={chosenClipId} disabled={busy || Boolean(draft) || !chosenTrackId || !available} style={{ minWidth: 0 }} onChange={event => { setClipId(event.target.value); setScope(''); clearSelection(); }}>
      <option value="">Choose a recorded MIDI clip.</option>
      {chosenClipId && !clips.some(clip => clip.id === chosenClipId) && <option value={chosenClipId} disabled>Unavailable recorded MIDI clip · {chosenClipId}</option>}
      {clips.map(clip => <option key={clip.id} value={clip.id}>{clip.name} · {clip.id}</option>)}
    </select></label>
    <label>Groove source scope<select aria-label="Variant Groove scope" value={draft?.selection.scope ?? scope} disabled={busy || Boolean(draft) || !sourceClip} onChange={event => { setScope(event.target.value as typeof scope); clearSelection(); }}>
      <option value="">Choose scope…</option><option value="selected">Explicit selected notes</option><option value="all">All {sourceOrder.length} recorded clip notes</option>
    </select></label>
    {!draft && scope === 'selected' && <fieldset aria-label="Recorded source notes for variant Groove" disabled={busy || !sourceClip} style={{ minWidth: 0, margin: 0 }}>
      <legend>Choose source MIDI notes · {noteIds.length} selected</legend><small>Choose explicit IDs in caller order. Up to 100,000 selected IDs; all scope uses the complete recorded order.</small>
      <nav className="groove-actions" aria-label="Variant Groove source pages"><button aria-label="Previous variant Groove source page" disabled={busy || sourcePage === 0} onClick={() => setNotePage(sourcePage - 1)}>Previous</button><span>Sources {sourceRows.length ? sourcePage * PAGE_SIZE + 1 : 0}–{Math.min((sourcePage + 1) * PAGE_SIZE, sourceOrder.length)} of {sourceOrder.length}</span><button aria-label="Next variant Groove source page" disabled={busy || sourcePage + 1 >= sourcePages} onClick={() => setNotePage(sourcePage + 1)}>Next</button></nav>
      <ul className="groove-preview">{sourceRows.map(id => <li key={id}><label style={{ display: 'flex', alignItems: 'start', gap: 6, overflowWrap: 'anywhere' }}><input aria-label={'Choose Groove source note ' + id} type="checkbox" style={{ width: 14, flex: '0 0 14px' }} checked={noteIds.includes(id)} disabled={busy || !sourceClip?.notes[id] || (!noteIds.includes(id) && noteIds.length >= 100000)} onChange={event => { setNoteIds(old => event.target.checked ? [...old, id] : old.filter(value => value !== id)); setMessage(''); }} /><span>{id} · tick {sourceClip?.notes[id]?.startTick} · MIDI {sourceClip?.notes[id]?.pitch}</span></label></li>)}</ul>
      <button aria-label="Clear variant Groove source notes" disabled={busy} onClick={clearSelection}>Clear chosen notes</button>
      {sourceIdsMissing.length > 0 && <p role="alert">Unavailable chosen note IDs: {sourceIdsMissing.join(', ')}. Nothing was substituted.</p>}
    </fieldset>}
    <div className="groove-actions">
      <button aria-label="Capture variant Groove originals" disabled={busy || !fresh} onClick={load}>{draft ? 'Reload same Groove sources' : 'Capture Groove sources'}</button>
      <button aria-label="Cancel variant Groove draft" disabled={busy} onClick={() => { reset(); setMessage(''); }}>Cancel Groove draft</button>
    </div>
    <GrooveTemplateLibrary settings={templateSettings} draftHasValues={Object.values(fields).some(value => Boolean(value.trim()))} draftVersion={renderedEpoch} canLoad={Boolean(draft && !unavailable && !changed)} disabled={busy} isBlocked={() => pending.current || disabled || !mounted.current} isDraftCurrent={() => authorEpoch.current === renderedEpoch} onLoad={loadTemplate} />
    {draft && <>
      <p style={{ overflowWrap: 'anywhere' }}>Captured {draft.selection.scope} · {draft.sourceNoteIds.length} notes. Track {draft.track.name} ({draft.track.id}); MIDI clip {draft.clip.name} ({draft.clip.id}), revision {draft.clip.revision}. Arrangement start {draft.clip.startTick}; length {draft.clip.durationTicks}; loop {draft.clip.loopEnabled ? 'on' : 'off'}{draft.clip.loopLengthTicks === undefined ? '' : ', period ' + draft.clip.loopLengthTicks}.</p>
      <div className="groove-fields">
        <label>Grid ticks<input ref={gridInput} aria-label="Variant Groove grid ticks" inputMode="numeric" value={fields.grid} disabled={busy} onChange={event => edit('grid', event.target.value)} /></label>
        <label>Strength · 0 to 1<input aria-label="Variant Groove strength" inputMode="decimal" value={fields.strength} disabled={busy} onChange={event => edit('strength', event.target.value)} /></label>
        <label className="groove-offset-field">Offsets in ticks · 2–64 comma-separated steps<textarea aria-label="Variant Groove offsets ticks" rows={2} value={fields.offsets} disabled={busy} onChange={event => edit('offsets', event.target.value)} /></label>
      </div>
      {unavailable && <p role="alert">The same recorded track, clip, source IDs or current comparison is unavailable. Compare again; no replacement is selected.</p>}
      {changed && <p role="alert">The complete Groove originals or comparison changed. Reload the same sources and review the result before saving.</p>}
      {capacityUnavailable && <p role="alert">The complete branch, Main project or variant revision budget is unavailable.</p>}
      {reviewed.error && <p role="alert">{reviewed.error}</p>}
      {preview && <>
        <p role="status">{preview.changedCount} starts change; {preview.unchangedSelectedNoteCount} captured notes stay at their starts. Cycle {preview.cycleTicks} ticks ({preview.settings.grooveOffsetsTicks.length} steps × {preview.settings.gridTicks}); strength {preview.settings.strength}. Changed-note cost {preview.canonicalTouchedNoteCount}; clip cost {preview.canonicalClipRevisionIncrement}; branch, Main and variant cost {preview.changedCount ? 1 : 0} each. Current branch/Main/variant revisions: {draft.context.revision}/{project.revision}/{variant?.revision}.</p>
        {!preview.changedCount && <p>No starts change. Save is unavailable and no proposal history will be created.</p>}
        <nav className="groove-actions" aria-label="Variant Groove preview pages"><button aria-label="Previous variant Groove preview page" disabled={busy || resultPage === 0} onClick={() => setPreviewPage(resultPage - 1)}>Previous</button><span>Notes {rows.length ? resultPage * PAGE_SIZE + 1 : 0}–{Math.min((resultPage + 1) * PAGE_SIZE, preview.notes.length)} of {preview.notes.length} · page {resultPage + 1}/{resultPages}</span><button aria-label="Next variant Groove preview page" disabled={busy || resultPage + 1 >= resultPages} onClick={() => setPreviewPage(resultPage + 1)}>Next</button></nav>
        <ol className="groove-preview" aria-label="Variant Groove linked note preview" start={resultPage * PAGE_SIZE + 1}>{rows.map(row => <li key={row.sourceNoteId}><strong style={{ overflowWrap: 'anywhere' }}>{row.sourceNoteId}</strong><dl>
          <div><dt>Start ticks</dt><dd>{row.source.startTick} → {row.proposed.startTick}</dd></div><div><dt>Full end ticks</dt><dd>{row.sourceEndTick} → {row.proposedEndTick}</dd></div>
          <div><dt>Nearest step / slot</dt><dd>{row.nearestGridStep} / {row.patternIndex + 1}</dd></div><div><dt>Offset / delta</dt><dd>{row.offsetTicks} / {row.appliedDeltaTicks}</dd></div>
          <div><dt>Duration</dt><dd>{row.source.durationTicks}</dd></div><div><dt>Pitch / channel</dt><dd>{row.source.pitch} / {row.source.channel + 1}</dd></div><div><dt>Velocity / release</dt><dd>{row.source.velocity} / {row.source.releaseVelocity}</dd></div><div><dt>Probability</dt><dd>{row.source.probability}</dd></div>
        </dl></li>)}</ol>
      </>}
      <button aria-label="Save variant Groove proposal" disabled={busy || unavailable || changed || capacityUnavailable || !preview?.changedCount} onClick={() => void save()}>{saving ? 'Saving…' : 'Save Groove proposal'}</button>
      <small>Phase begins at clip-local tick 0. Exact half-grid ties choose the later step; scaled offset half ties round forward. Duration, IDs/order, other musical fields, CC/bends, clip/loop and unrelated sources stay recorded. No clamp, wrap, merge or clip expansion occurs. Existing overlaps and out-of-clip storage remain. Repeating recomputes slots and may accumulate or reclassify; negative offsets are not a promised inverse. Use Undo to reverse a saved application.</small>
      <RecordedOriginal label="Groove chosen track" value={draft.track} /><RecordedOriginal label="Groove chosen MIDI clip" value={draft.clip} />
      <RecordedOriginal label="Groove selected original note records" value={{ selection: draft.selection, sourceNoteIds: draft.sourceNoteIds, notes: draft.notes }} />
      <RecordedOriginal label="Groove recorded take binding" value={draft.clip.takeLaneId ? draft.context.takeLanes[draft.clip.takeLaneId] : null} />
      <RecordedOriginal label="Groove same-track take lanes" value={Object.values(draft.context.takeLanes).filter(lane => lane.trackId === draft.track.id)} />
      <RecordedOriginal label="Groove same-track clips" value={Object.values(draft.context.clips).filter(clip => clip.trackId === draft.track.id)} />
      <RecordedOriginal label="Groove same-track comp ranges" value={Object.values(draft.context.compSegments).filter(segment => segment.trackId === draft.track.id)} />
      <RecordedOriginal label="Groove complete source context" value={draft.context} />
      <RecordedOriginal label="Groove three comparison frames" value={{ expectedProject: draft.review.expectedProject, expectedVariant: draft.review.expectedVariant, expectedComparison: draft.review.comparison.comparisonCapture }} />
    </>}
    {message && <p role="status">{message}</p>}
  </details>;
}
