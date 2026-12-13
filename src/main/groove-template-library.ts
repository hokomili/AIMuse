import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { atomicWriteFile } from './persistence';
import { emptyGrooveTemplateLibrary, MAX_GROOVE_TEMPLATE_BYTES, MAX_GROOVE_TEMPLATES, parseGrooveTemplateRequest, validateGrooveTemplateLibrary, type GrooveTemplateLibraryDocument, type GrooveTemplateRequest, type GrooveTemplateResponse } from '../common/groove-templates';

export const GROOVE_TEMPLATE_LIBRARY_FILENAME = 'groove-templates.json';
type FailureCode = Extract<GrooveTemplateResponse, { ok: false }>['code'];
class LibraryFailure extends Error { constructor(readonly code: FailureCode, message: string) { super(message); } }
interface State { library: GrooveTemplateLibraryDocument; capture: string; bytes?: Buffer }
function capture(bytes?: Buffer): string { return createHash('sha256').update(bytes ? 'present\0' : 'missing\0').update(bytes ?? Buffer.alloc(0)).digest('hex'); }
function parseBytes(bytes: Buffer): GrooveTemplateLibraryDocument {
  if (bytes.length > MAX_GROOVE_TEMPLATE_BYTES) throw new Error('Library size is unsupported.');
  return validateGrooveTemplateLibrary(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
}
const unavailable = () => new LibraryFailure('unavailable', 'The stored Groove template library is unavailable, malformed or unsupported. Its bytes have not been reset. Retry the library with a compatible AIMuse version.');

/** One runtime/profile owns the queue. No project or musical authority enters this store. */
export class GrooveTemplateLibrary {
  private readonly path: string;
  private queue: Promise<void> = Promise.resolve();
  constructor(userDataPath: string) { this.path = join(userDataPath, GROOVE_TEMPLATE_LIBRARY_FILENAME); }
  manage(value: unknown): Promise<GrooveTemplateResponse> {
    let request: GrooveTemplateRequest;
    try { request = parseGrooveTemplateRequest(value); }
    catch { return Promise.resolve({ ok: false, code: 'invalid', message: 'Choose a valid Groove template action, name and complete timing settings. Refresh the library before retrying a changed entry.' }); }
    const result = this.queue.then(async (): Promise<GrooveTemplateResponse> => {
      try { return await this.dispatch(request); }
      catch (cause) { return cause instanceof LibraryFailure ? { ok: false, code: cause.code, message: cause.message } : { ok: false, code: 'unavailable', message: 'The Groove template library could not be updated. Its stored bytes have not been reset. Reload before retrying.' }; }
    });
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }
  private async readState(): Promise<State> {
    try {
      let initial;
      try { initial = await lstat(this.path); }
      catch (cause) { if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return { library: emptyGrooveTemplateLibrary(), capture: capture() }; throw cause; }
      if (!initial.isFile() || initial.isSymbolicLink() || !Number.isSafeInteger(initial.size) || initial.size > MAX_GROOVE_TEMPLATE_BYTES) throw unavailable();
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
  private response(state: State, changed: boolean, entryId?: string, warning?: string): GrooveTemplateResponse {
    return { ok: true, library: structuredClone(state.library), capture: state.capture, changed, ...(entryId ? { entryId } : {}), ...(warning ? { warning } : {}) };
  }
  private async dispatch(request: GrooveTemplateRequest): Promise<GrooveTemplateResponse> {
    const before = await this.readState();
    if (request.action === 'read') return this.response(before, false);
    if (request.expectedCapture !== before.capture) throw new LibraryFailure('conflict', 'The Groove template library changed. Reload it before saving another change.');
    const library = structuredClone(before.library); let entryId: string | undefined;
    if (request.action === 'save-as') {
      if (library.entries.some(entry => entry.name === request.name)) throw new LibraryFailure('conflict', 'A template with that name already exists. Select it and use explicit Replace, or choose another name.');
      if (library.entries.length >= MAX_GROOVE_TEMPLATES) throw new LibraryFailure('capacity', 'The profile library holds at most 128 Groove templates. Delete an entry before saving another.');
      if (!Number.isSafeInteger(library.revision + 1)) throw new LibraryFailure('capacity', 'This profile library reached its edit limit. Read-only loading remains available.');
      entryId = 'groove_' + randomUUID(); library.entries.push({ id: entryId, revision: 0, name: request.name, settings: structuredClone(request.settings) });
    } else {
      const index = library.entries.findIndex(entry => entry.id === request.id), entry = library.entries[index];
      if (!entry || entry.revision !== request.expectedRevision) throw new LibraryFailure('conflict', 'That Groove template changed or was removed. Reload the library before retrying.');
      entryId = entry.id;
      if (request.action === 'delete') library.entries.splice(index, 1);
      else {
        if (request.action === 'rename' && library.entries.some(other => other.id !== entry.id && other.name === request.name)) throw new LibraryFailure('conflict', 'A template with that name already exists. Choose another name.');
        const unchanged = request.action === 'rename' ? entry.name === request.name : JSON.stringify(entry.settings) === JSON.stringify(request.settings);
        if (unchanged) return this.response(before, false, entryId);
        if (!Number.isSafeInteger(entry.revision + 1)) throw new LibraryFailure('capacity', 'That template reached its edit limit. Save its settings under a new name.');
        if (request.action === 'rename') entry.name = request.name; else entry.settings = structuredClone(request.settings);
        entry.revision += 1;
      }
    }
    if (!Number.isSafeInteger(library.revision + 1)) throw new LibraryFailure('capacity', 'This profile library reached its edit limit. Read-only loading remains available.');
    library.revision += 1;
    const checked = validateGrooveTemplateLibrary(library), bytes = Buffer.from(JSON.stringify(checked, null, 2) + '\n');
    if (bytes.length > MAX_GROOVE_TEMPLATE_BYTES) throw new LibraryFailure('capacity', 'The profile Groove template library exceeds its storage limit.');
    const after: State = { library: checked, capture: capture(bytes), bytes };
    try { await atomicWriteFile(this.path, bytes, candidate => { parseBytes(candidate); }); }
    catch {
      let observed: State;
      try { observed = await this.readState(); }
      catch { throw new LibraryFailure('unavailable', 'The library save could not be confirmed. Stored bytes have not been reset. Reload before making another change.'); }
      if (observed.bytes?.equals(bytes)) return this.response(observed, true, entryId, 'The library change reached storage, but storage durability could not be confirmed. Reload the library before making another change.');
      if (observed.capture === before.capture) throw new LibraryFailure('unavailable', 'The Groove template library was not saved. Its previous bytes are unchanged. Retry after storage is available.');
      throw new LibraryFailure('unavailable', 'The library changed while a save could not be confirmed. Its stored bytes have not been reset. Reload before making another change.');
    }
    return this.response(after, true, entryId);
  }
}
