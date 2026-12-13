import { useEffect, useRef, useState } from 'react';
import type { AIMuseProject, ProjectTransaction, Track } from '@aimuse/core';
import { takeLaneLabels } from '../common/take-lane-authoring';
import { captureTakeLaneRemoval, takeLaneRemoval, takeLaneRemovalError } from '../common/take-lane-removal';
import type { TakeLaneRenameCapture } from '../common/take-lane-rename';
import { transaction } from './editor-helpers';

export function TakeLaneRemoval({ project, track, onApply, disabled }: { project: AIMuseProject; track: Track; onApply(edit: ProjectTransaction, failureStatus?: string): Promise<boolean>; disabled: boolean }) {
  const [target, setTarget] = useState(''); const [status, setStatus] = useState(''); const captured = useRef<TakeLaneRenameCapture | undefined>(undefined); const pending = useRef(false); const mounted = useRef(true);
  const latest = useRef({ projectId: project.id, trackId: track.id }); latest.current = { projectId: project.id, trackId: track.id };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; captured.current = undefined; }; }, []);
  useEffect(() => { if (target && !pending.current && project.takeLanes[target]?.trackId !== track.id) { captured.current = undefined; setTarget(''); setStatus('The take lane disappeared. Choose a current lane.'); } }, [project, track.id, target]);
  const lanes = Object.values(project.takeLanes).filter(lane => lane.trackId === track.id); const labels = takeLaneLabels(lanes);
  const choose = (id: string) => {
    if (disabled || pending.current) return;
    captured.current = undefined; setTarget(''); setStatus(''); if (!id) return;
    try { captured.current = captureTakeLaneRemoval(project, track.id, id); setTarget(id); }
    catch (cause) { setStatus(cause instanceof Error ? cause.message : 'Choose a current empty inactive lane.'); }
  };
  const clear = (base: TakeLaneRenameCapture, message: string) => {
    if (!mounted.current || latest.current.projectId !== base.projectId || latest.current.trackId !== base.trackId) return;
    captured.current = undefined; setTarget(''); setStatus(message);
  };
  const remove = async () => {
    const base = captured.current; if (!base || disabled || pending.current) return;
    let operation;
    try { operation = takeLaneRemoval(project, base); }
    catch (cause) { clear(base, cause instanceof Error ? cause.message : 'The lane changed. Choose a current lane.'); return; }
    pending.current = true; setStatus(''); let accepted = false;
    try { accepted = await onApply(transaction(project, 'Remove empty inactive take lane', [operation]), 'Empty take removal was not acknowledged. Observe current lanes before choosing again.'); }
    catch { accepted = false; }
    finally { pending.current = false; clear(base, accepted ? '' : 'Empty take removal was not acknowledged. Observe current lanes before choosing again.'); }
  };
  if (!lanes.length && !target) return null;
  return <>
    <label className="track-output"><span>Remove take</span><select aria-label="Empty take lane to remove" title={labels.get(target)} disabled={disabled} value={target} onChange={event => choose(event.target.value)}>
      <option value="">Choose an empty inactive lane</option>
      {target && !labels.has(target) && <option value={target} disabled>Missing lane · {target}</option>}
      {lanes.map(lane => { const reason = takeLaneRemovalError(project, lane.id); return <option key={lane.id} value={lane.id} disabled={Boolean(reason)}>{labels.get(lane.id)}{reason ? ' · unavailable' : ''}</option>; })}
    </select></label>
    <div><button className="certifiable-action" aria-label="Remove empty inactive take lane" disabled={disabled || !target || Boolean(takeLaneRemovalError(project, target))} onClick={() => void remove()}>Remove empty inactive lane</button></div>
    <p className="device-hint">Only empty inactive lanes without clip or comp references can be removed here. Undo restores the lane.</p>
    {status && <small className="device-hint" role="status" aria-label="Empty take lane removal">{status}</small>}
  </>;
}
