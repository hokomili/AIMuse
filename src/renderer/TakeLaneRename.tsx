import { useEffect, useRef, useState } from 'react';
import type { AIMuseProject, ProjectTransaction, Track } from '@aimuse/core';
import { takeLaneLabels } from '../common/take-lane-authoring';
import { captureTakeLaneRename, takeLaneRename, type TakeLaneRenameCapture } from '../common/take-lane-rename';
import { transaction } from './editor-helpers';

export function TakeLaneRename({ project, track, onApply, disabled }: { project: AIMuseProject; track: Track; onApply(edit: ProjectTransaction, failureStatus?: string): Promise<boolean>; disabled: boolean }) {
  const [target, setTarget] = useState(''); const [name, setName] = useState(''); const [status, setStatus] = useState('');
  const captured = useRef<TakeLaneRenameCapture | undefined>(undefined); const pending = useRef(false); const mounted = useRef(true);
  const latest = useRef({ project, track }); latest.current = { project, track };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; captured.current = undefined; }; }, []);
  const lanes = Object.values(project.takeLanes).filter(lane => lane.trackId === track.id); const labels = takeLaneLabels(lanes);
  const refresh = (base: TakeLaneRenameCapture) => {
    const current = latest.current;
    if (!mounted.current || current.project.id !== base.projectId || current.track.id !== base.trackId) return;
    const lane = current.project.takeLanes[base.laneId]; captured.current = undefined;
    if (lane?.trackId === base.trackId) setName(lane.name);
    else { setTarget(''); setName(''); }
  };
  useEffect(() => {
    if (captured.current || pending.current) return;
    const lane = project.takeLanes[target];
    if (lane?.trackId === track.id) setName(lane.name);
    else { setTarget(''); setName(''); }
  }, [project, track.id, target]);
  const capture = () => {
    if (!target || disabled || pending.current || captured.current) return;
    try { captured.current = captureTakeLaneRename(project, track.id, target); }
    catch { setTarget(''); setName(''); setStatus('The take lane changed. Choose a current lane.'); }
  };
  const choose = (id: string) => {
    if (disabled || pending.current) return;
    captured.current = undefined; setTarget(id); setStatus('');
    if (!id) { setName(''); return; }
    try { const base = captureTakeLaneRename(project, track.id, id); captured.current = base; setName(base.name); }
    catch { setTarget(''); setName(''); setStatus('The take lane changed. Choose a current lane.'); }
  };
  const rename = async () => {
    if (disabled || pending.current || !target) return;
    capture(); const base = captured.current; if (!base) return;
    let operation;
    try { operation = takeLaneRename(project, base, name); }
    catch (cause) { setStatus(cause instanceof Error ? cause.message : 'Observe the current lane and retry.'); refresh(base); return; }
    if (!operation) { refresh(base); return; }
    pending.current = true; setStatus(''); let accepted = false;
    try { accepted = await onApply(transaction(project, 'Rename take lane', [operation]), 'Take lane rename was not acknowledged. Observe its current name before renaming again.'); }
    catch { accepted = false; }
    finally {
      pending.current = false; refresh(base);
      if (mounted.current && latest.current.project.id === base.projectId && latest.current.track.id === base.trackId) setStatus(accepted ? '' : 'Take lane rename was not acknowledged. Observe its current name before renaming again.');
    }
  };
  if (!lanes.length && !target) return null;
  const original = captured.current?.name ?? project.takeLanes[target]?.name;
  return <>
    <label className="track-output"><span>Rename take</span><select aria-label="Take lane to rename" title={labels.get(target)} disabled={disabled} value={target} onChange={event => choose(event.target.value)}>
      <option value="">Choose a lane</option>
      {target && !labels.has(target) && <option value={target} disabled>Missing lane · {target}</option>}
      {lanes.map(lane => <option key={lane.id} value={lane.id}>{labels.get(lane.id)}</option>)}
    </select></label>
    <label><span>Lane name</span><input aria-label="Take lane name" maxLength={200} disabled={disabled || !target} value={name} onFocus={capture} onChange={event => { capture(); setName(event.target.value); setStatus(''); }} /></label>
    <div><button className="certifiable-action" aria-label="Rename take lane" disabled={disabled || !target || !name.trim() || name === original} onClick={() => void rename()}>Rename lane</button></div>
    {status && <small className="device-hint" role="status" aria-label="Take lane rename">{status}</small>}
  </>;
}
