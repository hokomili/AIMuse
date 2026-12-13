import { useEffect, useRef, useState } from 'react';
import type { AIMuseProject, ProjectTransaction, Track } from '@aimuse/core';
import { audioCompRemoval, captureAudioCompRemoval, type AudioCompRemovalCapture } from '../common/audio-comp-removal';
import { takeLaneLabels } from '../common/take-lane-authoring';
import { transaction } from './editor-helpers';

export function TakeCompRemoval({ project, track, onApply, disabled }: { project: AIMuseProject; track: Track; onApply(edit: ProjectTransaction, failureStatus?: string): Promise<boolean>; disabled: boolean }) {
  const [target, setTarget] = useState(''), [status, setStatus] = useState(''); const captured = useRef<AudioCompRemovalCapture | undefined>(undefined), pending = useRef(false), mounted = useRef(true);
  const latest = useRef({ projectId: project.id, projectCreatedAt: project.createdAt, trackId: track.id, trackCreatedAt: track.createdAt }); latest.current = { projectId: project.id, projectCreatedAt: project.createdAt, trackId: track.id, trackCreatedAt: track.createdAt };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; captured.current = undefined; }; }, []);
  useEffect(() => { if (target && !pending.current && (!Object.hasOwn(project.compSegments, target) || project.compSegments[target].trackId !== track.id)) { captured.current = undefined; setTarget(''); setStatus('The comp segment disappeared. Choose a current one.'); } }, [project, track.id, target]);
  const segments = Object.values(project.compSegments).filter(segment => segment.trackId === track.id).sort((a, b) => a.startTick - b.startTick || a.endTick - b.endTick || a.id.localeCompare(b.id));
  const labels = takeLaneLabels(Object.values(project.takeLanes).filter(lane => lane.trackId === track.id)); const reviewed = captured.current?.subject.segments.find(segment => segment.id === target);
  const choose = (id: string) => {
    if (disabled || pending.current) return;
    captured.current = undefined; setTarget(''); setStatus(''); if (!id) return;
    try { captured.current = captureAudioCompRemoval(project, track.id, id); setTarget(id); }
    catch (cause) { setStatus(cause instanceof Error ? cause.message : 'Choose a current comp segment.'); }
  };
  const clear = (base: AudioCompRemovalCapture, message: string) => {
    if (!mounted.current || latest.current.projectId !== base.subject.projectId || latest.current.projectCreatedAt !== base.subject.projectCreatedAt || latest.current.trackId !== base.subject.track.id || latest.current.trackCreatedAt !== base.subject.track.createdAt) return;
    captured.current = undefined; setTarget(''); setStatus(message);
  };
  const remove = async () => {
    const base = captured.current; if (!base || disabled || pending.current) return;
    let operation;
    try { operation = audioCompRemoval(project, base); }
    catch (cause) { clear(base, cause instanceof Error ? cause.message : 'Comp selection changed. Choose a current segment.'); return; }
    pending.current = true; setStatus(''); let accepted = false;
    try { accepted = await onApply(transaction(project, 'Remove selected audio comp segment', [operation]), 'Comp removal was not acknowledged. Observe current records before choosing again.'); }
    catch { accepted = false; }
    finally { pending.current = false; clear(base, accepted ? '' : 'Comp removal was not acknowledged. Observe current records before choosing again.'); }
  };
  if (track.kind !== 'audio' || (!segments.length && !target && !status)) return null;
  return <details className="take-comp-removal device-hint" aria-label="Remove audio comp segment">
    <summary>Remove a comp segment</summary>
    <label className="track-output"><span>Segment</span><select aria-label="Comp segment to remove" disabled={disabled} value={target} onChange={event => choose(event.target.value)}>
      <option value="">Choose a recorded range</option>
      {target && !segments.some(segment => segment.id === target) && <option value={target} disabled>Missing segment · {target}</option>}
      {segments.map(segment => <option key={segment.id} value={segment.id}>{labels.get(segment.takeLaneId) ?? 'Unavailable take lane'} · [{segment.startTick}, {segment.endTick}) ticks · {segment.id}</option>)}
    </select></label>
    {reviewed && <div aria-label="Comp segment removal review">
      <p>{labels.get(reviewed.takeLaneId) ?? 'Unavailable take lane'} · [{reviewed.startTick}, {reviewed.endTick}) ticks</p>
      <p>Segment ID: {reviewed.id}</p>
    </div>}
    <p>Removes only this range record. Lanes and clips stay. In Comp mode the removed span becomes a gap unless another segment covers it; gaps silence assigned clips. Undo restores the record.</p>
    <div><button type="button" className="certifiable-action" aria-label="Remove selected comp segment" disabled={disabled || !target || !reviewed} onClick={() => void remove()}>Remove selected segment</button> <button type="button" aria-label="Cancel comp segment removal" disabled={disabled || !target} onClick={() => choose('')}>Cancel</button></div>
    {status && <small role="status" aria-label="Comp segment removal">{status}</small>}
  </details>;
}
