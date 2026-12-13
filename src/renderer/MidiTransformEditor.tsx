import { useState } from 'react';
import type { AIMuseProject, MidiClip, ProjectOperation, ProjectTransaction } from '@aimuse/core';
import { CommitNumberInput } from './CommitControls';
import { transaction, type UiEditOptions } from './editor-helpers';
import { drumNoteLabels } from './drum-note-labels';
import { MidiGrooveEditor } from './MidiGrooveEditor';

type Transform = Exclude<Extract<ProjectOperation, { kind: 'midi.semantic' }>, { action: 'groove' }>;
type Action = Transform['action'] | 'groove';
const labels: Record<Action, string> = { quantize: 'Quantize', humanize: 'Humanize', transpose: 'Transpose', legato: 'Legato', duplicate: 'Duplicate', arpeggiate: 'Arpeggiate', groove: 'Groove' };
const descriptions: Record<Action, string> = {
  groove: 'Adds an explicitly authored timing pattern while retaining original off-grid timing.',
  quantize: 'Moves starts toward the nearest grid line; note lengths stay unchanged.',
  humanize: 'Seeded timing and velocity offsets. Applying again accumulates the same pattern; Undo restores the previous notes.',
  transpose: 'Moves pitches by semitones, clamped to MIDI 0–127.',
  legato: 'Connects notes in start-time order across selected channels. Negative gap adds overlap; the last note stays unchanged.',
  duplicate: 'Keeps the originals and creates new notes at the chosen tick offset.',
  arpeggiate: 'Orders notes by ascending pitch from their earliest start, spacing them by Step. Lengths are capped to Step.',
};

export function MidiTransformEditor({ project, clip, selectedNoteIds, onApply }: { project: AIMuseProject; clip: MidiClip; selectedNoteIds: string[]; onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean> }) {
  const selected = selectedNoteIds.filter(id => Boolean(clip.notes[id]));
  const [action, setAction] = useState<Action>('quantize');
  const [scope, setScope] = useState<'selected' | 'all'>(selected.length ? 'selected' : 'all');
  const [pending, setPending] = useState(false);
  const [groovePendingOwner, setGroovePendingOwner] = useState<string | null>(null);
  const grooveOwner = JSON.stringify([project.id, project.createdAt, clip.id, clip.createdAt]);
  const groovePending = groovePendingOwner === grooveOwner;
  const [values, setValues] = useState({ gridTicks: 240, strength: 100, seed: 42, timingTicks: 18, velocityAmount: 8, semitones: 12, gapTicks: 0, offsetTicks: clip.durationTicks, stepTicks: 240 });
  const count = scope === 'selected' ? selected.length : clip.noteOrder.length;
  const number = (key: keyof typeof values, label: string, min: number, max = Number.MAX_SAFE_INTEGER, integer = true) => <label key={key}>{label}<CommitNumberInput aria-label={`MIDI transform ${label}`} min={min} max={max} step={integer ? 1 : 'any'} value={values[key]} onCommit={value => setValues(old => ({ ...old, [key]: integer ? Math.round(value) : value }))} /></label>;
  const apply = async () => {
    if (action === 'groove' || pending || groovePending || !count || (action === 'legato' && count < 2)) return;
    const parameters: Partial<Transform> = action === 'quantize' ? { gridTicks: values.gridTicks, strength: values.strength / 100 }
      : action === 'humanize' ? { seed: values.seed, timingTicks: values.timingTicks, velocityAmount: values.velocityAmount / 100 }
      : action === 'transpose' ? { semitones: values.semitones }
      : action === 'legato' ? { gapTicks: values.gapTicks }
      : action === 'duplicate' ? { offsetTicks: values.offsetTicks } : { stepTicks: values.stepTicks };
    setPending(true);
    try { await onApply(transaction(project, `${labels[action]} MIDI`, [{ kind: 'midi.semantic', clipId: clip.id, action, ...parameters, noteIds: scope === 'selected' ? selected : undefined, expectedRevision: clip.revision }]), { preserveRevisions: true }); }
    finally { setPending(false); }
  };
  return <div className="midi-transform-editor">
    <div className={"midi-note-properties midi-transform-controls" + (action === 'groove' ? ' groove-action' : '')} role="group" aria-label="MIDI transformation controls">
      <label>Action<select aria-label="MIDI transform action" disabled={pending || groovePending} value={action} onChange={event => setAction(event.target.value as Action)}>{Object.entries(labels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      {action !== 'groove' && <><label>Scope<select aria-label="MIDI transform scope" value={scope} onChange={event => setScope(event.target.value as typeof scope)}><option value="selected" disabled={!selected.length}>{selected.length === 1 ? `Selected note · MIDI ${clip.notes[selected[0]].pitch}` : `${selected.length} selected notes`}</option><option value="all">All {clip.noteOrder.length} clip notes</option></select></label>
      <button aria-label="Apply MIDI transform" disabled={pending || !count || (action === 'legato' && count < 2)} onClick={() => void apply()}>{pending ? 'Applying…' : `Apply to ${count} ${count === 1 ? 'note' : 'notes'}`}</button></>}
    </div>
    {action === 'groove' ? <MidiGrooveEditor key={grooveOwner} project={project} clip={clip} selectedNoteIds={selectedNoteIds} onApply={onApply} onPendingChange={value => setGroovePendingOwner(old => value ? grooveOwner : old === grooveOwner ? null : old)} /> : <><div className="midi-note-properties midi-transform-parameters" role="group" aria-label="MIDI transformation parameters">
      {action === 'quantize' && <>{number('gridTicks', 'Grid ticks', 1)}{number('strength', 'Strength %', 0, 100, false)}</>}
      {action === 'humanize' && <>{number('seed', 'Seed', -Number.MAX_SAFE_INTEGER)}{number('timingTicks', 'Timing ±ticks', 0)}{number('velocityAmount', 'Velocity ±%', 0, 100, false)}</>}
      {action === 'transpose' && number('semitones', 'Semitones', -127, 127)}
      {action === 'legato' && number('gapTicks', 'Gap ticks', -Number.MAX_SAFE_INTEGER)}
      {action === 'duplicate' && number('offsetTicks', 'Offset ticks', -Number.MAX_SAFE_INTEGER)}
      {action === 'arpeggiate' && number('stepTicks', 'Step ticks', 1)}
    </div>
    <p className="midi-event-description">{descriptions[action]}</p>
    <p className="midi-event-description">960 ticks = one quarter note. Only notes change; CC/bend events and clip length stay unchanged. Notes beyond the clip remain silent until you extend it.</p>
    {action === 'legato' && count < 2 && <p className="midi-note-hint">Legato needs at least two notes. Select a group or choose all clip notes.</p>}
    {action === 'transpose' && drumNoteLabels(project, clip.trackId) && <p className="midi-note-hint">Drum Rack: transposing changes sample assignments and may select silent unmapped pads.</p>}</>}
  </div>;
}
