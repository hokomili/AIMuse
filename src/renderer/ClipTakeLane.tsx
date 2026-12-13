import { useEffect, useRef } from 'react';
import type { AIMuseProject, Clip, ProjectTransaction } from '@aimuse/core';
import { captureClipTakeLane, clipTakeLaneAssignment, takeLaneLabels, type ClipTakeLaneCapture } from '../common/take-lane-authoring';
import { transaction, type UiEditOptions } from './editor-helpers';
import type { useProjectEntityCommands } from './use-project-entity-commands';

export function ClipTakeLane({ project, clip, commands, onApply }: { project: AIMuseProject; clip: Clip; commands: ReturnType<typeof useProjectEntityCommands>; onApply(edit: ProjectTransaction, options?: UiEditOptions): Promise<boolean> }) {
  const captured = useRef<ClipTakeLaneCapture | undefined>(undefined); const pending = useRef(false); const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; captured.current = undefined; }; }, []);
  const track = project.tracks[clip.trackId]; const busy = commands.busy(clip.trackId);
  if (!track || (track.kind !== 'audio' && track.kind !== 'instrument')) return null;
  const lanes = Object.values(project.takeLanes).filter(lane => lane.trackId === clip.trackId); const labels = takeLaneLabels(lanes);
  const capture = () => { if (!captured.current && !pending.current && !busy) captured.current = captureClipTakeLane(project, clip.id); };
  const assign = async (choice: string) => {
    if (pending.current || busy) return;
    const base = captured.current ?? captureClipTakeLane(project, clip.id);
    if (base.projectId !== project.id || base.trackId !== clip.trackId || base.clipId !== clip.id) return;
    const laneId = choice === 'unlaned' ? null : choice.startsWith('lane:') ? choice.slice(5) : undefined;
    if (laneId === undefined || (laneId !== null && !lanes.some(lane => lane.id === laneId))) return;
    pending.current = true;
    const edit = transaction(project, `Assign take for ${clip.name}`, [clipTakeLaneAssignment(base, laneId)]);
    try { await commands.submit(clip.trackId, () => onApply(edit, { preserveRevisions: true }), 'Take assignment was not acknowledged. Observe current state before assigning again.'); }
    finally { pending.current = false; if (mounted.current) captured.current = undefined; }
  };
  return <div className="property-group" role="group" aria-label="Clip take assignment" aria-busy={busy}>
    <div className="property-heading">Clip take</div>
    <small className="device-hint">Audio comp uses authored ranges; gaps silence lane clips. Active-lane mode can refuse existing comp records. Unlaned clips play normally.</small>
    <label className="track-output"><span>Lane</span><select aria-label="Clip take lane" title={clip.takeLaneId ? labels.get(clip.takeLaneId) : 'Unlaned'} disabled={busy} value={clip.takeLaneId ? 'lane:' + clip.takeLaneId : 'unlaned'} onFocus={capture} onPointerDown={capture} onKeyDown={capture} onBlur={() => { if (!pending.current) captured.current = undefined; }} onChange={event => void assign(event.target.value)}>
      <option value="unlaned">Unlaned</option>{lanes.map(lane => <option key={lane.id} value={'lane:' + lane.id}>{labels.get(lane.id)}{lane.active ? ' (active)' : ' (inactive)'}</option>)}
    </select></label>
    {!lanes.length && <small className="device-hint">Create an empty lane in Track, then assign this clip.</small>}
  </div>;
}
