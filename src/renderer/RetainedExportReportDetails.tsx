import { Fragment, useState } from 'react';
import type { RetainedExportReportEntry } from '../common/export-reports';
import { MasterPeakLimiterSummary } from './MasterPeakLimiterDetails';

function RecordedJson({ label, value }: { label: string; value: unknown }) {
  const [open, setOpen] = useState(false);
  return <details className="retained-report-disclosure" onToggle={event => setOpen(event.currentTarget.open)}><summary>{label}</summary>{open && <pre tabIndex={0} aria-label={label + ' text'}>{JSON.stringify(value, null, 2)}</pre>}</details>;
}
function RecordedText({ label, value }: { label: string; value: string }) {
  const [open, setOpen] = useState(false);
  return <details className="retained-report-disclosure" onToggle={event => setOpen(event.currentTarget.open)}><summary>{label}</summary>{open && <pre tabIndex={0} aria-label={label + ' text'}>{value || '(The recorded text is empty.)'}</pre>}</details>;
}

/** Display only. No historical identity/location is used to access current resources. */
export function RetainedExportReportDetails({ entry }: { entry: RetainedExportReportEntry }) {
  const report = entry.report, [warningPage, setWarningPage] = useState(0), warnings = report.warnings;
  const lastPage = Math.max(0, Math.ceil((warnings?.length ?? 0) / 8) - 1), page = Math.min(warningPage, lastPage), offset = page * 8;
  const normalization = report.loudness;
  const normalizationValues = normalization ? [
    ['Target LUFS', normalization.targetLufs], ['Applied gain dB', normalization.appliedGainDb], ['Peak limited', normalization.peakLimited],
    ['Sample peak ceiling', normalization.samplePeakCeiling], ['Clipped samples', normalization.clippedSamples], ['Master gain dB', normalization.masterGainDb],
    ['Master pan', normalization.masterPan], ['Master muted', normalization.masterMuted], ['Master automation', normalization.masterAutomation.length ? normalization.masterAutomation.join(', ') : 'None recorded'],
  ] : [];
  return <article className="retained-report-details" aria-label="Historical export report">
    <h4>Historical export report</h4>
    <p className="retained-report-notice">Read-only record from this profile. Locations and effects describe the original report; files have not been checked now. Opening this record does not replay an export or approval.</p>
    <dl className="retained-report-values">
      <dt>Export</dt><dd>{report.exportKind}{report.format === undefined ? ' · format not recorded' : ' · ' + report.format}</dd>
      <dt>Recorded result</dt><dd>{report.status}</dd>
      <dt>Produced by</dt><dd>{report.owner.name} ({report.owner.kind})</dd>
      <dt>Source</dt><dd>{report.source ? <>{report.source.name} · revision {report.source.revision}</> : 'Source name and revision were not recorded.'}</dd>
      <dt>Started</dt><dd><time dateTime={report.createdAt}>{report.createdAt}</time></dd>
      <dt>Final update</dt><dd><time dateTime={report.updatedAt}>{report.updatedAt}</time></dd>
      <dt>Kept in profile</dt><dd><time dateTime={entry.keptAt}>{entry.keptAt}</time></dd>
    </dl>
    <p className="retained-report-message">{report.message || '(The recorded result message is empty.)'}</p>
    <div className="retained-report-location"><strong>Recorded requested location</strong><code tabIndex={0}>{report.requestedLocation || '(Empty recorded location)'}</code></div>
    <div className="retained-report-location"><strong>Reported output location</strong>{report.destination === undefined ? <p>Output location was not recorded.</p> : <code tabIndex={0}>{report.destination || '(Empty recorded location)'}</code>}</div>
    {report.partial && <div className="retained-report-effects" role="note" aria-label="Historical reported effects">
      <p>{report.partial.output === 'retained' ? 'The original report recorded written output retained.' : report.partial.output === 'unchanged' ? 'The original report recorded output unchanged.' : 'The original report left output incomplete or uncertain. This record does not resolve that uncertainty.'}</p>
      <p>{report.partial.project === 'unchanged' ? 'The original report recorded project state unchanged.' : 'The original report could not confirm whether the project save completed.'}</p>
    </div>}
    {report.error && <div className="retained-report-error" role="note" aria-label="Historical error summary"><strong>Recorded error · {report.error.code}</strong><p>{report.error.message || '(Empty recorded error message)'}</p><p>The original error was marked {report.error.retryable ? 'retryable' : 'not retryable'}. This record offers no retry action.</p></div>}
    {(report.exportKind === 'master' || report.masterPeakLimiter !== undefined || normalization?.limiter !== undefined) && <MasterPeakLimiterSummary settings={report.masterPeakLimiter} normalization={normalization} historical supported={report.exportKind === 'master' && (report.format ?? 'wav') === 'wav' && report.owner.kind === 'human'} />}
    <section aria-label="Recorded export warnings">
      <h5>Recorded warnings {warnings === undefined ? '· unavailable' : '(' + warnings.length + ')'}</h5>
      {warnings === undefined ? <p>Warning entries were not recorded.</p> : !warnings.length ? <p>No warning entries were recorded.</p> : <>
        <div className="retained-report-warning-text" tabIndex={0} aria-label="Recorded warning text"><ol start={offset + 1}>{warnings.slice(offset, offset + 8).map((warning, index) => <li key={offset + index}>{warning || '(Empty recorded warning)'}</li>)}</ol></div>
        <nav className="retained-report-actions" aria-label="Recorded warning pages"><button type="button" aria-label="Previous recorded warnings" aria-disabled={page === 0} onClick={() => { if (page > 0) setWarningPage(page - 1); }}>Previous</button><span role="status" aria-label="Recorded warning page">{offset + 1}–{Math.min(offset + 8, warnings.length)} of {warnings.length}</span><button type="button" aria-label="Next recorded warnings" aria-disabled={page === lastPage} onClick={() => { if (page < lastPage) setWarningPage(page + 1); }}>Next</button></nav>
      </>}
    </section>
    {report.fallbackReport !== undefined && <RecordedText label="Complete recorded fallback report" value={report.fallbackReport} />}
    {normalization && <section aria-label="Recorded loudness measurements"><h5>Recorded loudness and normalization</h5><dl className="retained-report-values">{normalizationValues.map(([label, value]) => <Fragment key={String(label)}><dt>{String(label)}</dt><dd>{String(value)}</dd></Fragment>)}</dl>
      {([['Input', normalization.input], ['Normalized', normalization.normalized], ['File output', normalization.output]] as const).map(([label, value]) => <details className="retained-report-disclosure" key={label}><summary>{label} measurement</summary><dl className="retained-report-values"><dt>Method</dt><dd>{value.method}</dd><dt>Integrated LUFS</dt><dd>{value.integratedLufs === null ? 'Unmeasurable (recorded null)' : String(value.integratedLufs)}</dd><dt>Sample peak</dt><dd>{String(value.samplePeak)}</dd><dt>Short block padded</dt><dd>{String(value.shortBlockPadded)}</dd></dl></details>)}
    </section>}
    {report.cueMetadata && <section aria-label="Recorded export cues"><h5>Recorded cues</h5><p>{report.cueMetadata.cuePoints.length} point cues · {report.cueMetadata.cueOmissions.length} omissions. Range {report.cueMetadata.startTick}–{report.cueMetadata.endTick} ticks; {report.cueMetadata.durationSamples} frames at {report.cueMetadata.sampleRate} Hz.</p><RecordedJson label="Complete recorded cue metadata" value={report.cueMetadata} /></section>}
    <details className="retained-report-disclosure"><summary>Recorded identities</summary><dl className="retained-report-values"><dt>Retained record</dt><dd>{entry.id}</dd><dt>Execution</dt><dd>{report.executionId}</dd><dt>Project</dt><dd>{report.projectId}</dd><dt>Producer</dt><dd>{report.owner.id}</dd></dl></details>
    <RecordedJson label="Complete retained record" value={entry} />
  </article>;
}
