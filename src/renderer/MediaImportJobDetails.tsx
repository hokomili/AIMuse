import { Fragment, useState } from 'react';
import type { AsyncJob } from '@aimuse/core';

function record(value: unknown): Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function nonempty(value: unknown): value is string { return typeof value === 'string' && value.trim().length > 0; }
function description(value: unknown, choices: Record<string, string>): string | undefined { return typeof value === 'string' && Object.hasOwn(choices, value) ? choices[value] : undefined; }
const PAGE_SIZE = 4;

export function MediaImportJobDetails({ job }: { job: AsyncJob }) {
  const [requestedPage, setRequestedPage] = useState(0);
  const result = record(job.result); const request = record(result.request); const partial = record(result.partial);
  if (job.kind !== 'media' || request.action !== 'import' || !nonempty(request.projectId) || request.projectId !== job.projectId || !Array.isArray(request.paths) || request.paths.length === 0 || request.paths.length > 512 || !request.paths.every(nonempty)) return null;
  const paths = request.paths as string[];
  const effects = new Map<number, Record<string, unknown> | undefined>();
  for (const value of Array.isArray(partial.files) ? partial.files : []) {
    const file = record(value); const index = file.index;
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= paths.length) continue;
    // Duplicate indexes cannot establish which report belongs to this source.
    effects.set(index, effects.has(index) ? undefined : file);
  }
  const continuation = description(partial.continuation, { 'not-started': 'Not started', running: 'Running', fulfilled: 'Finished', rejected: 'Failed' });
  const lastPage = Math.ceil(paths.length / PAGE_SIZE) - 1; const page = Math.min(requestedPage, lastPage);
  return <div className="job-result-details job-import-result" role="note" aria-label="Media import result">
    <dl className="job-measurements"><dt>Requested files</dt><dd>{paths.length}</dd>{continuation && <><dt>Continuation</dt><dd>{continuation}</dd></>}</dl>
    <p>File effects describe the last reported state.</p>
    <ol className="job-import-files" start={page * PAGE_SIZE + 1}>{paths.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((path, offset) => {
      const index = page * PAGE_SIZE + offset; const file = effects.get(index) ?? {};
      const rows: Array<[string, string]> = [];
      const add = (label: string, value: unknown, choices: Record<string, string>) => { const text = description(value, choices); if (text) rows.push([label, text]); };
      add('Outcome', file.outcome, { pending: 'Pending', running: 'Running', imported: 'Imported', warning: 'Warning' });
      add('Source read', file.sourceRead, { 'not-started': 'Not started', 'may-be-partial': 'May be incomplete', completed: 'Completed' });
      add('Cache', file.cache, { unchanged: 'Unchanged', 'may-be-partial': 'May be incomplete', retained: 'Retained when reported' });
      add('Project transaction', file.projectTransaction, { unchanged: 'Unchanged', 'may-have-committed': 'May have committed', committed: 'Committed when reported' });
      add('Asset source', file.assetSource, { unchanged: 'Unchanged', registered: 'Registered when reported' });
      return <li className="job-import-file" key={index}>
        <strong>File {index + 1}</strong><code>{path}</code>
        {rows.length > 0 ? <dl className="job-measurements job-import-effects">{rows.map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl> : <p>Effects not reported.</p>}
        {nonempty(file.assetId) && <div className="job-import-asset"><span>Reported asset ID</span><code>{file.assetId}</code></div>}
        {nonempty(file.warning) && <p className="job-import-warning">{file.warning}</p>}
      </li>;
    })}</ol>
    {lastPage > 0 && <nav className="job-import-pages" aria-label="Import file pages"><button aria-label="Previous import files" disabled={page === 0} onClick={() => setRequestedPage(page - 1)}>Previous</button><span aria-live="polite">{page + 1} / {lastPage + 1}</span><button aria-label="Next import files" disabled={page === lastPage} onClick={() => setRequestedPage(page + 1)}>Next</button></nav>}
  </div>;
}
