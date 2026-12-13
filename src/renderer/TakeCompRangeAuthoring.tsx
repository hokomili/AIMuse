import { useEffect, useRef, useState } from 'react';
import type { AIMuseProject, ProjectTransaction, Track } from '@aimuse/core';
import { audioCompRange, AudioCompRangeStaleError, captureAudioCompRange, type AudioCompRangeCapture } from '../common/audio-comp-range-authoring';
import { takeLaneLabels } from '../common/take-lane-authoring';
import { transaction } from './editor-helpers';

export function TakeCompRangeAuthoring({ project, track, onApply, disabled }: { project: AIMuseProject; track: Track; onApply(edit: ProjectTransaction, failureStatus?: string): Promise<boolean>; disabled: boolean }) {
  const [target, setTarget] = useState(''), [laneId, setLaneId] = useState(''), [start, setStart] = useState(''), [end, setEnd] = useState(''), [status, setStatus] = useState('');
  const captured = useRef<AudioCompRangeCapture | undefined>(undefined), pending = useRef(false), mounted = useRef(true);
  const latest = useRef({ projectId: project.id, projectCreatedAt: project.createdAt, trackId: track.id, trackCreatedAt: track.createdAt }); latest.current = { projectId: project.id, projectCreatedAt: project.createdAt, trackId: track.id, trackCreatedAt: track.createdAt };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; captured.current = undefined; }; }, []);
  useEffect(() => { const base = captured.current; if (base?.existing && !pending.current && (!Object.hasOwn(project.compSegments, base.segment.id) || project.compSegments[base.segment.id].trackId !== track.id)) { captured.current = undefined; setTarget(''); setLaneId(''); setStart(''); setEnd(''); setStatus('The comp range disappeared. Choose a current one.'); } }, [project, track.id]);
  const lanes = Object.values(project.takeLanes).filter(lane => lane.trackId === track.id), labels = takeLaneLabels(lanes);
  const segments = Object.values(project.compSegments).filter(segment => segment.trackId === track.id).sort((a, b) => a.startTick - b.startTick || a.endTick - b.endTick || a.id.localeCompare(b.id));
  const choose = (value: string) => {
    if (disabled || pending.current) return;
    captured.current = undefined; setTarget(''); setLaneId(''); setStart(''); setEnd(''); setStatus(''); if (!value) return;
    try { const base = captureAudioCompRange(project, track.id, value === 'new' ? undefined : value.slice('segment:'.length)); captured.current = base; setTarget(value); if (base.existing) { setLaneId(base.segment.takeLaneId); setStart(String(base.segment.startTick)); setEnd(String(base.segment.endTick)); } }
    catch (cause) { setStatus(cause instanceof Error ? cause.message : 'Choose a current audio comp range.'); }
  };
  const clear = (base: AudioCompRangeCapture, message: string) => {
    if (!mounted.current || latest.current.projectId !== base.subject.projectId || latest.current.projectCreatedAt !== base.subject.projectCreatedAt || latest.current.trackId !== base.subject.track.id || latest.current.trackCreatedAt !== base.subject.track.createdAt) return;
    captured.current = undefined; setTarget(''); setLaneId(''); setStart(''); setEnd(''); setStatus(message);
  };
  const apply = async () => {
    const base = captured.current; if (!base || !laneId || !start.trim() || !end.trim() || disabled || pending.current) return;
    let operation;
    try { operation = audioCompRange(project, base, laneId, Number(start), Number(end)); }
    catch (cause) { const message = cause instanceof Error ? cause.message : 'Choose a valid audio comp range.'; if (cause instanceof AudioCompRangeStaleError) clear(base, message); else setStatus(message); return; }
    pending.current = true; setStatus(''); let accepted = false;
    try { accepted = await onApply(transaction(project, base.existing ? 'Change audio comp range' : 'Create audio comp range', [operation]), 'Comp range edit was not acknowledged. Observe current records before choosing again.'); }
    catch { accepted = false; }
    finally { pending.current = false; clear(base, accepted ? '' : 'Comp range edit was not acknowledged. Observe current records before choosing again.'); }
  };
  if (track.kind !== 'audio') return null;
  const base = captured.current;
  return <details className="take-comp-range-authoring device-hint" aria-label="Author audio comp range">
    <summary>Author comp ranges</summary>
    <label className="track-output"><span>Draft</span><select aria-label="Audio comp range draft" disabled={disabled} value={target} onChange={event => choose(event.target.value)}>
      <option value="">Choose a new or recorded range</option><option value="new">New range</option>
      {segments.map(segment => <option key={segment.id} value={'segment:' + segment.id}>{labels.get(segment.takeLaneId) ?? 'Unavailable take lane'} · [{segment.startTick}, {segment.endTick}) ticks · {segment.id}</option>)}
    </select></label>
    {base && <>
      <label className="track-output"><span>Take lane</span><select aria-label="Audio comp range lane" disabled={disabled} value={laneId} onChange={event => { setLaneId(event.target.value); setStatus(''); }}><option value="">Choose an audio take lane</option>{lanes.map(lane => <option key={lane.id} value={lane.id}>{labels.get(lane.id)}</option>)}</select></label>
      <div className="take-comp-range-bounds"><label>Start tick<input type="number" aria-label="Audio comp range start tick" min="0" max={Number.MAX_SAFE_INTEGER} step="1" disabled={disabled} value={start} onChange={event => { setStart(event.target.value); setStatus(''); }} /></label><label>End tick<input type="number" aria-label="Audio comp range end tick" min="0" max={Number.MAX_SAFE_INTEGER} step="1" disabled={disabled} value={end} onChange={event => { setEnd(event.target.value); setStatus(''); }} /></label></div>
      <div aria-label="Audio comp range review">
        {base.existing && <p>Original: [{base.segment.startTick}, {base.segment.endTick}) ticks · Lane ID: {base.segment.takeLaneId}</p>}
        <p>Segment ID: {base.segment.id}</p>
        <p>{labels.get(laneId) ?? 'Choose a lane'} · Lane ID: {laneId || 'Unset'}</p>
        <p>Draft: [{start.trim() ? Number(start) : 'Unset'}, {end.trim() ? Number(end) : 'Unset'}) ticks</p>
      </div>
    </>}
    <p>Clips, lanes and playback mode stay. In Comp mode these bounds select this lane; gaps silence assigned clips. Ranges must be forward and disjoint. Empty lanes add no audio. Cuts may click; effects may ring. Undo restores the prior records.</p>
    {!lanes.length && <p>Create a take lane before authoring a range.</p>}
    <div><button type="button" className="certifiable-action" aria-label="Apply audio comp range" disabled={disabled || !base || !laneId || !start.trim() || !end.trim()} onClick={() => void apply()}>Apply range</button> <button type="button" aria-label="Cancel audio comp range draft" disabled={disabled || !target} onClick={() => choose('')}>Cancel</button></div>
    {status && <small role="status" aria-label="Audio comp range authoring">{status}</small>}
  </details>;
}
