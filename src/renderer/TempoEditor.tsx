import { useEffect, useRef, useState } from 'react';
import type { AIMuseProject, ProjectTransaction, TempoEvent } from '@aimuse/core';
import { sortedTempoEvents, tempoAtTick } from '../../packages/core/src/time';
import { CommitNumberInput } from './CommitControls';
import { entity, transaction, type UiEditOptions } from './editor-helpers';
import { useCapturedEntityEdits } from './use-captured-entity-edits';

export function TempoEditor({ project, selectionStart, onApply }: {
  project: AIMuseProject; selectionStart: number; onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>;
}) {
  const [newTick, setNewTick] = useState(selectionStart);
  const pending = useRef(false); const mounted = useRef(true); const [adding, setAdding] = useState(false); const [status, setStatus] = useState('');
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    // Timeline selection is an external source for the insertion position.
    setNewTick(selectionStart);
  }, [selectionStart]);
  const events = sortedTempoEvents(project);
  const occupied = events.some(event => event.tick === newTick);
  const add = async () => {
    if (occupied || pending.current) return;
    const previous = events.findLast(event => event.tick <= newTick);
    const event: TempoEvent = { ...entity('tempo'), tick: newTick, bpm: tempoAtTick(project, newTick), curve: previous?.curve ?? 'step' };
    pending.current = true; setAdding(true); setStatus('Adding tempo event…'); let accepted = false;
    try { accepted = await onApply(transaction(project, 'Add tempo event', [{ kind: 'tempo.upsert', event }]), { preserveRevisions: true }); }
    catch { /* Keep the insertion position available for a deliberate retry. */ }
    finally { pending.current = false; if (mounted.current) { setAdding(false); setStatus(accepted ? 'Tempo event added.' : 'Tempo event was not added. Retry from the current map.'); } }
  };
  return <section className="tempo-editor" aria-label="Tempo map">
    <div className="section-heading"><span>Tempo map</span><small>BPM</small></div>
    <div className="tempo-insert" aria-busy={adding}><label>New tick<CommitNumberInput aria-label="New tempo tick" integer min={0} max={Number.MAX_SAFE_INTEGER} step={project.settings.ppq} value={newTick} disabled={adding} onCommit={setNewTick} /></label><button onClick={() => void add()} disabled={occupied || adding} title={occupied ? 'A tempo event already exists at this tick' : 'Add an event at this tick'}>＋ Add tempo</button></div>
    <p className={status ? 'muted-copy' : 'visually-hidden'} role="status" aria-label="Tempo insertion status" aria-live="polite" aria-atomic="true">{status}</p>
    {events.map(event => <TempoRow key={`${project.id}:${event.id}`} project={project} event={event} onApply={onApply} />)}
    <p className="muted-copy">Linear gradually changes BPM up to the next event. The starting tempo stays at tick 0.</p>
  </section>;
}

function TempoRow({ project, event, onApply }: { project: AIMuseProject; event: TempoEvent; onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean> }) {
  const edit = useCapturedEntityEdits(project, event, 'Tempo', onApply);
  const update = (field: 'tick' | 'bpm' | 'curve', value: number | TempoEvent['curve'], captured = true) => void edit.submit(captured ? field : undefined, base => transaction(project, 'Edit tempo event', [{ kind: 'tempo.upsert', event: { ...base, [field]: value }, expectedRevision: base.revision }]));
  return <div className="tempo-row" role="group" aria-label={`Tempo event at tick ${event.tick}`} aria-busy={edit.busy}>
    <label>Tick<CommitNumberInput aria-label="Tempo tick" integer min={1} max={Number.MAX_SAFE_INTEGER} step={project.settings.ppq} value={event.tick} resetKey={edit.resetKey} disabled={event.tick === 0 || edit.busy} onFocus={() => edit.capture('tick')} onCommit={tick => update('tick', tick)} /></label>
    <label>BPM<CommitNumberInput aria-label="BPM" min={20} max={400} step={1} value={event.bpm} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('bpm')} onCommit={bpm => update('bpm', bpm)} /></label>
    <label>To next<select aria-label="Tempo curve" value={event.curve} disabled={edit.busy} onChange={e => update('curve', e.target.value as TempoEvent['curve'], false)}><option value="step">Step</option><option value="linear">Linear</option></select></label>
    <button aria-label="Delete tempo event" disabled={event.tick === 0 || edit.busy} title={event.tick === 0 ? 'The starting tempo is required' : 'Delete tempo event'} onClick={() => void edit.submit(undefined, base => transaction(project, 'Delete tempo event', [{ kind: 'tempo.delete', eventId: base.id, expectedRevision: base.revision }]))}>×</button>
    <p className={edit.status ? 'structure-edit-status' : 'visually-hidden'} role="status" aria-label="Tempo edit status" aria-live="polite" aria-atomic="true">{edit.status}</p>
  </div>;
}
