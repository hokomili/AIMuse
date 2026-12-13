import { useMemo, useState } from 'react';
import type { AsyncJob } from '@aimuse/core';
import { TrackBounceJobDetails } from './TrackBounceDetails';
import { hasMasterPeakLimiterData, MasterPeakLimiterJobDetails } from './MasterPeakLimiterDetails';
import { ActiveVariantRenderJobDetails } from './ActiveVariantRenderDetails';

function record(value: unknown): Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function strings(value: unknown): string[] { return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : []; }
function enumValue(value: unknown, allowed: readonly string[]): string | undefined { return typeof value === 'string' && allowed.includes(value) ? value : undefined; }
function finite(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value); }
const PAGE_SIZE = 8;

function GenericJobResultDetails({ job }: { job: AsyncJob }) {
  const [warningPage, setWarningPage] = useState(0);
  const result = record(job.result); const output = record(result.output); const partial = record(result.partial);
  const warnings = useMemo(() => {
    const value = record(job.result); const nested = record(value.output);
    const files = record(value.partial).files;
    const fileWarnings = Array.isArray(files) ? files.flatMap(file => typeof record(file).warning === 'string' ? [record(file).warning as string] : []) : [];
    const found = [...strings(value.warnings), ...strings(nested.warnings), ...fileWarnings];
    if (!found.length && typeof value.fallbackReport === 'string') found.push(...value.fallbackReport.split('\n').filter(Boolean));
    return [...new Set(found)];
  }, [job.result]);
  const lastPage = Math.max(0, Math.ceil(warnings.length / PAGE_SIZE) - 1); const page = Math.min(warningPage, lastPage);
  const request = record(result.request);
  const saveJob = job.kind === 'save' && request.action === 'save' && typeof request.projectId === 'string' && request.projectId.length > 0 && request.projectId === job.projectId && typeof request.path === 'string' && request.path.length > 0;
  const savedPath = saveJob && typeof output.projectPath === 'string' && output.projectPath.length > 0 ? output.projectPath : undefined;
  const destination = typeof result.destination === 'string' ? result.destination : typeof output.destination === 'string' ? output.destination : savedPath;
  const requested = saveJob ? request.path : request.destination;
  const audit = record(output.audit); const auditActor = record(audit.actor);
  const hasSaveAudit = saveJob && audit.type === 'file.saved' && audit.projectId === job.projectId && audit.outcome === 'succeeded' && auditActor.id === job.ownerActorId && typeof auditActor.name === 'string' && auditActor.name.length > 0 && typeof auditActor.kind === 'string' && ['human', 'agent', 'system'].includes(auditActor.kind);
  const saveDestination = saveJob ? enumValue(partial.destination, ['unchanged', 'may-be-partial', 'retained']) : undefined;
  const saveProject = saveJob ? enumValue(partial.project, ['unchanged', 'save-may-have-completed', 'saved']) : undefined;
  const saveAudit = saveJob ? enumValue(partial.audit, ['unchanged', 'may-have-been-recorded', 'recorded']) : undefined;
  const loudness = record(result.loudness); const measured = record(loudness.output);
  const fileEffects = Array.isArray(partial.files) ? partial.files.map(record) : [];
  const imported = fileEffects.filter(file => file.outcome === 'imported').length;
  const retained = fileEffects.filter(file => file.cache === 'retained').length;
  const uncertain = fileEffects.some(file => file.cache === 'may-be-partial' || file.projectTransaction === 'may-have-committed');
  const mediaRender = job.kind === 'render' && typeof result.action === 'string' && ['audition', 'consolidate'].includes(result.action);
  const subject = record(result.renderSubject);
  const hasSubject = mediaRender && typeof subject.projectId === 'string' && subject.projectId.length > 0 && typeof subject.projectName === 'string' && subject.projectName.length > 0 && typeof subject.revision === 'number' && Number.isSafeInteger(subject.revision) && subject.revision >= 0 && typeof subject.startTick === 'number' && Number.isSafeInteger(subject.startTick) && subject.startTick >= 0 && (subject.endTick === undefined || (typeof subject.endTick === 'number' && Number.isSafeInteger(subject.endTick) && subject.endTick > subject.startTick)) && (subject.trackIds === undefined || (Array.isArray(subject.trackIds) && subject.trackIds.every(id => typeof id === 'string')));
  const sfx = record(subject.sfx); const deliverable = record(sfx.deliverable);
  const hasSfx = hasSubject && typeof deliverable.id === 'string' && deliverable.id.length > 0 && typeof deliverable.name === 'string' && deliverable.name.length > 0 && finite(deliverable.revision) && Number.isSafeInteger(deliverable.revision) && deliverable.revision >= 0 && finite(sfx.variantIndex) && Number.isSafeInteger(sfx.variantIndex) && sfx.variantIndex >= 1 && sfx.variantIndex <= 1000 && typeof deliverable.seamlessLoop === 'boolean' && finite(deliverable.targetLufs);
  const hasLoopBounds = hasSfx && finite(deliverable.loopStartSample) && Number.isSafeInteger(deliverable.loopStartSample) && deliverable.loopStartSample >= 0 && finite(deliverable.loopEndSample) && Number.isSafeInteger(deliverable.loopEndSample) && deliverable.loopEndSample > deliverable.loopStartSample;
  const processing = hasSfx ? enumValue(result.sfxProcessing, ['not-started', 'running', 'completed']) : undefined;
  const hasPartial = Boolean(saveDestination || saveProject || saveAudit) || typeof partial.output === 'string' || (mediaRender && (typeof partial.cache === 'string' || typeof partial.project === 'string')) || fileEffects.length > 0 || partial.continuation === 'running';
  if (!warnings.length && !destination && typeof requested !== 'string' && !hasPartial && !hasSubject && !hasSaveAudit && !Object.keys(loudness).length) return null;
  return <div className="job-result-details">
    {hasSubject && <div className="job-render-subject" role="note" aria-label="Render source">
      <strong title={String(subject.projectId)}>{String(subject.projectName)}</strong>
      <dl className="job-measurements"><dt>Snapshot revision</dt><dd>{String(subject.revision)}</dd><dt>Requested range</dt><dd>{subject.endTick !== undefined ? 'Ticks ' + subject.startTick + '–' + subject.endTick : subject.startTick === 0 ? 'Whole project' : 'From tick ' + subject.startTick + ' to project end'}</dd><dt>Track scope</dt><dd>{Array.isArray(subject.trackIds) ? subject.trackIds.length + ' requested tracks' : 'Full mix'}</dd></dl>
      {hasSfx && <dl className="job-measurements" aria-label="SFX preview source"><dt>Deliverable</dt><dd>{String(deliverable.name)} · r{String(deliverable.revision)}</dd><dt>Variant</dt><dd>{String(sfx.variantIndex)}</dd><dt>Loop source</dt><dd>{deliverable.seamlessLoop ? hasLoopBounds ? `Frames ${deliverable.loopStartSample}–${deliverable.loopEndSample}, end excluded` : 'Full rendered range' : 'One-shot with tail'}</dd><dt>Target</dt><dd>{String(deliverable.targetLufs)} LUFS</dd>{processing && <><dt>SFX processing</dt><dd>{processing === 'not-started' ? 'Not started' : processing === 'running' ? 'Running' : 'Completed'}</dd></>}</dl>}
    </div>}
    {destination && <div className="job-destination"><strong>Output location</strong><code>{destination}</code></div>}
    {!destination && typeof requested === 'string' && <div className="job-destination"><strong>Requested location</strong><code>{requested}</code></div>}
    {hasSaveAudit && <dl className="job-measurements job-save-audit" aria-label="Save audit"><dt>Saved by</dt><dd>{String(auditActor.name)} ({String(auditActor.kind)})</dd></dl>}
    {Object.keys(loudness).length > 0 && <dl className="job-measurements">
      {finite(loudness.targetLufs) && <><dt>Normalization target</dt><dd>{loudness.targetLufs.toFixed(1)} LUFS</dd></>}
      {(finite(measured.integratedLufs) || measured.integratedLufs === null) && <><dt>File loudness</dt><dd>{finite(measured.integratedLufs) ? `${measured.integratedLufs.toFixed(1)} LUFS` : 'Too quiet to measure'}</dd></>}
      {finite(measured.samplePeak) && measured.samplePeak >= 0 && <><dt>File sample peak</dt><dd>{measured.samplePeak > 0 ? (20 * Math.log10(measured.samplePeak)).toFixed(1) : '−∞'} dBFS</dd></>}
    </dl>}
    {hasPartial && <div className="job-retained-effects" role="note" aria-label="Retained job effects">
      {saveDestination === 'unchanged' && <p>Destination unchanged.</p>}
      {saveDestination === 'may-be-partial' && <p>The destination may be incomplete.</p>}
      {saveDestination === 'retained' && <p>Written destination retained.</p>}
      {saveProject === 'unchanged' && <p>Project state unchanged.</p>}
      {saveProject === 'saved' && <p>Project save completed.</p>}
      {saveProject === 'save-may-have-completed' && <p>The project save may have completed.</p>}
      {saveAudit === 'unchanged' && <p>No save audit record was added.</p>}
      {saveAudit === 'may-have-been-recorded' && <p>A save audit record may have been written.</p>}
      {saveAudit === 'recorded' && <p>Save audit recorded.</p>}
      {partial.output === 'unchanged' && <p>Output unchanged.</p>}
      {partial.output === 'may-be-partial' && <p>Output may be incomplete. Check the destination before exporting again.</p>}
      {partial.output === 'retained' && <p>Written output has been retained.</p>}
      {mediaRender && partial.cache === 'retained' && <p>Rendered media remains in the managed cache.</p>}
      {mediaRender && partial.cache === 'may-be-partial' && <p>Incomplete rendered media may remain in the managed cache.</p>}
      {mediaRender && partial.project === 'unchanged' && <p>No render asset or clip was added.</p>}
      {mediaRender && partial.project === 'asset-committed' && <p>The render asset remains in project media. No later clip was added.</p>}
      {mediaRender && partial.project === 'asset-and-clip-committed' && <p>The render asset and arrangement clip remain.</p>}
      {!saveJob && partial.project === 'save-may-have-completed' && <p>The project save may have completed.</p>}
      {partial.continuation === 'running' && <p>Work already started is still finishing.</p>}
      {fileEffects.length > 0 && <p>{imported} of {fileEffects.length} files imported · {retained} cached {retained === 1 ? 'file' : 'files'} retained.</p>}
      {uncertain && <p>Some file effects are still unconfirmed.</p>}
      {job.status === 'cancelled' && partial.continuation === 'fulfilled' && <p>Finished effects were retained; the job remains cancelled.</p>}
    </div>}
    {warnings.length > 0 && <details className="job-warnings" open><summary>Warnings ({warnings.length})</summary>
      <ol start={page * PAGE_SIZE + 1}>{warnings.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((warning, index) => <li key={`${page}-${index}`}>{warning}</li>)}</ol>
      {lastPage > 0 && <nav aria-label="Warning pages"><button aria-label="Previous warnings" disabled={page === 0} onClick={() => setWarningPage(page - 1)}>Previous</button><span aria-live="polite">{page + 1} / {lastPage + 1}</span><button aria-label="Next warnings" disabled={page === lastPage} onClick={() => setWarningPage(page + 1)}>Next</button></nav>}
    </details>}
  </div>;
}

export function JobResultDetails({ job }: { job: AsyncJob }) {
  return record(job.result).action === 'track-bounce'
    ? <TrackBounceJobDetails key={JSON.stringify([job.id, job.ownerActorId, job.projectId, job.kind, job.createdAt])} job={job} />
    : record(job.result).action === 'render-active-variant'
    ? <ActiveVariantRenderJobDetails key={JSON.stringify([job.id, job.ownerActorId, job.projectId, job.kind, job.createdAt])} job={job} />
    : hasMasterPeakLimiterData(job)
    ? <MasterPeakLimiterJobDetails key={JSON.stringify([job.id, job.ownerActorId, job.projectId, job.kind, job.createdAt])} job={job} />
    : <>{job.id.startsWith('export-') && job.kind === 'render' && Object.keys(record(record(job.result).loudness)).length > 0 && <p role="note" aria-label="Master limiter not recorded">Master limiter settings and a final estimated ceiling measurement were not recorded.</p>}<GenericJobResultDetails job={job} /></>;
}
