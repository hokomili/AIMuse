import type { AIMuseProject, Marker, ProjectTransaction, SongSection } from '@aimuse/core';
import { CommitNumberInput, CommitRange, CommitTextInput } from './CommitControls';
import { transaction, type UiEditOptions } from './editor-helpers';
import { useCapturedEntityEdits } from './use-captured-entity-edits';

type Apply = (edit: ProjectTransaction, options?: UiEditOptions) => Promise<boolean>;

export function MarkerRow({ project, marker, onApply }: { project: AIMuseProject; marker: Marker; onApply: Apply }) {
  const edit = useCapturedEntityEdits(project, marker, 'Marker', onApply);
  const update = (field: 'name' | 'tick' | 'endTick' | 'kind', value: string | number, captured = true) => {
    if (field === 'name') { value = String(value).trim(); if (!value || value === marker.name) { edit.reset(value ? '' : 'Marker name cannot be empty.'); return; } }
    void edit.submit(captured ? field : undefined, base => transaction(project, `Edit ${base.name}`, [{ kind: 'marker.update', markerId: base.id, changes: { [field]: value }, expectedRevision: base.revision }]));
  };
  return <div className="structure-row" role="group" aria-label={`Marker properties ${marker.name}`} aria-busy={edit.busy}>
    <CommitTextInput aria-label={`Marker name ${marker.name}`} value={marker.name} resetKey={edit.resetKey} maxLength={200} disabled={edit.busy} onFocus={() => edit.capture('name')} onCommit={value => update('name', value)} />
    <CommitNumberInput aria-label={`Marker tick ${marker.name}`} integer min={0} max={marker.endTick === undefined ? Number.MAX_SAFE_INTEGER : marker.endTick - 1} step={120} value={marker.tick} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('tick')} onCommit={value => update('tick', value)} />
    <select aria-label={`Marker kind ${marker.name}`} value={marker.kind} disabled={edit.busy} onChange={event => update('kind', event.target.value, false)}><option value="marker">Marker</option><option value="region">Region</option><option value="cue">Cue</option></select>
    <button aria-label={`Delete marker ${marker.name}`} disabled={edit.busy} onClick={() => void edit.submit(undefined, base => transaction(project, `Delete ${base.name}`, [{ kind: 'marker.delete', markerId: base.id, expectedRevision: base.revision }]))}>×</button>
    {marker.endTick !== undefined && <label className="marker-end">End tick<CommitNumberInput aria-label={`Marker end tick ${marker.name}`} integer min={marker.tick + 1} max={Number.MAX_SAFE_INTEGER} step={120} value={marker.endTick} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('endTick')} onCommit={value => update('endTick', value)} /></label>}
    <p className={edit.status ? 'structure-edit-status' : 'visually-hidden'} role="status" aria-label={`Marker edit status ${marker.name}`} aria-live="polite" aria-atomic="true">{edit.status}</p>
  </div>;
}

export function SectionRow({ project, section, onApply }: { project: AIMuseProject; section: SongSection; onApply: Apply }) {
  const edit = useCapturedEntityEdits(project, section, 'Section', onApply);
  const update = (field: 'name' | 'startTick' | 'endTick' | 'energy', value: string | number) => {
    if (field === 'name') { value = String(value).trim(); if (!value || value === section.name) { edit.reset(value ? '' : 'Section name cannot be empty.'); return; } }
    void edit.submit(field, base => transaction(project, `Edit ${base.name}`, [{ kind: 'section.update', sectionId: base.id, changes: { [field]: value }, expectedRevision: base.revision }]));
  };
  return <div className="structure-section" role="group" aria-label={`Section properties ${section.name}`} aria-busy={edit.busy}>
    <div><CommitTextInput aria-label={`Section name ${section.name}`} value={section.name} resetKey={edit.resetKey} maxLength={200} disabled={edit.busy} onFocus={() => edit.capture('name')} onCommit={value => update('name', value)} /><button aria-label={`Delete section ${section.name}`} disabled={edit.busy} onClick={() => void edit.submit(undefined, base => transaction(project, `Delete ${base.name}`, [{ kind: 'section.delete', sectionId: base.id, expectedRevision: base.revision }]))}>×</button></div>
    <label>Start<CommitNumberInput aria-label={`Section start ${section.name}`} integer min={0} max={section.endTick - 1} step={120} value={section.startTick} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('startTick')} onCommit={value => update('startTick', value)} /></label>
    <label>End<CommitNumberInput aria-label={`Section end ${section.name}`} integer min={section.startTick + 1} max={Number.MAX_SAFE_INTEGER} step={120} value={section.endTick} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('endTick')} onCommit={value => update('endTick', value)} /></label>
    <label>Energy<CommitRange aria-label={`Section energy ${section.name}`} min={0} max={1} step="any" value={section.energy ?? 0.5} formatValue={value => `${Math.round(value * 100)}%`} resetKey={edit.resetKey} disabled={edit.busy} onFocus={() => edit.capture('energy')} onPointerDown={() => edit.capture('energy')} onKeyDown={edit.captureKey('energy')} onCommit={value => update('energy', value)} /></label>
    <p className={edit.status ? 'structure-edit-status' : 'visually-hidden'} role="status" aria-label={`Section edit status ${section.name}`} aria-live="polite" aria-atomic="true">{edit.status}</p>
  </div>;
}
