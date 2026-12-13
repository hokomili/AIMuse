import { useState, type ReactNode } from 'react';
import { TrackBounceOriginSchema, validTrackBounceOrigin, type TrackBounceSubject, type AsyncJob, type MediaAsset } from '@aimuse/core';
import { TrackBounceEffectsSchema } from '../common/track-bounce';

function Facts({ values }: { values: [string, ReactNode][] }) {
  return <dl className="track-bounce-facts">{values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
function JsonData({ label, value }: { label: string; value: unknown }) {
  const [open, setOpen] = useState(false);
  return <details className="track-bounce-json" onToggle={event => setOpen(event.currentTarget.open)}><summary>{label}</summary>
    {open && <pre tabIndex={0} aria-label={label}>{JSON.stringify(value, null, 2)}</pre>}</details>;
}
export function TrackBounceSubjectDetails({ subject }: { subject: TrackBounceSubject }) {
  return <div className="track-bounce-subject" aria-label="Captured track bounce subject">
    <Facts values={[
      ['Source at capture', subject.source.name + ' · r' + subject.source.revision],
      ['Owning Main at capture', subject.owner.name + ' · r' + subject.owner.revision],
      ['Captured at', subject.capturedAt],
      ['Start tick', String(subject.scope.startTick)], ['Content end tick', String(subject.scope.contentEndTick)],
      ['Explicit tail ticks', String(subject.scope.tailTicks)], ['Final cutoff tick', String(subject.scope.endTick)],
      ['Captured render frames', String(subject.scope.frames)], ['Sample rate', subject.settings.sampleRate + ' Hz'],
    ]} />
    <p>{subject.scope.tailTicks === 0 ? 'Zero extra tail was selected. ' : ''}Any effect decay beyond the final cutoff is cut. The tail is explicit; complete decay is not detected automatically.</p>
    <p>The source stem includes clip shaping, instrument, inserts, source volume/pan and supported automation before the master. Returns, metronome and downstream master/bus processing are excluded; no normalization is added.</p>
    <details className="track-bounce-identity"><summary>Captured bounce identities and settings</summary>
      <Facts values={[
        ['Owner project ID', subject.owner.projectId], ['Owner creation', subject.owner.createdAt], ['Owner revision', String(subject.owner.revision)],
        ['Source track ID', subject.source.id], ['Source kind', subject.source.kind], ['Source creation', subject.source.createdAt],
        ['Source creator ID', subject.source.createdBy], ['Source revision', String(subject.source.revision)], ['Direct master ID', subject.masterTrackId],
        ['Captured actor', subject.actor.name], ['Actor ID', subject.actor.id], ['Actor kind', subject.actor.kind],
        ['Tap', subject.tap], ['Main SHA-256', subject.mainSha256], ['Tempo SHA-256', subject.tempoSha256], ['Complete clip-set SHA-256', subject.clipsSha256],
        ['Channel layout', subject.settings.channelLayout], ['Timing resolution', subject.settings.ppq + ' ticks/quarter'],
        ['Recording bit depth', String(subject.settings.recordBitDepth)], ['Count-in bars', String(subject.settings.countInBars)],
        ['Metronome setting', String(subject.settings.metronomeEnabled)], ['Default crossfade ticks', String(subject.settings.defaultCrossfadeTicks)],
        ['Master loudness target setting', subject.settings.masterLufsTarget + ' LUFS'],
      ]} />
      <p>These settings and hashes describe the captured project. The bounce excludes metronome and master normalization regardless of those settings.</p>
    </details>
  </div>;
}
function Messages({ values, kind }: { values: { stage?: string; message: string }[]; kind: 'warnings' | 'diagnostics' }) {
  const [storedPage, setPage] = useState(0), last = Math.max(0, Math.ceil(values.length / 8) - 1), page = Math.min(storedPage, last);
  if (!values.length) return null;
  return <details className="track-bounce-messages" open><summary>{kind === 'warnings' ? 'Track bounce warnings' : 'Track bounce diagnostics'} ({values.length})</summary>
    <div className="track-bounce-message-list" tabIndex={0} aria-label={'Complete track bounce ' + kind}>
      <ol start={page * 8 + 1}>{values.slice(page * 8, (page + 1) * 8).map((value, index) => <li key={page * 8 + index}>
        {value.stage && <strong>{value.stage}</strong>}<pre>{value.message === '' ? <em>Empty message</em> : value.message}</pre>
      </li>)}</ol>
    </div>
    {last > 0 && <nav aria-label={'Track bounce ' + kind + ' pages'}>
      <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label={'Previous track bounce ' + kind}>Previous</button>
      <span aria-live="polite">{page + 1} / {last + 1}</span>
      <button type="button" disabled={page === last} onClick={() => setPage(page + 1)} aria-label={'Next track bounce ' + kind}>Next</button>
    </nav>}
  </details>;
}
const outputText = {
  'not-started': 'No output render has started.',
  'may-be-partial': 'A managed WAV may exist and may be incomplete.',
  'rendered-unverified': 'Managed output may remain, but its completed file identity is unverified.',
  'completed-retained': 'The completed WAV was verified and is retained in managed storage.',
};
const installationText = {
  'not-started': 'Bounce installation has not started.',
  refused: 'Installation was refused without a confirmed bounce. Any output remains.',
  failed: 'Installation failed without a confirmed bounce. Check Main and Jobs before a new deliberate attempt.',
  committed: 'The WAV, neutral audio track and clip were installed and the original was muted in one transaction. Cancellation does not undo this committed effect.',
  uncertain: 'Installation is unconfirmed and may have committed. Check Main and Jobs; no automatic retry or compensation was attempted.',
};
export function TrackBounceJobDetails({ job }: { job: AsyncJob }) {
  const parsed = TrackBounceEffectsSchema.safeParse(job.result);
  if (!parsed.success || job.kind !== 'render' || job.projectId !== parsed.data.subject.owner.projectId || job.ownerActorId !== parsed.data.subject.actor.id) {
    return <p role="note" className="track-bounce-details">Track bounce details are unavailable. Check current Main and Jobs before a new deliberate attempt.</p>;
  }
  const value = parsed.data;
  return <section className="track-bounce-details" aria-label="Track bounce report"
    onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); }}>
    <h4>Track bounce</h4><p>Captured descriptions identify this attempt; later project or source edits do not relabel it.</p>
    <TrackBounceSubjectDetails subject={value.subject} />
    <div role="note" aria-label="Track bounce effects"><p>{outputText[value.output]}</p><p>{installationText[value.installation]}</p>
      {job.status === 'cancelled' && <p>The job remains cancelled and can still receive late effects or diagnostics. Terminal status alone does not confirm execution has settled.</p>}
      {value.reason && <p className="track-bounce-literal">{value.reason}</p>}
      {value.assetId && <p className="track-bounce-literal">Reported Media asset: <code>{value.assetId}</code></p>}
      {value.trackId && <p className="track-bounce-literal">Reported new track: <code>{value.trackId}</code></p>}
      {value.clipId && <p className="track-bounce-literal">Reported new clip: <code>{value.clipId}</code></p>}
      {value.resource && <p className="track-bounce-literal">Recorded resource: <code>{value.resource}</code></p>}
    </div>
    <p>Ordinary Undo reverses the whole installation and keeps the WAV. Redo verifies and reuses that WAV and its identities without rerendering.</p>
    <p>The original remains editable while muted; edits do not update the bounced audio. Explicitly unmuting it can play both tracks. The bake is a fixed performance; later tempo edits use normal audio-clip behavior.</p>
    <Messages kind="warnings" values={value.warnings.map(message => ({ message }))} />
    <Messages kind="diagnostics" values={value.diagnostics} />
    <JsonData label="Complete track bounce report JSON" value={value} />
  </section>;
}
export function TrackBounceOriginDetails({ asset }: { asset: MediaAsset }) {
  if (asset.trackBounceOrigin === undefined) return null;
  const parsed = TrackBounceOriginSchema.safeParse(asset.trackBounceOrigin);
  if (!parsed.success || !validTrackBounceOrigin(asset)) return <p className="track-bounce-origin" role="note">Recorded track bounce origin is unavailable.</p>;
  const origin = parsed.data;
  return <details className="track-bounce-origin" aria-label="Track bounce origin"
    onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); }}>
    <summary>Track bounce origin</summary>
    <p>These captured descriptions remain with this Media asset. Opening details does not check current files or start playback.</p>
    <TrackBounceSubjectDetails subject={origin.subject} />
    <Facts values={[
      ['Media asset ID', asset.id], ['Recorded WAV SHA-256', asset.sha256], ['Recorded WAV bytes', String(asset.byteLength)],
      ['Output sample rate', origin.output.sampleRate + ' Hz'], ['Output channels', String(origin.output.channels)],
      ['Output frames', String(origin.output.frames)], ['Output encoding', origin.output.encoding], ['Input validation', origin.inputValidation],
    ]} />
    <p>The original can be edited independently; those edits do not regenerate this fixed audio. Unmuting it can play both tracks.</p>
    <JsonData label="Complete track bounce origin JSON" value={origin} />
  </details>;
}
