import { useEffect, useRef, useState } from 'react';
import { audioCompPlaybackSegments, captureAudioCompPlayback, type AIMuseProject, type AudioCompPlaybackCapture, type ProjectTransaction, type Track } from '@aimuse/core';
import { takeLaneLabels } from '../common/take-lane-authoring';
import { transaction } from './editor-helpers';
import { TakeCompRemoval } from './TakeCompRemoval';
import { TakeCompRangeAuthoring } from './TakeCompRangeAuthoring';

export function TakeCompPlayback({ project, track, onApply, disabled }: { project: AIMuseProject; track: Track; onApply(edit: ProjectTransaction, failureStatus?: string): Promise<boolean>; disabled: boolean }) {
  const captured = useRef<AudioCompPlaybackCapture | undefined>(undefined), pending = useRef(false), mounted = useRef(true);
  const [pageIndex, setPageIndex] = useState(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; captured.current = undefined; }; }, []);
  if (track.kind !== 'audio') return null;
  const segments = Object.values(project.compSegments).filter(segment => segment.trackId === track.id).sort((a, b) => a.startTick - b.startTick || a.endTick - b.endTick || a.id.localeCompare(b.id));
  const pageSize = 16, pageCount = Math.max(1, Math.ceil(segments.length / pageSize)), page = Math.min(pageIndex, pageCount - 1), offset = page * pageSize;
  const labels = takeLaneLabels(Object.values(project.takeLanes).filter(lane => lane.trackId === track.id));
  let validation = segments.length ? 'Comp ranges and take references are valid.' : 'Empty comp: assigned clips add no audio in Comp mode.', attention = '';
  try { audioCompPlaybackSegments(project, track.id); }
  catch (error) {
    validation = error instanceof Error && error.name === 'Error' ? error.message : 'Comp ranges or take references need attention.';
    attention = validation.toLowerCase().includes('overlap') ? ' · overlap' : ' · needs attention';
  }
  const capture = () => { if (!captured.current && !pending.current && !disabled) captured.current = captureAudioCompPlayback(project, track.id); };
  const select = async (choice: string) => {
    if (pending.current || disabled || (choice !== 'comp' && choice !== 'legacy')) return;
    const enabled = choice === 'comp'; if (enabled === (track.compPlaybackEnabled === true)) return;
    const base = captured.current ?? captureAudioCompPlayback(project, track.id);
    if (base.projectId !== project.id || base.track.id !== track.id) { captured.current = undefined; return; }
    pending.current = true;
    try {
      await onApply(transaction(project, `${enabled ? 'Enable' : 'Disable'} comp playback for ${track.name}`, [{ kind: 'track.update', trackId: base.track.id, expectedRevision: base.track.revision, expectedAudioComp: base, changes: { compPlaybackEnabled: enabled } }]), 'Comp playback was not acknowledged. Observe current mode and comp records before choosing again.');
    } finally { pending.current = false; if (mounted.current) captured.current = undefined; }
  };
  return <div className="take-comp-playback" role="group" aria-label="Audio comp playback">
    <label className="track-output"><span>Take playback</span><select aria-label="Take playback mode" disabled={disabled} value={track.compPlaybackEnabled === true ? 'comp' : 'legacy'} onFocus={capture} onPointerDown={capture} onKeyDown={capture} onBlur={() => { if (!pending.current) captured.current = undefined; }} onChange={event => void select(event.target.value)}>
      <option value="legacy">Active lane</option><option value="comp">Comp segments</option>
    </select></label>
    {track.compPlaybackEnabled === true
      ? <p className="device-hint">Unlaned clips play normally. Assigned audio plays only in segments selecting its lane. Gaps and an empty comp silence assigned clips. Active lane flags are ignored. Cuts may click; effects may ring.</p>
      : <p className="device-hint">Active lane playback keeps comp records. Existing contributing comp records prevent rendering. Enabling Comp segments uses their selection; disabling keeps every record and restores this refusal.</p>}
    <details className="take-comp-records device-hint" aria-label="Existing comp selection">
      <summary>{segments.length} comp {segments.length === 1 ? 'segment' : 'segments'}{attention}</summary>
      <p className="device-hint" aria-label="Comp record validation">{validation}</p>
      {segments.length > pageSize && <>
        <nav className="take-comp-pages" aria-label="Comp selection pages">
          <button type="button" aria-label="Previous comp selection page" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>Previous</button>
          <span aria-live="polite">Page {page + 1} of {pageCount}</span>
          <button type="button" aria-label="Next comp selection page" disabled={page + 1 >= pageCount} onClick={() => setPageIndex(page + 1)}>Next</button>
        </nav>
        <p className="device-hint">Entries {offset + 1}–{Math.min(offset + pageSize, segments.length)} of {segments.length}</p>
      </>}
      <ol start={offset + 1} tabIndex={0} aria-label="Comp selection ranges">{segments.slice(offset, offset + pageSize).map(segment => <li key={segment.id}>{labels.get(segment.takeLaneId) ?? 'Unavailable take lane'} · [{segment.startTick}, {segment.endTick}) ticks</li>)}</ol>
      {segments.length > pageSize && <p className="device-hint">Showing {Math.min(pageSize, segments.length - offset)} of {segments.length}. Validation checks every segment.</p>}
    </details>
    <TakeCompRemoval key={JSON.stringify([project.id, project.createdAt, track.id, track.createdAt])} project={project} track={track} onApply={onApply} disabled={disabled} />
    <TakeCompRangeAuthoring key={JSON.stringify([project.id, project.createdAt, track.id, track.createdAt])} project={project} track={track} onApply={onApply} disabled={disabled} />
  </div>;
}
