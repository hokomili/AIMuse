import { hasExportSelection, type ExportSelection } from './audio-export-options';
import type { useProjectMediaRender } from './use-project-media-render';

export function MediaRenderControls({ rendering, selection, trackIds, trackNames, onRender, onShowJobs, onRefresh }: { rendering: ReturnType<typeof useProjectMediaRender>; selection?: ExportSelection; trackIds?: readonly string[]; trackNames?: string[]; onRender(selection?: ExportSelection, trackIds?: readonly string[]): void; onShowJobs(): void; onRefresh(): void }) {
  const hasTracks = Boolean(trackIds?.length);
  return <section className="media-render-controls" aria-label="Render project media" aria-busy={rendering.busy}>
    <div className="browser-subhead">Render to media</div>
    <p className="muted-copy">Create a WAV to preview or place in the arrangement.</p>
    <div className="media-render-actions"><button disabled={rendering.busy} onClick={() => onRender()}>Render project</button><button disabled={rendering.busy || !hasExportSelection(selection)} onClick={() => onRender(selection)}>Render selected range</button><button disabled={rendering.busy || !hasTracks} onClick={() => onRender(undefined, trackIds)}>Render selected tracks</button><button disabled={rendering.busy || !hasTracks || !hasExportSelection(selection)} onClick={() => onRender(selection, trackIds)}>Render tracks in range</button></div>
    {hasTracks ? <p className="muted-copy">Selected tracks: {trackNames?.slice(0, 3).join(', ') ?? `${trackIds!.length} tracks`}{trackIds!.length > 3 ? ` (+${trackIds!.length - 3} more)` : ''}</p> : <p className="muted-copy">Select a track to render its mix; folders do not produce audio.</p>}
    <p className="muted-copy">Selected-track mixes include downstream buses and master processing.</p>
    {hasExportSelection(selection) && <p className="muted-copy">Selected ticks {selection.startTick}–{selection.endTick}</p>}
    {rendering.status && <p className="browser-creation-status" role="status" aria-label="Media render" aria-live="polite">{rendering.status}</p>}
    {rendering.status && <button onClick={onShowJobs}>Show render jobs</button>}
    {rendering.awaitingObservation && <button onClick={onRefresh}>Refresh render status</button>}
  </section>;
}
