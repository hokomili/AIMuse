import { Fragment } from 'react';
import type { AsyncJob } from '@aimuse/core';

function record(value: unknown): Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function nonempty(value: unknown): value is string { return typeof value === 'string' && value.trim().length > 0; }

export function PluginJobDetails({ job }: { job: AsyncJob }) {
  const result = record(job.result); const request = record(result.request); const partial = record(result.partial); const output = record(result.output);
  if (job.kind !== 'plugin-host' || request.action !== 'instantiate' || !nonempty(request.projectId) || request.projectId !== job.projectId || !nonempty(request.trackId) || !nonempty(request.pluginId)) return null;
  const rows: Array<[string, string]> = [];
  const add = (label: string, value: unknown, descriptions: Record<string, string>) => { if (typeof value === 'string' && Object.hasOwn(descriptions, value)) rows.push([label, descriptions[value]]); };
  add('Project transaction', partial.projectTransaction, { 'not-started': 'Not started', 'may-have-committed': 'May have committed', 'not-committed': 'Not committed', committed: 'Committed' });
  add('Device', partial.device, { unchanged: 'Unchanged', 'may-have-been-added': 'May have been added', retained: 'Retained at settlement' });
  const returnedDevice = output.status === 'committed' && nonempty(output.deviceId) ? output.deviceId : undefined;
  return <div className="job-result-details job-plugin-result" role="note" aria-label="Descriptor device result">
    <dl className="job-measurements job-plugin-subject" aria-label="Requested descriptor target"><dt>Project</dt><dd><code>{request.projectId}</code></dd><dt>Track</dt><dd><code>{request.trackId}</code></dd><dt>Plug-in ID</dt><dd><code>{request.pluginId}</code></dd></dl>
    {rows.length > 0 && <dl className="job-measurements job-plugin-effects">{rows.map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl>}
    {returnedDevice && <div className="job-returned-device"><strong>Returned device ID</strong><code>{returnedDevice}</code></div>}
  </div>;
}
