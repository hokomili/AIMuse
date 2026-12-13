import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { useProjectEntityCommands } from './use-project-entity-commands';
import type { AIMuseProject, ProjectTransaction, Track } from '@aimuse/core';
import { CommitRange, CommitTextInput } from './CommitControls';
import { TrackOutput } from './TrackOutput';
import { TrackHierarchy } from './TrackHierarchy';
import { TakeLanePlayback } from './TakeLanePlayback';
import { db, transaction, type UiEditOptions } from './editor-helpers';

type Field = 'name' | 'gainDb' | 'pan';
type Snapshot = { projectId: string; trackId: string; revision: number };

export function TrackProperties({ project, track, onApply, notify, commands }: {
  commands: ReturnType<typeof useProjectEntityCommands>; project: AIMuseProject; track: Track; onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean>; notify(message: string): void;
}) {
  const bases = useRef<Partial<Record<Field, Snapshot>>>({}); const pending = useRef(false); const mounted = useRef(true);
  const [localBusy, setLocalBusy] = useState(false); const [resetKey, setResetKey] = useState(0);
  const busy = localBusy || commands.busy(track.id); const status = commands.status(track.id);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const snapshot = (): Snapshot => ({ projectId: project.id, trackId: track.id, revision: track.revision });
  const capture = (field: Field) => { bases.current[field] = snapshot(); };
  const apply = async (edit: ProjectTransaction, failureStatus?: string) => {
    if (pending.current) return false;
    pending.current = true; setLocalBusy(true);
    try { return await commands.submit(track.id, () => onApply(edit, { preserveRevisions: true }), failureStatus); }
    catch (cause) { if (mounted.current) notify(cause instanceof Error ? cause.message : 'Track edit failed. Retry from the current values.'); return false; }
    finally {
      pending.current = false; bases.current = {};
      if (mounted.current) { setLocalBusy(false); setResetKey(value => value + 1); }
    }
  };
  const update = (field: Field, value: string | number) => {
    if (pending.current) return;
    const base = bases.current[field] ?? snapshot();
    if (base.projectId !== project.id || base.trackId !== track.id) { setResetKey(key => key + 1); notify('The selected track changed. Retry from the current values.'); return; }
    const changes = field === 'name' ? { name: String(value).trim() } : { [field]: Number(value) };
    if ('name' in changes && (!changes.name || changes.name === track.name)) {
      setResetKey(key => key + 1); if (!changes.name) notify('Track name cannot be empty.'); return;
    }
    void apply(transaction(project, 'Edit ' + track.name, [{ kind: 'track.update', trackId: base.trackId, changes, expectedRevision: base.revision }]));
  };
  const captureKey = (field: 'gainDb' | 'pan') => (event: KeyboardEvent<HTMLInputElement>) => {
    if (!event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey && !event.nativeEvent.isComposing && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) capture(field);
  };
  return <div className="property-group" role="group" aria-label="Track properties" aria-busy={busy}>
    <div className="property-heading">Track</div>
    <label><span>Name</span><CommitTextInput aria-label="Track name" value={track.name} resetKey={resetKey} maxLength={200} disabled={busy} onFocus={() => capture('name')} onCommit={value => update('name', value)} /></label>
    <label><span>Volume</span><CommitRange aria-label="Track volume" min="-60" max="12" step="0.1" value={track.gainDb} formatValue={db} resetKey={resetKey} disabled={busy} onFocus={() => capture('gainDb')} onPointerDown={() => capture('gainDb')} onKeyDown={captureKey('gainDb')} onCommit={value => update('gainDb', value)} /><output>{db(track.gainDb)}</output></label>
    <label><span>Pan</span><CommitRange aria-label="Track pan" min="-1" max="1" step="0.01" value={track.pan} formatValue={value => value === 0 ? 'Center' : Math.round(Math.abs(value) * 100) + '% ' + (value < 0 ? 'left' : 'right')} resetKey={resetKey} disabled={busy} onFocus={() => capture('pan')} onPointerDown={() => capture('pan')} onKeyDown={captureKey('pan')} onCommit={value => update('pan', value)} /><output>{track.pan === 0 ? 'C' : Math.round(Math.abs(track.pan) * 100) + (track.pan < 0 ? 'L' : 'R')}</output></label>
    <TrackOutput project={project} track={track} onApply={apply} disabled={busy} />
    <TrackHierarchy project={project} track={track} onApply={apply} disabled={busy} />
    <TakeLanePlayback project={project} track={track} onApply={apply} disabled={busy} />
    {(status || localBusy) && <small className="device-hint" role="status" aria-label="Track property edit">{status || "Applying track edit…"}</small>}
  </div>;
}
