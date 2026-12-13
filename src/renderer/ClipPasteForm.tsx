import type { useClipClipboard } from './use-clip-clipboard';

type Clipboard = Pick<ReturnType<typeof useClipClipboard>, 'draft' | 'busy' | 'applyDraft' | 'setDestination' | 'setTargetTrack' | 'readAgain' | 'cancel'>;

/** Shared with Timeline so target review stays inside the clipboard owner's focus boundary. */
export function ClipPasteForm({ clipboard }: { clipboard: Clipboard }) {
  const { draft, busy } = clipboard;
  if (!draft) return null;
  const frozen = busy !== 'draft' || Boolean(draft.retryRequired);
  return <form className="clip-paste-form" aria-label="Paste copied clips" onSubmit={event => { event.preventDefault(); clipboard.applyDraft(); }}>
    <span>{draft.transfer ? 'Paste ' + draft.transfer.phrase.clips.length + ' MIDI clips from another project. Choose an existing destination track and set the earliest start. Instruments, routing and tempo maps are not copied; the destination plays the copied MIDI.' : 'Paste ' + draft.template!.clipIds.length + ' copied clips into their original tracks. Set the earliest start.'}</span>
    {draft.transfer && <label style={{ maxWidth: '100%', flexWrap: 'wrap' }}>Destination track<select style={{ maxWidth: '100%', minWidth: 0 }} aria-label="Paste MIDI destination track" autoFocus value={draft.transfer.targetTrackId} disabled={frozen} onChange={event => clipboard.setTargetTrack(event.target.value)}>
      <option value="">Choose a MIDI or instrument track</option>
      {draft.transfer.targets.map(track => <option key={track.id} value={track.id}>{track.name} ({track.kind}) · {track.id}</option>)}
    </select></label>}
    {draft.transfer && !draft.transfer.targets.length && <span role="status">This project has no available MIDI or instrument destination track. Cancel Paste and create a track first.</span>}
    <label>Start tick<input type="number" aria-label="Paste clip start tick" min="0" step="1" autoFocus={!draft.transfer} value={draft.destination} readOnly={busy !== 'draft'} onChange={event => clipboard.setDestination(event.target.value)} /></label>
    <button type="submit" className="clip-group-edit" aria-label="Apply clip Paste" aria-disabled={frozen || !draft.template}>Paste copies</button>
    {draft.retryRequired && <button type="button" onClick={event => clipboard.readAgain(event.currentTarget)}>Read clipboard again</button>}
    <button type="button" onClick={clipboard.cancel}>Cancel Paste</button>
    {draft.error && <span className="clip-paste-error" role="alert">{draft.error}</span>}
  </form>;
}
