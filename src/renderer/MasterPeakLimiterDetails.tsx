import { useState } from 'react';
import { z } from 'zod';
import { HUMAN_ACTOR, type AsyncJob } from '@aimuse/core';
import { LoudnessNormalizationReportSchema, RetainedExportReportSchema } from '../common/export-reports';
import { MasterPeakLimiterSettingsSchema } from '../common/master-peak-limiter';

const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const summary = z.object({ settings: MasterPeakLimiterSettingsSchema.optional(), normalization: LoudnessNormalizationReportSchema.optional() }).strict().superRefine((value, context) => {
  const report = value.normalization?.limiter;
  if (report && (!value.settings?.enabled || value.settings.ceilingDbtp !== report.settings.ceilingDbtp
    || report.targetLufs !== value.normalization!.targetLufs || report.clippedSamples !== value.normalization!.clippedSamples
    || JSON.stringify(report.outputLoudness) !== JSON.stringify(value.normalization!.output))) context.addIssue({ code: 'custom', message: 'The recorded limiter configuration and actual output measurements disagree.' });
});
type Summary = z.infer<typeof summary>;
function Json({ label, value }: { label: string; value: unknown }) {
  const [open, setOpen] = useState(false);
  return <details className="master-limiter-json" onToggle={event => setOpen(event.currentTarget.open)}><summary>{label}</summary>{open && <pre tabIndex={0} aria-label={label + ' text'}>{JSON.stringify(value, null, 2)}</pre>}</details>;
}
function Values({ rows }: { rows: [string, string | number][] }) {
  return <dl className="master-limiter-values">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{String(value)}</dd></div>)}</dl>;
}
function MeasuredSummary({ value, historical }: { value: Summary; historical: boolean }) {
  const report = value.normalization?.limiter, settings = value.settings;
  const title = historical ? 'Recorded master limiter' : 'Master limiter';
  const peakText = (peak: NonNullable<typeof report>['inputPeak']) => peak.amplitude === 0 ? 'Silence · amplitude 0 · dBTP null' : String(peak.dbtp) + ' dBTP · amplitude ' + peak.amplitude;
  return <section className="master-limiter-summary" aria-label={title}>
    <h5>{title}</h5>
    {settings === undefined ? <p>Limiter settings and a final estimated ceiling measurement were not recorded. Missing data does not establish a ceiling.</p> : <>
      <p>{settings.enabled ? 'Enabled for this captured Master WAV attempt.' : 'Off for this captured Master WAV attempt. No limiter ceiling measurement was recorded.'}</p>
      {settings.ceilingDbtp !== undefined && <p>{settings.enabled ? 'Requested estimated ceiling: ' : 'Inactive ceiling setting: '}{settings.ceilingDbtp} dBTP.</p>}
      {settings.enabled && !report && <p role="note">A completed limiter measurement is unavailable. The request alone does not establish the final estimated ceiling.</p>}
    </>}
    {report && <>
      <p>{historical ? 'Recorded encoded estimate; the file has not been checked now.' : 'Measured encoded estimate from this export report; the file is not checked again by this view.'}</p>
      <Values rows={[
        ['Limiter method', report.method], ['Estimator method', report.encodedOutputPeak.method], ['PCM', report.frames + ' frames · ' + report.sampleRate + ' Hz · ' + report.channels + ' channel(s)'],
        ['Before dynamics', peakText(report.inputPeak)], ['After dynamics', peakText(report.afterDynamicPeak)], ['Encoded output', peakText(report.encodedOutputPeak)],
        ['Maximum dynamic reduction', report.maximumDynamicGainReductionDb + ' dB'], ['Uniform final safety attenuation', report.safetyAttenuationDb + ' dB'],
        ['Verification', report.verificationPasses + ' encoded pass(es) · ' + report.safetyPasses + ' safety attenuation(s)'], ['Linear safety guard', report.safetyGuardLinear],
        ['Lookahead', report.lookahead.milliseconds + ' ms · ' + report.lookahead.frames + ' frames (nominal 5 ms)'],
        ['Lookahead support', report.lookahead.detectorFutureFrames + ' detector + ' + report.lookahead.envelopeFrames + ' envelope frames'],
        ['Release', report.release.milliseconds + ' ms · ' + report.release.frames + ' frames (nominal 50 ms)'],
        ['Final integrated loudness', report.outputLoudness.integratedLufs === null ? 'Below loudness gate / unmeasurable (null)' : report.outputLoudness.integratedLufs + ' LUFS'],
        ['Requested loudness', report.targetLufs + ' LUFS'], ['Output minus target', report.outputMinusTargetLufs === null ? 'Unavailable (null)' : report.outputMinusTargetLufs + ' LU'],
        ['Final sample peak', report.outputLoudness.samplePeak + ' amplitude'], ['Clipped samples', report.clippedSamples],
        ['Short block padded', String(report.outputLoudness.shortBlockPadded)],
      ]} />
      <p>Pre-master sample cap, authored master controls and limiter attenuation are separate. No makeup gain or post-limit normalization chases the loudness target.</p>
    </>}
    {settings?.enabled && <p className="master-limiter-limits">Estimated ceiling only: the versioned fixed 4× FIR uses zero boundaries and a flushed tail. At 44.1 kHz its interpolation rate is 176.4 kHz, below the 192 kHz reference. Rate, edge and interpolation limits remain; no universal accuracy, meter conformance, receiver safety or inaudibility is established. Exact file timing and cues are preserved.</p>}
    <Json label={historical ? 'Complete recorded limiter and normalization data' : 'Complete limiter and normalization data'} value={value} />
  </section>;
}

/** Typed descriptive data only; no file access, authority, playback or recovery. */
export function MasterPeakLimiterSummary({ settings, normalization, historical = false, supported = true }: { settings?: unknown; normalization?: unknown; historical?: boolean; supported?: boolean }) {
  const parsed = summary.safeParse({ ...(settings === undefined ? {} : { settings }), ...(normalization === undefined ? {} : { normalization }) });
  if (!parsed.success || !supported && (settings !== undefined || record(normalization).limiter !== undefined)) return <section className="master-limiter-summary" aria-label={historical ? 'Recorded master limiter' : 'Master limiter'}><p role="note">Limiter data is unavailable, inconsistent or unsupported. No final estimated ceiling is established by this view.</p></section>;
  return <MeasuredSummary value={parsed.data} historical={historical} />;
}

export function hasMasterPeakLimiterData(job: AsyncJob): boolean {
  const result = record(job.result); return 'masterPeakLimiter' in result || 'limiter' in record(result.loudness);
}
const resultSchema = z.object({
  masterPeakLimiter: MasterPeakLimiterSettingsSchema.optional(), loudness: LoudnessNormalizationReportSchema.optional(),
  destination: RetainedExportReportSchema.shape.destination, warnings: RetainedExportReportSchema.shape.warnings,
  partial: RetainedExportReportSchema.shape.partial, cueMetadata: RetainedExportReportSchema.shape.cueMetadata,
  request: z.unknown().optional(),
}).strict().superRefine((value, context) => {
  if (!summary.safeParse({ settings: value.masterPeakLimiter, normalization: value.loudness }).success) context.addIssue({ code: 'custom', message: 'Limiter data is inconsistent.' });
  if (new TextEncoder().encode(JSON.stringify(value)).length > 1_048_576) context.addIssue({ code: 'custom', message: 'Complete data exceeds its display bound.' });
});
export function MasterPeakLimiterJobDetails({ job }: { job: AsyncJob }) {
  const [warningPage, setWarningPage] = useState(0);
  let data: z.infer<typeof resultSchema> | undefined, requested: string | undefined;
  try {
    const raw = record(job.result), parsed = resultSchema.safeParse(raw);
    if (parsed.success && job.id.startsWith('export-') && job.kind === 'render' && job.ownerActorId === HUMAN_ACTOR.id && typeof job.projectId === 'string' && job.projectId.length
      && (!('masterPeakLimiter' in raw) || Object.hasOwn(raw, 'masterPeakLimiter')) && (!('limiter' in record(raw.loudness)) || Object.hasOwn(record(raw.loudness), 'limiter'))) {
      const request = record(parsed.data.request);
      if (parsed.data.request !== undefined && (request.projectId !== job.projectId || request.kind !== 'master' || (request.format ?? 'wav') !== 'wav'
        || JSON.stringify(request.masterPeakLimiter) !== JSON.stringify(parsed.data.masterPeakLimiter))) throw new Error('Mismatched captured request.');
      if (parsed.data.cueMetadata && (parsed.data.cueMetadata.projectId !== job.projectId || parsed.data.loudness?.limiter && (parsed.data.cueMetadata.sampleRate !== parsed.data.loudness.limiter.sampleRate || parsed.data.cueMetadata.durationSamples !== parsed.data.loudness.limiter.frames))) throw new Error('Mismatched recorded cue geometry.');
      if (typeof request.destination === 'string') requested = request.destination;
      data = parsed.data;
    }
  } catch { /* Unsupported payloads never become successful measurements. */ }
  if (!data) return <div className="master-limiter-job" aria-label="Master limiter export report" onKeyDown={event => event.stopPropagation()}><p role="note">The limiter export report is unavailable, inconsistent or unsupported. No final estimated ceiling is established. Check the job outcome before another export.</p></div>;
  const warnings = data.warnings, lastPage = Math.max(0, Math.ceil((warnings?.length ?? 0) / 8) - 1), page = Math.min(warningPage, lastPage), offset = page * 8, normalization = data.loudness;
  return <div className="master-limiter-job" aria-label="Master limiter export report" onKeyDown={event => event.stopPropagation()}>
    <Values rows={[['Execution', job.id], ['Project', job.projectId!], ['Reported status', job.status]]} />
    {data.destination !== undefined ? <p>Reported output location<code tabIndex={0}>{data.destination || '(Empty recorded location)'}</code></p> : requested !== undefined && <p>Requested location<code tabIndex={0}>{requested || '(Empty recorded location)'}</code></p>}
    {data.partial && <div role="note" aria-label="Master export reported effects"><p>{data.partial.output === 'retained' ? 'Written output is retained.' : data.partial.output === 'unchanged' ? 'Output unchanged.' : 'Output may be incomplete or uncertain. Check the destination before another export.'}</p><p>{data.partial.project === 'unchanged' ? 'Project state unchanged.' : 'A project save may have completed.'}</p></div>}
    {job.status === 'cancelled' && <p>Cancellation remains terminal. In-flight work may report later retained or uncertain effects; this view does not retry or remove output.</p>}
    <MasterPeakLimiterSummary settings={data.masterPeakLimiter} normalization={normalization} />
    {normalization && <details><summary>Pre-master normalization and authored controls</summary><Values rows={[
      ['Normalization target', normalization.targetLufs + ' LUFS'], ['Input loudness', normalization.input.integratedLufs === null ? 'Unmeasurable (null)' : normalization.input.integratedLufs + ' LUFS'],
      ['Normalized before master', normalization.normalized.integratedLufs === null ? 'Unmeasurable (null)' : normalization.normalized.integratedLufs + ' LUFS'],
      ['Linear normalization gain', normalization.appliedGainDb + ' dB'], ['Pre-master sample cap', normalization.samplePeakCeiling + ' amplitude'],
      ['Pre-master cap shortfall', String(normalization.peakLimited)], ['Authored master gain fallback', normalization.masterGainDb + ' dB'], ['Authored master pan fallback', normalization.masterPan],
      ['Authored master muted', String(normalization.masterMuted)], ['Master automation', normalization.masterAutomation.length ? normalization.masterAutomation.join(', ') : 'None recorded'],
    ]} /></details>}
    <section aria-label="Master export warnings"><h5>Warnings {warnings === undefined ? '· not recorded' : '(' + warnings.length + ')'}</h5>
      {warnings === undefined ? <p>Warning entries were not recorded.</p> : !warnings.length ? <p>No warning entries were recorded.</p> : <>
        <div className="master-limiter-messages" tabIndex={0} aria-label="Master export warning text"><ol start={offset + 1}>{warnings.slice(offset, offset + 8).map((warning, index) => <li key={offset + index}>{warning || '(Empty recorded warning)'}</li>)}</ol></div>
        <nav aria-label="Master export warning pages"><button type="button" disabled={page === 0} onClick={() => setWarningPage(page - 1)}>Previous</button><span role="status" aria-label="Master export warning page">{offset + 1}–{Math.min(offset + 8, warnings.length)} of {warnings.length}</span><button type="button" disabled={page === lastPage} onClick={() => setWarningPage(page + 1)}>Next</button></nav>
      </>}
    </section>
    {data.cueMetadata && <Json label="Complete master export cue metadata" value={data.cueMetadata} />}
  </div>;
}
