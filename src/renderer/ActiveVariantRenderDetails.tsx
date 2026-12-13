import { useState, type ReactNode } from 'react';
import { ActiveVariantRenderOriginSchema, validActiveVariantRenderOrigin, type ActiveVariantRenderSubject, type AsyncJob, type MediaAsset } from '@aimuse/core';
import { ActiveVariantRenderEffectsSchema } from '../common/active-variant-render';

function Facts({ values }: { values: [string, ReactNode][] }) {
  return <dl className="variant-render-facts">{values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
function JsonData({ label, value }: { label: string; value: unknown }) {
  const [open, setOpen] = useState(false);
  return <details className="variant-render-json" onToggle={event => setOpen(event.currentTarget.open)}><summary>{label}</summary>
    {open && <pre tabIndex={0} aria-label={label}>{JSON.stringify(value, null, 2)}</pre>}</details>;
}
function SubjectDetails({ subject }: { subject: ActiveVariantRenderSubject }) {
  return <div className="variant-render-subject" aria-label="Captured variant render subject">
    <Facts values={[
      ['Captured variant label', subject.variant.name],
      ['Owning Main at capture', subject.owner.name + ' · r' + subject.owner.revision],
      ['Actual proposal snapshot', subject.proposal.name + ' · r' + subject.proposal.revision],
      ['Captured at', subject.capturedAt],
      ['Snapshot source', subject.snapshot.source === 'base-fallback' ? 'Base fallback: optional Variant reference was unset' : 'Recorded Variant snapshot'],
    ]} />
    <details className="variant-render-identity"><summary>Captured identities and settings</summary>
      <Facts values={[
        ['Owner project ID', subject.owner.projectId], ['Owner creation', subject.owner.createdAt], ['Owner revision', String(subject.owner.revision)],
        ['Variant ID', subject.variant.id], ['Variant creation', subject.variant.createdAt], ['Variant revision', String(subject.variant.revision)], ['Captured variant status', subject.variant.status],
        ['Snapshot asset ID', subject.snapshot.assetId], ['Snapshot SHA-256', subject.snapshot.sha256], ['Snapshot bytes', String(subject.snapshot.byteLength)], ['Base checkpoint ID', subject.snapshot.baseCheckpointId],
        ['Proposal project ID', subject.proposal.projectId], ['Proposal creation', subject.proposal.createdAt], ['Proposal updated', subject.proposal.updatedAt], ['Proposal revision', String(subject.proposal.revision)],
        ['Captured actor', subject.actor.name], ['Captured actor ID', subject.actor.id], ['Captured actor kind', subject.actor.kind],
      ]} />
      <Facts values={[
        ['Proposal sample rate', subject.settings.sampleRate + ' Hz'], ['Proposal channels', subject.settings.channelLayout], ['Timing resolution', subject.settings.ppq + ' ticks/quarter'],
        ['Recording bit depth', String(subject.settings.recordBitDepth)], ['Count-in bars', String(subject.settings.countInBars)], ['Metronome enabled', String(subject.settings.metronomeEnabled)],
        ['Default crossfade ticks', String(subject.settings.defaultCrossfadeTicks)], ['Master loudness target', subject.settings.masterLufsTarget + ' LUFS'],
      ]} />
    </details>
  </div>;
}
function Messages({ values, kind }: { values: { stage?: string; message: string }[]; kind: 'warnings' | 'diagnostics' }) {
  const [storedPage, setPage] = useState(0), last = Math.max(0, Math.ceil(values.length / 8) - 1), page = Math.min(storedPage, last);
  if (!values.length) return null;
  return <details className="variant-render-messages" open><summary>{kind === 'warnings' ? 'Variant render warnings' : 'Variant render diagnostics'} ({values.length})</summary>
    <div className="variant-render-message-list" tabIndex={0} aria-label={'Complete variant render ' + kind}>
      <ol start={page * 8 + 1}>{values.slice(page * 8, (page + 1) * 8).map((value, index) => <li key={page * 8 + index}>
        {value.stage && <strong>{value.stage}</strong>}<pre>{value.message === '' ? <em>Empty message</em> : value.message}</pre>
      </li>)}</ol>
    </div>
    {last > 0 && <nav aria-label={'Variant render ' + kind + ' pages'}>
      <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label={'Previous variant render ' + kind}>Previous</button>
      <span aria-live="polite">{page + 1} / {last + 1}</span>
      <button type="button" disabled={page === last} onClick={() => setPage(page + 1)} aria-label={'Next variant render ' + kind}>Next</button>
    </nav>}
  </details>;
}
const outputText = {
  'not-started': 'No output render has started.',
  'may-be-partial': 'A managed output may exist and may be incomplete.',
  'rendered-unverified': 'The renderer finished or wrote output, but its completed file identity is unverified. Any output is retained.',
  'completed-retained': 'The completed WAV was verified and is retained in managed storage.',
};
const registrationText = {
  'not-started': 'Media registration has not started.',
  refused: 'This attempt was refused before a confirmed Media addition. Any output remains.',
  failed: 'Media registration failed without a confirmed addition. Check current Media and Jobs before a new deliberate render.',
  committed: 'A Media asset was added. Cancellation does not undo this committed effect.',
  uncertain: 'Media registration is unconfirmed and may have committed. Inspect current Media and Jobs; no automatic retry was attempted.',
};
export function ActiveVariantRenderJobDetails({ job }: { job: AsyncJob }) {
  const parsed = ActiveVariantRenderEffectsSchema.safeParse(job.result);
  if (!parsed.success || job.kind !== 'render' || job.projectId !== parsed.data.subject.owner.projectId || job.ownerActorId !== parsed.data.subject.actor.id
    || parsed.data.subject.owner.projectId !== parsed.data.subject.proposal.projectId || parsed.data.subject.owner.createdAt !== parsed.data.subject.proposal.createdAt) {
    return <p role="note" className="active-variant-render-details">Variant render details are unavailable. Review current Jobs and Media before starting another deliberate render.</p>;
  }
  const value = parsed.data;
  return <section className="active-variant-render-details" aria-label="Compared variant render report"
    onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); }}>
    <h4>Compared variant render</h4><p>Captured descriptions identify this proposal render. Later project or variant changes do not relabel it.</p>
    <SubjectDetails subject={value.subject} />
    <p>Requested scope: full proposal mix, tick 0 through the renderer's normal end and tail. Completed geometry is recorded with an added Media asset's origin.</p>
    <div role="note" aria-label="Variant render effects"><p>{outputText[value.output]}</p><p>{registrationText[value.registration]}</p>
      {job.status === 'cancelled' && <p>The job remains cancelled and can still receive late effects or errors. Terminal status alone does not confirm execution has settled.</p>}
      {value.reason && <p className="variant-render-literal">{value.reason}</p>}
      {value.assetId && <p className="variant-render-literal">Reported Media asset: <code>{value.assetId}</code></p>}
      {value.resource && <p className="variant-render-literal">Recorded resource: <code>{value.resource}</code></p>}
    </div>
    <p>Listening is a later explicit Media Preview. This report starts no playback, file opening or recovery.</p>
    <Messages kind="warnings" values={value.warnings.map(message => ({ message }))} />
    <Messages kind="diagnostics" values={value.diagnostics} />
    <JsonData label="Complete variant render report JSON" value={value} />
  </section>;
}
export function ActiveVariantRenderOriginDetails({ asset }: { asset: MediaAsset }) {
  if (asset.renderOrigin === undefined) return null;
  const parsed = ActiveVariantRenderOriginSchema.safeParse(asset.renderOrigin);
  if (!parsed.success || !validActiveVariantRenderOrigin(asset)) return <p className="variant-render-origin" role="note">Recorded variant render origin is unavailable.</p>;
  const origin = parsed.data;
  return <details className="variant-render-origin" aria-label="Variant render origin"
    onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); }}>
    <summary>Variant render origin</summary>
    <p>These are captured descriptions for this Media asset. Opening this view does not check current files or start playback.</p>
    <SubjectDetails subject={origin.subject} />
    <Facts values={[
      ['Render scope', 'Complete proposal mix'], ['Start tick', String(origin.scope.startTick)], ['Requested end', 'Renderer default end and tail'],
      ['Rendered end tick', String(origin.scope.renderedEndTick)], ['Output sample rate', origin.output.sampleRate + ' Hz'], ['Output channels', String(origin.output.channels)],
      ['Output frames', String(origin.output.frames)], ['Output encoding', origin.output.encoding], ['Input validation', origin.inputValidation],
    ]} />
    <JsonData label="Complete variant render origin JSON" value={origin} />
  </details>;
}
