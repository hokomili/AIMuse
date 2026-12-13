import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { atomicWriteFile } from './persistence';
import { emptyRetainedExportReportLibrary, MAX_RETAINED_EXPORT_LIBRARY_BYTES, MAX_RETAINED_EXPORT_REPORTS, parseRetainedExportReportRequest, validateRetainedExportReport, validateRetainedExportReportLibrary, type RetainedExportReport, type RetainedExportReportLibraryDocument, type RetainedExportReportRequest, type RetainedExportReportResponse } from '../common/export-reports';

export const EXPORT_REPORT_LIBRARY_FILENAME = 'export-reports.json';
type FailureCode = Extract<RetainedExportReportResponse, { ok: false }>['code'];
class ReportFailure extends Error { constructor(readonly code: FailureCode, message: string) { super(message); } }
interface State { library: RetainedExportReportLibraryDocument; capture: string; bytes?: Buffer }
function capture(bytes?: Buffer): string { return createHash('sha256').update(bytes ? 'present\0' : 'missing\0').update(bytes ?? Buffer.alloc(0)).digest('hex'); }
function parseBytes(bytes: Buffer): RetainedExportReportLibraryDocument {
  if (bytes.length > MAX_RETAINED_EXPORT_LIBRARY_BYTES) throw new Error('Retained report library size is unsupported.');
  return validateRetainedExportReportLibrary(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
}
const unavailable = () => new ReportFailure('unavailable', 'The stored export report library is unavailable, malformed or unsupported. Its bytes have not been reset. Use a compatible AIMuse version before changing it.');

/** Deliberate human retention only. Recorded paths/identities are never used for IO or authority. */
export class ExportReportLibrary {
  private readonly path: string;
  private queue: Promise<void> = Promise.resolve();
  constructor(userDataPath: string, private readonly captureSettledReport: (jobId: string) => unknown | undefined) { this.path = join(userDataPath, EXPORT_REPORT_LIBRARY_FILENAME); }
  manage(value: unknown): Promise<RetainedExportReportResponse> {
    let request: RetainedExportReportRequest;
    try { request = parseRetainedExportReportRequest(value); }
    catch { return Promise.resolve({ ok: false, code: 'invalid', message: 'Choose a valid retained-report action and current library capture. No report content or paths can be supplied to Keep.' }); }
    const result = this.queue.then(async (): Promise<RetainedExportReportResponse> => {
      try { return await this.dispatch(request); }
      catch (cause) { return cause instanceof ReportFailure ? { ok: false, code: cause.code, message: cause.message } : { ok: false, code: 'unavailable', message: 'The retained-report request could not be confirmed. Stored bytes and the live export outcome have not been reset. Reload before retrying.' }; }
    });
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }
  private async readState(): Promise<State> {
    try {
      let initial;
      try { initial = await lstat(this.path); }
      catch (cause) { if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return { library: emptyRetainedExportReportLibrary(), capture: capture() }; throw cause; }
      if (!initial.isFile() || initial.isSymbolicLink() || !Number.isSafeInteger(initial.size) || initial.size > MAX_RETAINED_EXPORT_LIBRARY_BYTES) throw unavailable();
      const file = await open(this.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      let bytes: Buffer;
      try {
        const first = await file.stat();
        if (!first.isFile() || first.dev !== initial.dev || first.ino !== initial.ino || first.size !== initial.size) throw unavailable();
        const buffer = Buffer.alloc(first.size + 1); let count = 0;
        while (count < buffer.length) { const result = await file.read(buffer, count, buffer.length - count, count); if (!result.bytesRead) break; count += result.bytesRead; }
        const last = await file.stat();
        if (count !== first.size || last.size !== first.size || last.mtimeMs !== first.mtimeMs || last.ctimeMs !== first.ctimeMs) throw unavailable();
        bytes = buffer.subarray(0, count);
      } finally { await file.close(); }
      return { library: parseBytes(bytes), capture: capture(bytes), bytes };
    } catch { throw unavailable(); }
  }
  private response(state: State, changed: boolean, entryId?: string): RetainedExportReportResponse { return { ok: true, library: structuredClone(state.library), capture: state.capture, changed, ...(entryId ? { entryId } : {}) }; }
  private async dispatch(request: RetainedExportReportRequest): Promise<RetainedExportReportResponse> {
    const before = await this.readState();
    if (request.action === 'read') return this.response(before, false);
    const library = structuredClone(before.library); let entryId: string;
    if (request.action === 'keep') {
      const candidate = this.captureSettledReport(request.jobId);
      if (candidate === undefined) throw new ReportFailure('not-ready', 'This export has no fully settled report available in this runtime. Wait for all export work and final reporting to finish, then choose Keep again.');
      let report: RetainedExportReport;
      try { report = validateRetainedExportReport(candidate); }
      catch { throw new ReportFailure('capacity', 'The complete export report cannot be retained within the supported report format or size bounds. Its diagnostic values and live export outcome have not been truncated or changed.'); }
      if (report.executionId !== request.jobId) throw new ReportFailure('conflict', 'The settled export identity does not match this Keep request. No report was retained.');
      const existing = library.entries.find(entry => entry.report.executionId === report.executionId);
      if (existing) {
        if (JSON.stringify(existing.report) !== JSON.stringify(report)) throw new ReportFailure('conflict', 'A different snapshot is already kept for this export execution. Retained reports cannot be overwritten.');
        return this.response(before, false, existing.id);
      }
      if (request.expectedCapture !== before.capture) throw new ReportFailure('conflict', 'The retained-report library changed. Reload it before keeping another report.');
      if (library.entries.length >= MAX_RETAINED_EXPORT_REPORTS) throw new ReportFailure('capacity', 'The profile library holds at most 128 retained export reports. Explicitly delete a record before keeping another; nothing was evicted.');
      entryId = 'export_report_' + randomUUID(); library.entries.push({ id: entryId, keptAt: new Date().toISOString(), report: structuredClone(report) });
    } else {
      if (request.expectedCapture !== before.capture) throw new ReportFailure('conflict', 'The retained-report library changed. Reload it before deleting a record.');
      const index = library.entries.findIndex(entry => entry.id === request.id);
      if (index < 0) throw new ReportFailure('conflict', 'That retained record is no longer current. Reload the library before deleting another record.');
      entryId = library.entries[index].id; library.entries.splice(index, 1);
    }
    if (!Number.isSafeInteger(library.revision + 1)) throw new ReportFailure('capacity', 'This retained-report library reached its edit limit. Existing records remain readable.');
    library.revision++;
    const checked = validateRetainedExportReportLibrary(library), bytes = Buffer.from(JSON.stringify(checked, null, 2) + '\n');
    if (bytes.length > MAX_RETAINED_EXPORT_LIBRARY_BYTES) throw new ReportFailure('capacity', 'The profile report library exceeds its storage limit. No report was truncated or evicted.');
    const after: State = { library: checked, capture: capture(bytes), bytes };
    try { await atomicWriteFile(this.path, bytes, candidate => { parseBytes(candidate); }); }
    catch {
      let observed: State;
      try { observed = await this.readState(); }
      catch { throw new ReportFailure('unconfirmed', 'The report-library update could not be confirmed. Stored bytes have not been reset. Reload before another action; the live export outcome is unchanged.'); }
      if (observed.bytes?.equals(bytes)) throw new ReportFailure('unconfirmed', 'The record update reached storage, but durable retention was not confirmed. Reload to inspect the library before another action; no automatic retry was made.');
      if (observed.capture === before.capture) throw new ReportFailure('unavailable', 'The report-library update was not saved. Previous stored bytes and the live export outcome are unchanged. Retry after storage is available.');
      throw new ReportFailure('unconfirmed', 'The library changed while its update could not be confirmed. Its bytes have not been reset. Reload before another action.');
    }
    return this.response(after, true, entryId);
  }
}
