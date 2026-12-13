import type { AIMuseProject, ProjectTransaction, Track } from '@aimuse/core';
import { availableTrackParents } from './track-hierarchy';
import { transaction } from './editor-helpers';

export function TrackHierarchy({ project, track, onApply, disabled }: { project: AIMuseProject; track: Track; onApply(edit: ProjectTransaction): Promise<boolean>; disabled: boolean }) {
  const parents = availableTrackParents(project, track);
  const siblings = track.parentId ? project.tracks[track.parentId]?.childTrackIds ?? [] : project.trackOrder;
  const position = siblings.indexOf(track.id);
  const move = (parentId: string | undefined, index: number, destination: readonly string[]) => void onApply(transaction(project, `Move ${track.name}`, [{ kind: 'track.move', trackId: track.id, parentId, index, expectedRevision: track.revision, expectedDestinationOrder: [...destination] }]));
  return <>
    <label className="track-output"><span>Parent folder</span><select aria-label={`Parent folder for ${track.name}`} disabled={disabled || track.kind === 'master'} value={track.parentId ?? ''} onChange={event => {
      const parentId = event.target.value || undefined; if (parentId === track.parentId || (parentId && !parents.some(parent => parent.id === parentId))) return;
      const destination = parentId ? project.tracks[parentId].childTrackIds : project.trackOrder; move(parentId, destination.length, destination);
    }}>
      <option value="">Top level</option>
      {track.parentId && !parents.some(parent => parent.id === track.parentId) && <option value={track.parentId} disabled>{project.tracks[track.parentId]?.name ?? 'Missing folder'} (unavailable)</option>}
      {parents.map(parent => <option key={parent.id} value={parent.id}>{parent.name}</option>)}
    </select></label>
    <div className="track-hierarchy-row" role="group" aria-label={`Sibling order for ${track.name}`}><span>Sibling order</span><span className="track-hierarchy-actions"><button disabled={disabled || position <= 0} aria-label={`Move ${track.name} earlier`} onClick={() => move(track.parentId, position - 1, siblings)}>Earlier</button><button disabled={disabled || position < 0 || position >= siblings.length - 1} aria-label={`Move ${track.name} later`} onClick={() => move(track.parentId, position + 1, siblings)}>Later</button></span></div>
  </>;
}
