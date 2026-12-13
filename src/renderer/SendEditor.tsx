import { useState } from 'react';
import type { AIMuseProject, ProjectTransaction, Send, Track } from '@aimuse/core';
import { CommitNumberInput } from './CommitControls';
import { entity, makeTrack, transaction, type UiEditOptions } from './editor-helpers';
import { availableRoutingDestinations, routingTracks } from './routing';
import { useCapturedEntityEdits } from './use-captured-entity-edits';
import type { useProjectInsertion } from './use-project-insertion';
import type { useProjectEntityCommands } from './use-project-entity-commands';

type SendCommands = ReturnType<typeof useProjectEntityCommands>;

type ApplySend = (edit: ProjectTransaction, options?: UiEditOptions) => Promise<boolean>;

function SendRow({ project, send, index, returns, onApply, commands }: { commands: SendCommands; project: AIMuseProject; send: Send; index: number; returns: Track[]; onApply: ApplySend }) {
  const edits = useCapturedEntityEdits(project, send, 'Send', (edit, options) => commands.submit(send.id, () => onApply(edit, options)));
  const busy = edits.busy || commands.busy(send.id); const status = commands.status(send.id);
  const validDestination = returns.some(track => track.id === send.destinationTrackId);
  const update = (field: string | undefined, changes: Partial<Pick<Send, 'destinationTrackId' | 'gainDb' | 'preFader' | 'enabled'>>) => void edits.submit(field, base => transaction(project, 'Edit send', [{ kind: 'send.upsert', send: { ...base, ...changes }, expectedRevision: base.revision }]));
  return <div className="send-row" role="group" aria-label={`Send ${index + 1}`} aria-busy={busy}>
    <div className="send-row-heading"><label><input type="checkbox" aria-label="Send enabled" checked={send.enabled} disabled={busy || !send.enabled && !validDestination} onChange={event => update(undefined, { enabled: event.target.checked })} />Enabled</label><button aria-label="Delete send" disabled={busy} onClick={() => void edits.submit(undefined, base => transaction(project, 'Delete send', [{ kind: 'send.delete', sendId: base.id, expectedRevision: base.revision }]))}>×</button></div>
    <select aria-label="Send destination" value={send.destinationTrackId} disabled={busy} onChange={event => update(undefined, { destinationTrackId: event.target.value })}>{!validDestination && <option disabled value={send.destinationTrackId}>{project.tracks[send.destinationTrackId]?.name ?? 'Missing return'} (unavailable)</option>}{returns.map(track => <option key={track.id} value={track.id}>{track.name}</option>)}</select>
    <div className="send-values"><label>Level (dB)<CommitNumberInput aria-label="Send level" min={-120} max={24} step={0.1} value={send.gainDb} disabled={busy} resetKey={edits.resetKey} onFocus={() => edits.capture('gain')} onCommit={gainDb => update('gain', { gainDb })} /></label><label>Tap<select aria-label="Send tap" value={send.preFader ? 'pre' : 'post'} disabled={busy} onChange={event => update(undefined, { preFader: event.target.value === 'pre' })}><option value="post">Post-fader</option><option value="pre">Pre-fader</option></select></label></div>
    {status && <p className="muted-copy" role="status" aria-label={`Send ${index + 1} edit`}>{status}</p>}
  </div>;
}

export function SendEditor({ project, onApply, insertion, commands }: { commands: SendCommands; project: AIMuseProject; onApply: ApplySend; insertion: ReturnType<typeof useProjectInsertion> }) {
  const sources = routingTracks(project).filter(track => !['folder', 'master'].includes(track.kind));
  const [sourceId, setSourceId] = useState(sources[0]?.id ?? '');
  const source = sources.find(track => track.id === sourceId) ?? sources[0];
  const [destinationId, setDestinationId] = useState('');
  if (!source) return <aside className="send-editor" aria-label="Send routing"><strong>Sends</strong><p className="muted-copy">Add an audio or instrument track to send it to a return.</p></aside>;
  const sends = Object.values(project.sends).filter(send => send.sourceTrackId === source.id);
  const returns = availableRoutingDestinations(project, source.id).filter(track => track.kind === 'aux');
  const unused = returns.filter(track => !sends.some(send => send.destinationTrackId === track.id));
  const destination = unused.find(track => track.id === destinationId) ?? unused[0];
  const newSend = (destinationTrackId: string): Send => ({ ...entity('send'), sourceTrackId: source.id, destinationTrackId, gainDb: -12, preFader: false, enabled: true });
  const add = () => { if (destination) void insertion.submit(() => onApply(transaction(project, 'Add send', [{ kind: 'send.upsert', send: newSend(destination.id) }]), { preserveRevisions: true })); };
  const createReturn = () => {
    void insertion.submit(() => {
      const track = makeTrack(project, 'aux', `Return ${Object.values(project.tracks).filter(track => track.kind === 'aux').length + 1}`);
      return onApply(transaction(project, 'Create return and send', [{ kind: 'track.add', track }, { kind: 'send.upsert', send: newSend(track.id) }]), { preserveRevisions: true });
    });
  };
  return <aside className="send-editor" aria-label="Send routing">
    <div className="section-heading"><span>Sends</span><button disabled={insertion.busy} onClick={createReturn}>＋ New return</button></div>
    <label>Source<select aria-label="Send source" value={source.id} disabled={insertion.busy} onChange={event => setSourceId(event.target.value)}>{sources.map(track => <option key={track.id} value={track.id}>{track.name}</option>)}</select></label>
    <div className="send-insert"><select aria-label="New send return" value={destination?.id ?? ''} disabled={insertion.busy || !destination} onChange={event => setDestinationId(event.target.value)}>{!destination && <option value="">No unused return</option>}{unused.map(track => <option key={track.id} value={track.id}>{track.name}</option>)}</select><button disabled={insertion.busy || !destination} onClick={add}>Add send</button></div>
    {insertion.status && <p className="muted-copy" role="status" aria-label="Send creation">{insertion.status}</p>}
    {sends.map((send, index) => <SendRow key={project.id + ':' + send.id} project={project} send={send} index={index} returns={returns} onApply={onApply} commands={commands} />)}
    {!sends.length && <p className="muted-copy">Send a copy to a return for shared effects. The track keeps its main output.</p>}
  </aside>;
}
