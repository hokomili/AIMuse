import type { AIMuseProject, ProjectTransaction, Track } from '@aimuse/core';
import { transaction } from './editor-helpers';
import { availableRoutingDestinations } from './routing';

export function TrackOutput({ project, track, onApply, disabled = false }: { project: AIMuseProject; track: Track; onApply(edit: ProjectTransaction): Promise<boolean>; disabled?: boolean }) {
  if (track.kind === 'master' || track.kind === 'folder') return null;
  const destinations = availableRoutingDestinations(project, track.id);
  const current = track.routing.outputTrackId ?? project.trackOrder.find(id => project.tracks[id]?.kind === 'master') ?? '';
  const available = destinations.some(destination => destination.id === current);
  return <label className="track-output"><span>Output</span><select aria-label={`Output for ${track.name}`} disabled={disabled} value={current} onChange={event => {
    const outputTrackId = event.target.value;
    if (destinations.some(destination => destination.id === outputTrackId)) void onApply(transaction(project, `Route ${track.name}`, [{ kind: 'track.update', trackId: track.id, changes: { routing: { ...track.routing, outputTrackId } }, expectedRevision: track.revision }]));
  }}>
    {!available && <option disabled value={current}>{project.tracks[current]?.name ?? 'Missing output'} (unavailable)</option>}
    {destinations.map(destination => <option key={destination.id} value={destination.id}>{destination.name}</option>)}
  </select></label>;
}
