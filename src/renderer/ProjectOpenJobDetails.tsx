import { Fragment } from 'react';
import type { AsyncJob } from '@aimuse/core';

function record(value: unknown): Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function nonempty(value: unknown): value is string { return typeof value === 'string' && value.trim().length > 0; }
const READ = { 'not-started': 'Not started', reading: 'Reading', completed: 'Completed' };

export function ProjectOpenJobDetails({ job }: { job: AsyncJob }) {
  const result = record(job.result); const request = record(result.request); const partial = record(result.partial); const output = record(result.output);
  const open = job.kind === 'media' && request.action === 'open' && nonempty(request.path);
  const unpack = job.kind === 'pack' && request.action === 'unpack' && nonempty(request.path) && nonempty(request.destination);
  if (!open && !unpack) return null;
  const rows: Array<[string, string]> = [];
  const add = (label: string, value: unknown, descriptions: Record<string, string>) => { if (typeof value === 'string' && Object.hasOwn(descriptions, value)) rows.push([label, descriptions[value]]); };
  if (open) add('Source read', partial.sourceRead, { 'not-started': 'Not started', 'may-have-completed': 'May have completed', completed: 'Completed' });
  else {
    add('Archive read', partial.archiveRead, READ);
    add('Destination', partial.destination, { unchanged: 'Unchanged', 'root-created': 'Folder created', 'may-be-partial': 'May be incomplete', retained: 'Retained', removed: 'Removed' });
    add('Archive cleanup', partial.cleanup, { 'not-started': 'Not started', running: 'Running', completed: 'Completed', failed: 'Failed' });
    add('Project validation', partial.projectValidation, READ);
    add('Project open', partial.projectOpen, { 'not-started': 'Not started', running: 'Running', fulfilled: 'Finished', rejected: 'Failed' });
  }
  add('Workspace', partial.workspaceIdentity, { unchanged: 'Unchanged', 'may-have-changed': 'May have changed', retained: 'Retained at settlement' });
  add('Opened project', partial.openedProject, { unchanged: 'Unchanged', 'may-have-opened': 'May have opened', retained: 'Retained at settlement' });
  add('Audio controller', partial.audioController, { unchanged: 'Unchanged', 'may-have-synchronized': 'May have synchronized', synchronized: 'Synchronized at settlement' });
  const entries = record(partial.entries);
  const hasCounts = unpack && [entries.discovered, entries.fileWritesStarted, entries.filesWritten, entries.directoriesCreated].every(value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
  const opened = Array.isArray(output.opened) && output.opened.every(nonempty) ? output.opened : [];
  return <div className="job-result-details job-opening-result" role="note" aria-label="Project opening result">
    <div className="job-opening-source"><strong>Requested source</strong><code>{String(request.path)}</code></div>
    {rows.length > 0 && <dl className="job-measurements job-opening-effects">{rows.map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl>}
    {hasCounts && <p className="job-extraction-counts">{String(entries.filesWritten)} completed file writes of {String(entries.fileWritesStarted)} started · {String(entries.directoriesCreated)} directories created · {String(entries.discovered)} entries discovered</p>}
    {opened.length > 0 && <div className="job-opened-projects"><strong>Returned project IDs</strong><ul>{opened.map((id, index) => <li key={index}><code>{id}</code></li>)}</ul></div>}
  </div>;
}
