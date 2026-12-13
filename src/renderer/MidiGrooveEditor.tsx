import { useEffect, useMemo, useRef, useState } from 'react';
import { GrooveTemplateLibrary } from './GrooveTemplateLibrary';
import type { GrooveTemplateSettings } from '../common/groove-templates';
import { previewMidiGroove, type AIMuseProject, type MidiClip, type MidiGrooveInput, type ProjectTransaction } from '@aimuse/core';
import { transaction, type UiEditOptions } from './editor-helpers';
import { authoredSettings, authoredInput, emptyFields, staleGrooveCapture, type Capture } from './midi-groove-input';

const PAGE_SIZE = 128;

export function MidiGrooveEditor({ project, clip, selectedNoteIds, onApply, onPendingChange }: {
  project: AIMuseProject; clip: MidiClip; selectedNoteIds: string[];
  onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
  onPendingChange(pending: boolean): void;
}) {
  const [scope, setScope] = useState<'' | MidiGrooveInput['scope']>('');
  const [capture, setCapture] = useState<Capture>();
  const [fields, setFields] = useState(emptyFields);
  const [page, setPage] = useState(0);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const pendingRef = useRef(false), mounted = useRef(true);
  const authorEpoch = useRef(0), renderedEpoch = authorEpoch.current;
  const templateSettings = useMemo(() => { try { return authoredSettings(fields); } catch { return undefined; } }, [fields]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const reviewed = useMemo(() => {
    if (!capture) return {};
    try { return { preview: previewMidiGroove(capture.clip, authoredInput(capture, fields)) }; }
    catch (error) { return { error: error instanceof Error ? error.message : 'Groove preview is unavailable.' }; }
  }, [capture, fields]);
  const stale = staleGrooveCapture(capture, project, clip, selectedNoteIds);
  const projectBudgetUnavailable = !Number.isSafeInteger(project.revision) || project.revision < 0 || !Number.isSafeInteger(project.revision + 1);
  const preview = reviewed.preview;
  const pages = Math.max(1, Math.ceil((preview?.notes.length ?? 0) / PAGE_SIZE)), shownPage = Math.min(page, pages - 1);
  const rows = preview?.notes.slice(shownPage * PAGE_SIZE, (shownPage + 1) * PAGE_SIZE) ?? [];
  const captureSource = () => {
    if (pendingRef.current || !scope) return;
    if (scope === 'selected' && (!selectedNoteIds.length || new Set(selectedNoteIds).size !== selectedNoteIds.length || selectedNoteIds.some(id => !Object.hasOwn(clip.notes, id)))) {
      setMessage('Choose an available, nonempty note selection before capturing selected scope.'); return;
    }
    authorEpoch.current++;
    setCapture({ projectId: project.id, projectCreatedAt: project.createdAt, clip: structuredClone(clip), scope, noteIds: scope === 'selected' ? [...selectedNoteIds] : [...clip.noteOrder] });
    setPage(0); setMessage('');
  };
  const reset = () => { authorEpoch.current++; setCapture(undefined); setScope(''); setFields(emptyFields); setPage(0); };
  const apply = async () => {
    if (pendingRef.current || authorEpoch.current !== renderedEpoch || !capture || !preview || stale || projectBudgetUnavailable || !preview.changedCount) return;
    const edit = transaction(project, 'Groove MIDI', [{
      kind: 'midi.semantic', action: 'groove', clipId: capture.clip.id, expectedRevision: capture.clip.revision,
      scope: capture.scope, ...(capture.scope === 'selected' ? { noteIds: [...capture.noteIds] } : {}),
      ...preview.settings, grooveOffsetsTicks: [...preview.settings.grooveOffsetsTicks],
    }]);
    pendingRef.current = true; setPending(true); onPendingChange(true);
    reset(); setMessage('Applying the reviewed Groove…');
    try {
      const confirmed = await onApply(edit, { preserveRevisions: true });
      if (mounted.current) setMessage(confirmed ? 'Groove applied. Undo restores the previous notes. Capture again to author another application.' : 'Groove was not confirmed. Capture the current source before trying again.');
    } catch (error) {
      if (mounted.current) setMessage(error instanceof Error ? error.message : 'Groove was not confirmed. Capture the current source before trying again.');
    } finally {
      pendingRef.current = false; onPendingChange(false);
      if (mounted.current) setPending(false);
    }
  };
  const editField = (key: keyof typeof fields, value: string) => { if (!pendingRef.current) { authorEpoch.current++; setFields(old => ({ ...old, [key]: value })); setMessage(''); setPage(0); } };
  const loadTemplate = (value: GrooveTemplateSettings) => {
    if (pendingRef.current || authorEpoch.current !== renderedEpoch || !capture || stale) return false;
    authorEpoch.current++; setFields({ grid: String(value.gridTicks), offsets: value.grooveOffsetsTicks.join(', '), strength: String(value.strength) }); setPage(0); setMessage('Template timing loaded. Review the new preview before explicitly applying Groove.'); return true;
  };
  return <section className="midi-groove-editor" aria-label="Groove timing pattern" onKeyDown={event => {
    event.stopPropagation();
    if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)) event.preventDefault();
  }}>
    <h4>Groove timing pattern</h4>
    <p>Add an authored timing pattern to original note starts. Grid chooses the pattern slot; off-grid timing is retained.</p>
    <div className="groove-fields">
      <label>Scope<select aria-label="Groove scope" value={scope} disabled={pending} onChange={event => { authorEpoch.current++; setScope(event.target.value as typeof scope); setCapture(undefined); setPage(0); setMessage(''); }}>
        <option value="">Choose scope…</option><option value="selected">Selected notes ({selectedNoteIds.length})</option><option value="all">All clip notes ({clip.noteOrder.length})</option>
      </select></label>
      <label>Grid ticks<input aria-label="Groove grid ticks" inputMode="numeric" value={fields.grid} disabled={pending} onChange={event => editField('grid', event.target.value)} /></label>
      <label className="groove-offset-field">Offsets in ticks · 2–64 comma-separated steps<textarea aria-label="Groove offsets ticks" rows={2} value={fields.offsets} disabled={pending} onChange={event => editField('offsets', event.target.value)} /></label>
      <label>Strength · 0 to 1<input aria-label="Groove strength" inputMode="decimal" value={fields.strength} disabled={pending} onChange={event => editField('strength', event.target.value)} /></label>
    </div>
    <GrooveTemplateLibrary settings={templateSettings} draftHasValues={Object.values(fields).some(value => Boolean(value.trim()))} draftVersion={renderedEpoch} canLoad={Boolean(capture && !stale)} disabled={pending} isBlocked={() => pendingRef.current || !mounted.current} isDraftCurrent={() => authorEpoch.current === renderedEpoch} onLoad={loadTemplate} />
    <div className="groove-actions">
      <button aria-label="Capture Groove source" disabled={pending || !scope} onClick={captureSource}>{capture ? 'Recapture current source' : 'Capture current source'}</button>
      <button aria-label="Apply Groove" disabled={pending || !capture || !preview?.changedCount || stale || projectBudgetUnavailable} onClick={() => void apply()}>{pending ? 'Applying…' : 'Apply Groove'}</button>
      <button aria-label="Cancel Groove draft" disabled={pending} onClick={() => { reset(); setMessage('Groove draft cleared.'); }}>Clear draft</button>
    </div>
    {message && <p role="status">{message}</p>}
    {!capture && !pending && <p>Choose a scope and capture its current source, then enter all three settings to review the result. Nothing is applied while editing.</p>}
    {capture && <p className="groove-source">Captured {capture.scope} scope: {capture.noteIds.length} notes · Clip {capture.clip.name} ({capture.clip.id}), revision {capture.clip.revision}. Arrangement start {capture.clip.startTick}; length {capture.clip.durationTicks}; loop {capture.clip.loopEnabled ? 'on' : 'off'}{capture.clip.loopLengthTicks === undefined ? '' : ', period ' + capture.clip.loopLengthTicks}.</p>}
    {stale && <p role="alert">The captured clip or selected scope changed. This preview retains the old source. Recapture the current source before applying.</p>}
    {capture && projectBudgetUnavailable && <p role="alert">The project revision budget is unavailable. Groove cannot be applied.</p>}
    {reviewed.error && <p role="alert">{reviewed.error}</p>}
    {preview && <>
      <p className="groove-summary" role="status">{preview.changedCount} starts change; {preview.unchangedSelectedNoteCount} captured notes stay at their starts. {preview.unchangedClipNoteCount} clip notes remain unchanged. Cycle {preview.cycleTicks} ticks ({preview.settings.grooveOffsetsTicks.length} steps × {preview.settings.gridTicks}); strength {preview.settings.strength}. Only changed notes use one revision each; clip uses {preview.canonicalClipRevisionIncrement}; project uses {preview.changedCount ? 1 : 0}.</p>
      {!preview.changedCount && <p>No note starts change. Apply is unavailable and no history entry will be created.</p>}
      <nav className="groove-actions" aria-label="Groove preview pages">
        <button aria-label="Previous Groove preview page" disabled={pending || shownPage === 0} onClick={() => setPage(shownPage - 1)}>Previous</button>
        <span>Notes {rows.length ? shownPage * PAGE_SIZE + 1 : 0}–{Math.min((shownPage + 1) * PAGE_SIZE, preview.notes.length)} of {preview.notes.length} · page {shownPage + 1}/{pages}</span>
        <button aria-label="Next Groove preview page" disabled={pending || shownPage + 1 >= pages} onClick={() => setPage(shownPage + 1)}>Next</button>
      </nav>
      <ol className="groove-preview" aria-label="Groove linked note preview" start={shownPage * PAGE_SIZE + 1}>{rows.map(row => <li key={row.sourceNoteId}>
        <strong className="groove-note-id">{row.sourceNoteId}</strong>
        <dl>
          <div><dt>Start ticks</dt><dd>{row.source.startTick} → {row.proposed.startTick}</dd></div>
          <div><dt>Full end ticks</dt><dd>{row.sourceEndTick} → {row.proposedEndTick}</dd></div>
          <div><dt>Nearest step / slot</dt><dd>{row.nearestGridStep} / {row.patternIndex + 1}</dd></div>
          <div><dt>Offset / applied delta</dt><dd>{row.offsetTicks} / {row.appliedDeltaTicks}</dd></div>
          <div><dt>Duration</dt><dd>{row.source.durationTicks}</dd></div>
          <div><dt>Pitch / channel</dt><dd>{row.source.pitch} / {row.source.channel + 1}</dd></div>
          <div><dt>Velocity / release</dt><dd>{row.source.velocity} / {row.source.releaseVelocity}</dd></div>
          <div><dt>Probability</dt><dd>{row.source.probability}</dd></div>
        </dl>
        <details><summary>Original note record</summary><pre>{JSON.stringify(capture!.clip.notes[row.sourceNoteId], null, 2)}</pre></details>
      </li>)}</ol>
    </>}
    <p>Phase starts at clip-local tick 0. Exact half-grid ties choose the later step; scaled offset half ties round forward. Simultaneous starts share a shift. No clamping, wrapping, merging or clip expansion occurs. Existing overlaps and stored notes outside the clip remain; extend the clip to hear notes beyond its length.</p>
    <p>Duration, identity, order, pitch, velocity, release, channel, probability, unselected notes, CC/bends and clip/loop settings are preserved. Previewing is read-only. Apply again recomputes slots and can accumulate or reclassify timing; a negative pattern is not a promised inverse. Use Undo to reverse an application.</p>
  </section>;
}
