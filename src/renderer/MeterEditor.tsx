import { useEffect, useRef, useState } from 'react';
import type { AIMuseProject, ProjectTransaction, TimeSignatureEvent } from '@aimuse/core';
import { createMeterMap, sortedMeterEvents } from '../../packages/core/src/meter';
import { CommitNumberInput } from './CommitControls';
import { entity, transaction, type UiEditOptions } from './editor-helpers';
import { useCapturedEntityEdits } from './use-captured-entity-edits';

export function MeterEditor({ project, selectionStart, onApply }: { project: AIMuseProject; selectionStart: number; onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean> }) {
  const [newTick, setNewTick] = useState(selectionStart);
  const pending = useRef(false); const mounted = useRef(true); const [adding, setAdding] = useState(false); const [status, setStatus] = useState('');
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { setNewTick(selectionStart); }, [selectionStart]);
  const events = sortedMeterEvents(project); const occupied = events.some(event => event.tick === newTick);
  const add = async () => {
    if (occupied || pending.current) return;
    const previous = createMeterMap(project).meterAtTick(newTick);
    const edit = transaction(project, 'Add meter event', [{ kind: 'meter.upsert', event: { ...entity('meter'), tick: newTick, numerator: previous.numerator, denominator: previous.denominator } }]);
    pending.current = true; setAdding(true); setStatus('Adding meter event…'); let accepted = false;
    try { accepted = await onApply(edit, { preserveRevisions: true }); }
    catch { /* Keep the insertion position available for a deliberate retry. */ }
    finally { pending.current = false; if (mounted.current) { setAdding(false); setStatus(accepted ? 'Meter event added.' : 'Meter event was not added. Retry from the current map.'); } }
  };
  return <section className="meter-editor" aria-label="Meter map">
    <div className="section-heading"><span>Meter map</span><small>Time signatures</small></div>
    <div className="tempo-insert" aria-busy={adding}><label>New tick<CommitNumberInput aria-label="New meter tick" integer min={0} max={Number.MAX_SAFE_INTEGER} step={project.settings.ppq} value={newTick} disabled={adding} onCommit={setNewTick} /></label><button onClick={() => void add()} disabled={occupied || adding}>＋ Add meter</button></div>
    <p className={status ? 'muted-copy' : 'visually-hidden'} role="status" aria-label="Meter insertion status" aria-live="polite" aria-atomic="true">{status}</p>
    {events.map(event => <MeterRow key={`${project.id}:${event.id}`} project={project} event={event} onApply={onApply} />)}
    <p className="muted-copy">Each change starts a new bar. A partial bar before a change counts once. Beats follow the denominator (6/8 has six eighth-note beats).</p>
  </section>;
}

function MeterRow({ project, event, onApply }: { project: AIMuseProject; event: TimeSignatureEvent; onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean> }) {
  const edit = useCapturedEntityEdits(project, event, 'Meter', onApply);
  const update = (field: 'tick' | 'numerator' | 'denominator', value: number, captured = true) => void edit.submit(captured ? field : undefined, base => transaction(project, 'Edit meter event', [{ kind: 'meter.upsert', event: { ...base, [field]: value }, expectedRevision: base.revision }]));
  return <div className="tempo-row" role="group" aria-label={`Meter event at tick ${event.tick}`} aria-busy={edit.busy}>
    <label>Tick<CommitNumberInput aria-label="Meter tick" integer min={1} max={Number.MAX_SAFE_INTEGER} step={project.settings.ppq} value={event.tick} resetKey={edit.resetKey} disabled={event.tick === 0 || edit.busy} onFocus={() => edit.capture('tick')} onCommit={tick => update('tick', tick)} /></label>
    <label>Beats<CommitNumberInput aria-label="Meter numerator" integer min={1} max={32} value={event.numerator} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('numerator')} onCommit={numerator => update('numerator', numerator)} /></label>
    <label>Unit<select aria-label="Meter denominator" value={event.denominator} disabled={edit.busy} onChange={e => update('denominator', Number(e.target.value), false)}>{[1, 2, 4, 8, 16, 32].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
    <button aria-label="Delete meter event" disabled={event.tick === 0 || edit.busy} title={event.tick === 0 ? 'The starting meter is required' : 'Delete meter event'} onClick={() => void edit.submit(undefined, base => transaction(project, 'Delete meter event', [{ kind: 'meter.delete', eventId: base.id, expectedRevision: base.revision }]))}>×</button>
    <p className={edit.status ? 'structure-edit-status' : 'visually-hidden'} role="status" aria-label="Meter edit status" aria-live="polite" aria-atomic="true">{edit.status}</p>
  </div>;
}
