import { useEffect, useRef, useState } from 'react';
import type { AIMuseProject, ProjectTransaction, Track } from '@aimuse/core';
import { captureTakeLaneSelection, takeLaneSelection, type TakeLaneSelectionCapture } from '../common/take-lane-selection';
import { captureTakeLaneAuthoring, takeLaneCreation, takeLaneLabels, type TakeLaneAuthoringCapture } from '../common/take-lane-authoring';
import { entity, transaction } from './editor-helpers';
import { TakeLaneRename } from './TakeLaneRename';
import { TakeLaneRemoval } from './TakeLaneRemoval';
import { TakeCompPlayback } from './TakeCompPlayback';

export function TakeLanePlayback({ project, track, onApply, disabled }: { project: AIMuseProject; track: Track; onApply(edit: ProjectTransaction, failureStatus?: string): Promise<boolean>; disabled: boolean }) {
  const captured = useRef<TakeLaneSelectionCapture | undefined>(undefined); const creation = useRef<TakeLaneAuthoringCapture | undefined>(undefined); const pending = useRef(false); const mounted = useRef(true); const [name, setName] = useState('');
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; captured.current = undefined; creation.current = undefined; }; }, []);
  const lanes = Object.values(project.takeLanes).filter(lane => lane.trackId === track.id); const labels = takeLaneLabels(lanes);
  if (track.kind !== 'audio' && track.kind !== 'instrument') return null;
  const active = lanes.filter(lane => lane.active); const value = active.length > 1 ? 'ambiguous' : active.length ? 'lane:' + active[0].id : 'none';
  const capture = () => { if (!captured.current && !pending.current && !disabled) captured.current = captureTakeLaneSelection(project, track.id); };
  const captureCreation = () => { if (!creation.current && !pending.current && !disabled) creation.current = captureTakeLaneAuthoring(project, track.id); };
  const select = async (choice: string) => {
    if (pending.current || disabled || choice === 'ambiguous') return;
    const base = captured.current ?? captureTakeLaneSelection(project, track.id);
    if (base.projectId !== project.id || base.trackId !== track.id) { captured.current = undefined; return; }
    const laneId = choice === 'none' ? null : choice.startsWith('lane:') ? choice.slice(5) : undefined;
    if (laneId === undefined || (laneId !== null && !lanes.some(lane => lane.id === laneId))) return;
    pending.current = true;
    try { await onApply(transaction(project, `Select take for ${track.name}`, [takeLaneSelection(base, laneId)]), 'Take selection was not acknowledged. Observe current state before choosing again.'); }
    finally { pending.current = false; if (mounted.current) captured.current = undefined; }
  };
  const create = async () => {
    if (pending.current || disabled || !name.trim()) return;
    const base = creation.current ?? captureTakeLaneAuthoring(project, track.id);
    if (base.projectId !== project.id || base.trackId !== track.id) return;
    pending.current = true;
    const lane = { ...entity('take'), trackId: base.trackId, name: name.trim(), active: false, clipIds: [] };
    try { await onApply(transaction(project, `Create take for ${track.name}`, [takeLaneCreation(base, lane)]), 'Take lane creation was not acknowledged. Observe current lanes before creating again.'); }
    finally { pending.current = false; if (mounted.current) { creation.current = undefined; setName(''); } }
  };
  return <>
    <TakeCompPlayback key={JSON.stringify(['comp-playback', project.id, track.id])} project={project} track={track} onApply={onApply} disabled={disabled} />
    {lanes.length > 0 && <label className="track-output"><span>Active take lane</span><select aria-label="Active take lane" title={active.length === 1 ? labels.get(active[0].id) : undefined} disabled={disabled} value={value} onFocus={capture} onPointerDown={capture} onKeyDown={capture} onBlur={() => { if (!pending.current) captured.current = undefined; }} onChange={event => void select(event.target.value)}>
      {active.length > 1 && <option value="ambiguous" disabled>{track.compPlaybackEnabled === true ? 'Multiple active lanes (ignored)' : 'Multiple active lanes — choose one'}</option>}
      <option value="none">None</option>
      {lanes.map(lane => <option key={lane.id} value={'lane:' + lane.id}>{labels.get(lane.id)}{lane.clipIds.length ? '' : ' (empty)'}</option>)}
    </select></label>}
    {active.length > 1 && track.compPlaybackEnabled !== true && <p className="device-hint" role="status">Multiple active take lanes prevent rendering. Choose one lane or None.</p>}
    <label><span>New take</span><input aria-label="New take lane name" maxLength={200} disabled={disabled} value={name} onFocus={captureCreation} onChange={event => { captureCreation(); setName(event.target.value); }} /></label>
    <div><button className="certifiable-action" aria-label="Create take lane" disabled={disabled || !name.trim()} onClick={() => void create()}>Create empty inactive lane</button></div>
    <p className="device-hint">Creating a lane keeps the active take unchanged. Assign a clip separately.</p>
    <TakeLaneRename key={JSON.stringify([project.id, track.id])} project={project} track={track} onApply={onApply} disabled={disabled} />
    <TakeLaneRemoval key={JSON.stringify(['empty-removal', project.id, track.id])} project={project} track={track} onApply={onApply} disabled={disabled} />
    {track.compPlaybackEnabled !== true && <p className="device-hint">Unlaned clips still play. None silences assigned takes; an empty lane adds no take audio.</p>}
    {track.kind !== 'audio' && Object.values(project.compSegments).some(segment => segment.trackId === track.id) && <p className="device-hint">Comp-segment playback is unavailable for this track kind.</p>}
  </>;
}
