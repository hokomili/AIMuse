import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { AsyncJob } from '@aimuse/core';
import { MAX_RETAINED_EXPORT_REPORTS, validateRetainedExportReportLibrary, type RetainedExportReportEntry, type RetainedExportReportLibraryDocument, type RetainedExportReportRequest, type RetainedExportReportResponse } from '../common/export-reports';
import { RetainedExportReportDetails } from './RetainedExportReportDetails';

type Snapshot = { library: RetainedExportReportLibraryDocument; capture: string };
type Deletion = { entry: RetainedExportReportEntry; capture: string; view: number };
type Props = { jobs: AsyncJob[]; children(renderKeep: (job: AsyncJob, busy?: boolean) => ReactNode): ReactNode };
const eligible = (job: AsyncJob) => job.id.startsWith('export-') && ['render', 'pack'].includes(job.kind) && ['completed', 'failed', 'cancelled'].includes(job.status);
const frame = (job: AsyncJob) => JSON.stringify([job.id, job.ownerActorId, job.projectId, job.kind, job.createdAt]);
const keyboard = (event: KeyboardEvent<HTMLElement>) => {
  event.stopPropagation();
  if ((event.key === 'Enter' || event.key === ' ') && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.repeat && event.target instanceof HTMLButtonElement)) event.preventDefault();
};

/** Owns profile controls only; live job actions remain with their existing owner. */
export function RetainedExportReports({ jobs, children }: Props) {
  const [open, setOpen] = useState(false), [snapshot, setSnapshot] = useState<Snapshot>(), [selectedId, setSelectedId] = useState('');
  const [pending, setPending] = useState(false), [needsReload, setNeedsReload] = useState(false), [message, setMessage] = useState(''), [deletion, setDeletion] = useState<Deletion>();
  const mounted = useRef(true), request = useRef<object | undefined>(undefined), data = useRef<Snapshot | undefined>(undefined), selected = useRef(''), reload = useRef(false), view = useRef(0), latestJobs = useRef(jobs);
  const reloadButton = useRef<HTMLButtonElement>(null), deleteButton = useRef<HTMLButtonElement>(null), renderedView = view.current;
  latestJobs.current = jobs;
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; request.current = undefined; }; }, []);
  const blocked = () => !mounted.current || Boolean(request.current);
  const owns = (owner: object) => mounted.current && request.current === owner;
  const currentJob = (job: AsyncJob) => latestJobs.current.find(value => value.id === job.id && frame(value) === frame(job) && eligible(value));
  const allowedCapacity = (state: Snapshot | undefined, jobId: string) => !state || Boolean(state.library.entries.some(entry => entry.report.executionId === jobId)) || state.library.entries.length < MAX_RETAINED_EXPORT_REPORTS && Number.isSafeInteger(state.library.revision + 1);
  const accept = (next: Snapshot) => {
    data.current = next; setSnapshot(next); view.current++; setDeletion(undefined);
    if (!next.library.entries.some(entry => entry.id === selected.current)) { selected.current = ''; setSelectedId(''); }
  };
  const begin = (text: string) => {
    if (blocked()) return undefined;
    const owner = {}; request.current = owner; setPending(true); setDeletion(undefined); setMessage(text); return owner;
  };
  const finish = (owner: object) => { if (request.current === owner) { request.current = undefined; if (mounted.current) setPending(false); } };
  const failed = (result: Extract<RetainedExportReportResponse, { ok: false }>) => {
    if (['conflict', 'unavailable', 'unconfirmed', 'invalid'].includes(result.code)) { reload.current = true; setNeedsReload(true); }
    setMessage(result.message + (reload.current ? ' Reload history before another library action.' : ''));
  };
  const unconfirmed = () => {
    reload.current = true; setNeedsReload(true);
    setMessage('The report request was not confirmed. The library may contain an update. Reload history before another action. Live export results are unchanged.');
  };
  const call = async (packet: RetainedExportReportRequest) => {
    const result = await window.aimuse.manageExportReports(structuredClone(packet));
    if (!result || typeof result !== 'object' || typeof result.ok !== 'boolean') throw new Error('Unavailable report response.');
    if (!result.ok) {
      if (!['invalid', 'conflict', 'capacity', 'not-ready', 'unavailable', 'unconfirmed'].includes(result.code) || typeof result.message !== 'string' || result.message.length > 1000) throw new Error('Unavailable report response.');
      return result;
    }
    if (typeof result.capture !== 'string' || !/^[a-f0-9]{64}$/.test(result.capture) || typeof result.changed !== 'boolean') throw new Error('Unavailable report response.');
    const library = validateRetainedExportReportLibrary(result.library);
    if (packet.action === 'read' && result.changed) throw new Error('Unavailable report response.');
    if (packet.action === 'keep' && (typeof result.entryId !== 'string' || !library.entries.some(entry => entry.id === result.entryId && entry.report.executionId === packet.jobId))) throw new Error('Unavailable report response.');
    if (packet.action === 'delete' && (!result.changed || result.entryId !== packet.id || library.entries.some(entry => entry.id === packet.id))) throw new Error('Unavailable report response.');
    return { ...result, library };
  };
  const readInto = async (owner: object): Promise<Snapshot | undefined> => {
    const result = await call({ action: 'read' }); if (!owns(owner)) return undefined;
    if (!result.ok) { failed(result); return undefined; }
    const next = { library: result.library, capture: result.capture }; accept(next); reload.current = false; setNeedsReload(false); return next;
  };
  const read = async () => {
    const owner = begin('Reading profile report history…'); if (!owner) return;
    try { if (await readInto(owner)) setMessage('Profile history loaded. Choose a record to inspect; no job or file is opened.'); }
    catch { if (owns(owner)) unconfirmed(); }
    finally { finish(owner); }
  };
  const keep = async (job: AsyncJob, busy: boolean) => {
    if (blocked() || reload.current || busy || !currentJob(job)) return;
    if (!allowedCapacity(data.current, job.id)) { setMessage('This history reached its record or edit limit. Existing records remain readable; no report was evicted.'); return; }
    const owner = begin('Keeping the fully settled export report…'); if (!owner) return;
    try {
      const state = data.current ?? await readInto(owner); if (!state || !owns(owner)) return;
      if (!currentJob(job)) { setMessage('That live export is no longer current. Review its current job before choosing Keep again.'); return; }
      if (!allowedCapacity(state, job.id)) { setMessage('This history reached its record or edit limit. Explicitly delete a record if possible before keeping another. Nothing was evicted.'); return; }
      const result = await call({ action: 'keep', expectedCapture: state.capture, jobId: job.id }); if (!owns(owner)) return;
      if (!result.ok) { failed(result); return; }
      accept({ library: result.library, capture: result.capture });
      setMessage(result.changed ? 'The settled export report was kept in this profile. Open history and choose its record to inspect it.' : 'This exact settled report was already kept. Its existing record and retention time are unchanged.');
    } catch { if (owns(owner)) unconfirmed(); }
    finally { finish(owner); }
  };
  const choose = (id: string) => {
    if (blocked() || reload.current || !data.current) return;
    selected.current = id; view.current++; setSelectedId(id); setDeletion(undefined); setMessage('');
  };
  const beginDelete = () => {
    const state = data.current;
    if (blocked() || reload.current || view.current !== renderedView || !state || !Number.isSafeInteger(state.library.revision + 1)) return;
    const entry = state.library.entries.find(value => value.id === selected.current); if (!entry) return;
    setDeletion({ entry: structuredClone(entry), capture: state.capture, view: view.current }); setMessage('');
  };
  const remove = async (value: Deletion) => {
    const state = data.current;
    if (blocked() || reload.current) return;
    if (!state || value.view !== view.current || state.capture !== value.capture || selected.current !== value.entry.id || !state.library.entries.some(entry => entry.id === value.entry.id) || !Number.isSafeInteger(state.library.revision + 1)) { setDeletion(undefined); setMessage('History selection changed. Review the current record and choose Delete again.'); return; }
    const owner = begin('Deleting this retained record only…'); if (!owner) return;
    reloadButton.current?.focus({ preventScroll: true });
    try {
      const result = await call({ action: 'delete', expectedCapture: value.capture, id: value.entry.id }); if (!owns(owner)) return;
      if (!result.ok) { failed(result); return; }
      accept({ library: result.library, capture: result.capture }); setMessage('The retained record was deleted. Output files, live jobs, project history and audit evidence were not deleted.');
    } catch { if (owns(owner)) unconfirmed(); }
    finally { finish(owner); }
  };
  const renderKeep = (job: AsyncJob, busy = false) => eligible(job) ? <div className="keep-export-report"><button type="button" aria-label={'Keep export report ' + job.id} aria-disabled={pending || needsReload || busy || !allowedCapacity(snapshot, job.id)} onKeyDown={keyboard} onClick={() => { void keep(job, busy); }}>Keep settled report</button><small>Only an explicit Keep survives restart. AIMuse checks that all export work has settled.</small></div> : null;
  const entry = snapshot?.library.entries.find(value => value.id === selectedId), writable = Boolean(snapshot && Number.isSafeInteger(snapshot.library.revision + 1)), ready = Boolean(snapshot && !needsReload);
  return <>
    <section className="retained-export-reports" aria-label="Profile export report history" onKeyDown={keyboard}>
      <div className="retained-report-actions"><button type="button" aria-label={open ? 'Close retained export history' : 'Open retained export history'} aria-expanded={open} aria-disabled={pending} onClick={() => { if (blocked()) return; setDeletion(undefined); setOpen(!open); if (!open) void read(); }}>Kept export reports {open ? '▴' : '▾'}</button><button ref={reloadButton} type="button" aria-label="Reload retained export history" aria-disabled={pending} onClick={() => { void read(); }}>Reload history</button></div>
      <p>Only reports you deliberately Keep are saved in this AIMuse profile. Historical reports do not restore jobs, projects or approvals.</p>
      {open && <div className="retained-report-body">
        <label>Kept report<select aria-label="Retained export report" value={selectedId} disabled={pending || !ready} onChange={event => choose(event.target.value)}><option value="">Choose a retained report…</option>{snapshot?.library.entries.slice().reverse().map(value => <option key={value.id} value={value.id}>{value.report.executionId} · {value.report.source?.name ?? value.report.projectId} · {value.report.exportKind} · {value.report.status} · {value.keptAt}</option>)}</select></label>
        {snapshot && !snapshot.library.entries.length && <p>No retained export reports in this profile.</p>}
        {snapshot && snapshot.library.entries.length >= MAX_RETAINED_EXPORT_REPORTS && <p>History is full. Explicit record deletion can make room; nothing is automatically evicted.</p>}
        {snapshot && !writable && <p>History reached its edit limit. Existing records remain readable.</p>}
        {needsReload && snapshot && <p role="note">Previously loaded historical data is shown. Reload is required before another library action.</p>}
        {entry && <>
          <RetainedExportReportDetails key={entry.id} entry={entry} />
          <button ref={deleteButton} type="button" aria-label="Delete retained export record" aria-disabled={pending || !ready || !writable} onClick={beginDelete}>Delete this retained record…</button>
        </>}
        {deletion && <div className="retained-report-confirm" role="group" aria-label="Confirm retained record deletion">
          <p>Delete only this retained report record? Output files, live jobs, project history and audit evidence stay intact.</p>
          <dl className="retained-report-values"><dt>Record</dt><dd>{deletion.entry.id}</dd><dt>Execution</dt><dd>{deletion.entry.report.executionId}</dd><dt>Source</dt><dd>{deletion.entry.report.source?.name ?? 'Source name not recorded'}</dd><dt>Recorded result</dt><dd>{deletion.entry.report.status}</dd><dt>Kept</dt><dd>{deletion.entry.keptAt}</dd></dl>
          <div className="retained-report-actions"><button type="button" aria-label="Confirm delete retained export record" aria-disabled={pending || !ready || !writable} onClick={() => { void remove(deletion); }}>Delete record only</button><button type="button" aria-label="Keep retained export record" aria-disabled={pending} onClick={() => { if (blocked()) return; setDeletion(undefined); deleteButton.current?.focus({ preventScroll: true }); }}>Keep record</button></div>
        </div>}
      </div>}
      {message && <p role="status" aria-label="Export report history status">{message}</p>}
    </section>
    {children(renderKeep)}
  </>;
}
