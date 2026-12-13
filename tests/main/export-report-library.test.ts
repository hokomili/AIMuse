import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readlink, symlink, writeFile } from 'node:fs/promises';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createId, entityBase, HUMAN_ACTOR, nowIso, type Actor, type AsyncJob } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { ExportManager } from '../../src/main/export-manager';
import { ProjectService } from '../../src/main/project-service';
import { RecoveryJournal } from '../../src/main/journal';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { EngineRuntime } from '../../src/main/engine-runtime';
import { encodeFloat32Wav } from '../../src/main/wav';
import * as persistence from '../../src/main/persistence';
import type { ExportRequest } from '../../src/common/contracts';
import type { RetainedExportReport, RetainedExportReportLibraryDocument, RetainedExportReportResponse } from '../../src/common/export-reports';
type Store = InstanceType<typeof import('../../src/main/export-report-library').ExportReportLibrary>;
type Good = Extract<RetainedExportReportResponse, { ok: true }>;
const common = Object.values(import.meta.glob('../../src/common/export-reports.ts', { eager: true }))[0] as typeof import('../../src/common/export-reports') | undefined;
const service = Object.values(import.meta.glob('../../src/main/export-report-library.ts', { eager: true }))[0] as typeof import('../../src/main/export-report-library') | undefined;
const originalWrite = persistence.atomicWriteFile, max = Number.MAX_SAFE_INTEGER, filename = 'export-reports.json';
function gate() { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve; }); return { promise, release }; }
type Fixture = { projects: ProjectService; audio: AudioEngineController; authority: AuthorityManager; exports: ExportManager; ids: string[] };

describe('explicit profile-owned settled export report retention', () => {
  const evidence = process.env.AIMUSE_EXPORT_REPORT_EVIDENCE_DIR, labels: { index: number; title: string; root: string }[] = [];
  let serial = 0, seedSerial: number, root: string, profileA: string, profileB: string, paths: string[], observations: unknown[];
  let writes: MockInstance<typeof persistence.atomicWriteFile>, starts: ReturnType<typeof vi.spyOn>[], releases: (() => void)[], fixtures: Fixture[], reports: Map<string, unknown>;
  beforeEach(async () => {
    root = evidence ? join(evidence, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-export-reports-'));
    await mkdir(root, { recursive: true }); profileA = join(root, 'profileA'); profileB = join(root, 'profileB');
    paths = [join(root, 'retained-input.bin'), join(profileA, filename), join(profileB, filename)]; observations = []; seedSerial = 0; starts = []; releases = []; fixtures = []; reports = new Map();
    await writeFile(paths[0], Uint8Array.from([0, 17, 23, 255])); writes = vi.spyOn(persistence, 'atomicWriteFile');
  });
  afterEach(async () => {
    try {
      for (const release of releases) release();
      for (const fixture of fixtures) {
        fixture.projects.cancelPendingApprovals();
        for (const id of fixture.ids) {
          const job = fixture.projects.getJob(id);
          if (job && !['completed', 'failed', 'cancelled'].includes(job.status)) fixture.exports.cancel(id);
        }
        for (let i = 0; i < 500 && fixture.ids.some(id => fixture.exports.captureSettledExportReport?.(id) === undefined); i++) await new Promise(resolve => setTimeout(resolve, 2));
        observations.push({ finalFixtureJobs: fixture.projects.listJobs(), finalFixtureProjects: fixture.projects.getProjects(), qualification: 'After explicit assertion observations, fixture finally releases any started gates and cancels remaining new jobs/approvals to settle owned work; no output deletion.' });
      }
      for (const spy of starts) expect(spy).not.toHaveBeenCalled();
      const states: unknown[] = [], subjects: { path: string; bytes: number; sha256: string }[] = [];
      for (const path of [...new Set(paths)]) {
        let info;
        try { info = await lstat(path); } catch (cause) { if ((cause as NodeJS.ErrnoException).code === 'ENOENT') { states.push({ path, exists: false }); continue; } throw cause; }
        if (info.isSymbolicLink()) { states.push({ path, kind: 'symbolic-link', target: await readlink(path) }); continue; }
        if (!info.isFile()) { states.push({ path, kind: 'directory-or-nonfile' }); continue; }
        const b = await readFile(path), meta = { path, bytes: b.length, sha256: createHash('sha256').update(b).digest('hex') }; states.push(meta); subjects.push(meta);
      }
      const dataPath = join(root, 'input-and-result.json'), effectsPath = join(root, 'effects.json');
      await writeFile(dataPath, JSON.stringify({ observations, states }, null, 2) + '\n');
      await writeFile(effectsPath, JSON.stringify({ noNativeStart: true, writes: writes.mock.calls.map(([path, data]) => { const bytes = typeof data === 'string' ? Buffer.from(data) : Buffer.from(data); return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), utf8: bytes.toString('utf8') }; }) }, null, 2) + '\n');
      for (const path of [dataPath, effectsPath]) { const b = await readFile(path); subjects.push({ path, bytes: b.length, sha256: createHash('sha256').update(b).digest('hex') }); }
      await writeFile(join(root, 'subjects.json'), JSON.stringify({ title: expect.getState().currentTestName, noNativeStart: true, subjects }, null, 2) + '\n');
      if (evidence) { labels.push({ index: labels.length, title: expect.getState().currentTestName!, root }); await writeFile(join(evidence, 'case-index.json'), JSON.stringify({ cases: labels }, null, 2) + '\n'); }
    } finally { vi.restoreAllMocks(); }
  });
  function report(executionId = 'recorded-execution'): RetainedExportReport {
    return { executionId, exportKind: 'master', format: 'wav', projectId: 'recorded-project', source: { name: 'Recorded <img src=x> &🙂 project', revision: 17 }, owner: { id: 'recorded-agent', name: 'Recorded agent', kind: 'agent' }, status: 'completed', createdAt: '2026-01-01T01:02:03.000Z', updatedAt: '2026-01-01T01:02:04.000Z', message: 'Historical output; not reverified.', requestedLocation: join(root, 'inert-requested.wav'), destination: join(root, 'inert-output.wav'), warnings: ['Full repeated warning', 'Full repeated warning', 'Literal <img src=x> &🙂 warning'], fallbackReport: 'Complete first fallback\nComplete second fallback' };
  }
  function make(profile = profileA, capture = (id: string) => reports.get(id)): Store { expect(typeof service?.ExportReportLibrary).toBe('function'); return new service!.ExportReportLibrary(profile, capture); }
  function good(value: RetainedExportReportResponse): Good { expect(value.ok).toBe(true); if (!value.ok) throw new Error(value.message); return value; }
  async function send(store: Store, request: unknown) { const literal = structuredClone(request), result = await store.manage(request); observations.push({ request: literal, result: structuredClone(result) }); return result; }
  async function read(store: Store) { return good(await send(store, { action: 'read' })); }
  async function keep(store: Store, value = report()) { reports.set(value.executionId, value); const before = await read(store); return good(await send(store, { action: 'keep', expectedCapture: before.capture, jobId: value.executionId })); }
  function document(): RetainedExportReportLibraryDocument { expect(typeof common?.emptyRetainedExportReportLibrary).toBe('function'); return common!.emptyRetainedExportReportLibrary(); }
  function entry(index = 0, value = report('execution-' + index)) { return { id: 'record-' + index, keptAt: '2026-02-01T00:00:00.000Z', report: value }; }
  async function seed(value: RetainedExportReportLibraryDocument | Buffer, profile = profileA) {
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value, null, 2) + '\n'), retained = join(root, 'seed-input-' + seedSerial++ + '.bin');
    paths.push(retained); await writeFile(retained, bytes, { flag: 'wx' }); await mkdir(profile, { recursive: true }); await writeFile(join(profile, filename), bytes);
    observations.push({ seed: { profile, retained, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') } }); return bytes;
  }
  async function fixture(): Promise<Fixture> {
    const audio = new AudioEngineController(), projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio }), authority = new AuthorityManager(), exports = new ExportManager(projects, audio, authority);
    starts.push(vi.spyOn(audio, 'start')); const value = { projects, audio, authority, exports, ids: [] as string[] }; fixtures.push(value);
    await projects.create({ kind: 'song', name: 'Actual captured export project' });
    const id = projects.getActiveProjectId()!, hash = createHash('sha256').update(id).digest('hex'); paths.push(join(root, 'recovery', hash + '.jsonl'), join(root, 'traces', hash + '.jsonl')); return value;
  }
  function start(value: Fixture, request: Omit<ExportRequest, 'projectId'>, actor: Actor = HUMAN_ACTOR) {
    const launched = value.exports.start({ projectId: value.projects.getActiveProjectId()!, ...request }, actor); value.ids.push(launched.jobId); return launched.jobId;
  }
  async function settled(value: Fixture, id: string): Promise<RetainedExportReport> {
    await expect.poll(() => value.exports.captureSettledExportReport(id), { timeout: 5000 }).toBeDefined();
    const result = common!.validateRetainedExportReport(value.exports.captureSettledExportReport(id)); observations.push({ settledReport: result, currentJob: value.projects.getJob(id) }); return result;
  }
  async function status(value: Fixture, id: string, expected: AsyncJob['status']) { await expect.poll(() => value.projects.getJob(id)?.status).toBe(expected); return value.projects.getJob(id)!; }
  function held() { const value = gate(); releases.push(value.release); return value; }
  const pcm = () => encodeFloat32Wav([Float32Array.from({ length: 12000 }, (_, i) => 0.2 * Math.sin(i * 0.04)), Float32Array.from({ length: 12000 }, (_, i) => -0.1 * Math.sin(i * 0.04))], 48000);
  function output(name: string) { const path = join(root, name); paths.push(path); return path; }

  it('[668 baseline] exposes strict descriptive retained-report validation', () => { const value = document(); value.entries = [entry()]; expect(common!.validateRetainedExportReportLibrary(value)).toEqual(value); });
  it('[668 baseline] provides lazy profile storage without creating a file on absent read', async () => { const store = make(), initial = await read(store); expect(initial.library.entries).toEqual([]); expect(initial.library.revision).toBe(0); expect(writes).not.toHaveBeenCalled(); await expect(lstat(join(profileA, filename))).rejects.toMatchObject({ code: 'ENOENT' }); });
  it('[668 baseline] exposes the main-owned export settlement capture boundary', () => { expect(typeof ExportManager.prototype.captureSettledExportReport).toBe('function'); });

  it('[668] keeps complete immutable diagnostic values across library restart and isolates another profile', async () => {
    const value = report(), first = await keep(make(), value), saved = first.library.entries[0];
    expect(saved.report).toEqual(value); expect(saved.keptAt).not.toBe(value.updatedAt); expect(saved.id).toBeTruthy(); expect(first.library.revision).toBe(1);
    reports.clear(); expect((await read(make())).library).toEqual(first.library); expect((await read(make(profileB))).library.entries).toEqual([]);
    expect(JSON.parse(await readFile(join(profileA, filename), 'utf8'))).toEqual(first.library);
  });
  it('[668] makes simultaneous repeated Keep idempotent without overwriting keptAt or requiring a fresh no-op capture', async () => {
    const store = make(), before = await read(store), value = report(); reports.set(value.executionId, value);
    const request = { action: 'keep', expectedCapture: before.capture, jobId: value.executionId }, results = await Promise.all([send(store, request), send(store, request)]);
    const one = good(results[0]), two = good(results[1]); expect(one.changed).toBe(true); expect(two.changed).toBe(false); expect(two.entryId).toBe(one.entryId); expect(two.library).toEqual(one.library); expect(writes).toHaveBeenCalledTimes(1);
    const bytes = await readFile(join(profileA, filename)); expect(good(await send(store, request)).changed).toBe(false); expect(await readFile(join(profileA, filename))).toEqual(bytes); expect(writes).toHaveBeenCalledTimes(1);
  });
  it('[668] rejects conflicting content for an already kept execution without replacing the immutable record', async () => {
    const store = make(), first = await keep(store), bytes = await readFile(join(profileA, filename)); reports.set('recorded-execution', { ...report(), message: 'Changed producer contents' });
    expect(await send(store, { action: 'keep', expectedCapture: first.capture, jobId: 'recorded-execution' })).toMatchObject({ ok: false, code: 'conflict' }); expect(await readFile(join(profileA, filename))).toEqual(bytes); expect((await read(store)).library).toEqual(first.library);
  });
  it('[668] serializes distinct old-capture Keep requests and permits an explicit fresh second Keep', async () => {
    const store = make(), before = await read(store); for (const id of ['first', 'second']) reports.set(id, report(id));
    const results = await Promise.all(['first', 'second'].map(jobId => send(store, { action: 'keep', expectedCapture: before.capture, jobId })));
    expect(results[0].ok).toBe(true); expect(results[1]).toMatchObject({ ok: false, code: 'conflict' }); const current = await read(store); expect(current.library.entries.map(value => value.report.executionId)).toEqual(['first']);
    const next = good(await send(store, { action: 'keep', expectedCapture: current.capture, jobId: 'second' })); expect(next.library.entries.map(value => value.report.executionId)).toEqual(['first', 'second']);
  });
  it('[668] binds mutations to all raw stored bytes including same-revision whitespace changes', async () => {
    const store = make(), first = await keep(store), raw = await readFile(join(profileA, filename)); await seed(Buffer.concat([raw, Buffer.from('\n')]));
    expect(await send(store, { action: 'delete', expectedCapture: first.capture, id: first.entryId })).toMatchObject({ ok: false, code: 'conflict' }); const current = await read(store); expect(current.library).toEqual(first.library); expect(current.capture).not.toBe(first.capture);
    expect(good(await send(store, { action: 'delete', expectedCapture: current.capture, id: first.entryId })).library.entries).toEqual([]);
  });
  it('[668] captures queued caller identity and returns detached record values without retaining mutable provider references', async () => {
    const store = make(), before = await read(store), value = report(); reports.set(value.executionId, value);
    const request = { action: 'keep', expectedCapture: before.capture, jobId: value.executionId }, pending = send(store, request); request.jobId = 'different-caller';
    const first = good(await pending); value.warnings!.push('Later provider mutation'); first.library.entries[0].report.warnings!.push('Later response mutation');
    expect((await read(store)).library.entries[0].report.warnings).toEqual(['Full repeated warning', 'Full repeated warning', 'Literal <img src=x> &🙂 warning']);
  });
  it('[668] detaches a validated snapshot before an awaited atomic write can observe later provider mutation', async () => {
    const store = make(), before = await read(store), value = report(), entered = held(), release = held(); reports.set(value.executionId, value);
    writes.mockImplementationOnce(async (path, data, validate) => { entered.release(); await release.promise; return originalWrite(path, data, validate); });
    const pending = send(store, { action: 'keep', expectedCapture: before.capture, jobId: value.executionId }); await entered.promise; value.message = 'Changed during write'; value.warnings!.push('Changed during write'); release.release();
    const saved = good(await pending).library.entries[0].report; expect(saved.message).toBe('Historical output; not reverified.'); expect(saved.warnings).toHaveLength(3);
  });
  it('[668] deletes only the current explicit retained record while preserving other records and inert output bytes', async () => {
    const store = make(), first = await keep(store, report('one')), second = await keep(store, report('two')), kept = second.library.entries[1];
    const inert = output('inert-output.wav'), original = Buffer.from('ORIGINAL OUTPUT BYTES'); await writeFile(inert, original);
    expect(await send(store, { action: 'delete', expectedCapture: second.capture, id: 'missing' })).toMatchObject({ ok: false, code: 'conflict' });
    const removed = good(await send(store, { action: 'delete', expectedCapture: second.capture, id: first.entryId })); expect(removed.library.entries).toEqual([kept]); expect(await readFile(inert)).toEqual(original); expect(reports.size).toBe(2);
    expect(await send(store, { action: 'delete', expectedCapture: removed.capture, id: first.entryId })).toMatchObject({ ok: false, code: 'conflict' });
  });
  it('[668] reads historical locations as inert text without opening or probing the recorded output path', async () => {
    const value = report(); value.destination = output('a-nonexistent-historical-file'); const doc = document(); doc.entries = [entry(0, value)]; await seed(doc);
    const opened = vi.spyOn(fs, 'open'), inspected = vi.spyOn(fs, 'lstat'); syncBuiltinESMExports();
    try {
      expect((await read(make())).library.entries[0].report).toEqual(value);
      expect(opened.mock.calls.map(call => call[0])).toEqual([join(profileA, filename)]); expect(inspected.mock.calls.map(call => call[0])).toEqual([join(profileA, filename)]);
    } finally { opened.mockRestore(); inspected.mockRestore(); syncBuiltinESMExports(); }
  });
  it('[668] admits exactly128 records then fails clearly without silent eviction or rewritten diagnostics', async () => {
    const doc = document(); doc.entries = Array.from({ length: 127 }, (_, index) => entry(index)); doc.revision = 127; await seed(doc);
    const store = make(), full = await keep(store, report('last')); expect(full.library.entries).toHaveLength(128); expect(full.library.entries.slice(0,127)).toEqual(doc.entries); const bytes = await readFile(join(profileA, filename));
    reports.set('too-many', report('too-many')); expect(await send(store, { action: 'keep', expectedCapture: full.capture, jobId: 'too-many' })).toMatchObject({ ok: false, code: 'capacity' }); expect(await readFile(join(profileA, filename))).toEqual(bytes);
  });
  it('[668] accepts the complete inclusive one-MiB report and rejects one-byte oversize without truncating values', async () => {
    const value = report(); value.message = ''; const base = Buffer.byteLength(JSON.stringify(common!.validateRetainedExportReport(value))); value.message = 'A'.repeat(1_048_576 - base); expect(Buffer.byteLength(JSON.stringify(value))).toBe(1_048_576);
    const store = make(), first = await keep(store, value), bytes = await readFile(join(profileA, filename)); expect(first.library.entries[0].report.message).toHaveLength(value.message.length);
    const larger = { ...report('larger'), message: '' }, extraBase = Buffer.byteLength(JSON.stringify(larger)); larger.message = 'B'.repeat(1_048_577 - extraBase); reports.set(larger.executionId, larger);
    expect(await send(store, { action: 'keep', expectedCapture: first.capture, jobId: larger.executionId })).toMatchObject({ ok: false, code: 'capacity' }); expect(await readFile(join(profileA, filename))).toEqual(bytes); expect(larger.message.length).toBe(1_048_577 - extraBase);
  });
  it('[668] enforces the total library byte limit without evicting otherwise valid complete reports', async () => {
    const doc = document();
    for (let index = 0; index < 7; index++) { const value = report('full-' + index); value.message = ''; const base = Buffer.byteLength(JSON.stringify(value)); value.message = 'X'.repeat(1_048_576 - base); doc.entries.push(entry(index, value)); }
    await seed(doc); const store = make(), before = await read(store), bytes = await readFile(join(profileA, filename)), next = report('full-next'); next.message = ''; const base = Buffer.byteLength(JSON.stringify(next)); next.message = 'Y'.repeat(1_048_576 - base); reports.set(next.executionId, next);
    expect(Buffer.byteLength(JSON.stringify({ ...before.library, revision: before.library.revision + 1, entries: [...before.library.entries, entry(8,next)] }, null, 2) + '\n')).toBeGreaterThan(8_388_608);
    expect(await send(store, { action: 'keep', expectedCapture: before.capture, jobId: next.executionId })).toMatchObject({ ok: false, code: 'capacity' }); expect((await readFile(join(profileA, filename))).equals(bytes)).toBe(true);
  });
  it('[668] accepts the inclusive eight-MiB stored file and preserves a larger file on refusal', async () => {
    const raw = Buffer.from(JSON.stringify(document())), exact = Buffer.concat([raw, Buffer.alloc(8_388_608 - raw.length, 0x20)]); await seed(exact); expect((await read(make())).library.entries).toEqual([]);
    const larger = Buffer.concat([exact, Buffer.from(' ')]); await seed(larger); expect(await send(make(), { action: 'read' })).toMatchObject({ ok: false, code: 'unavailable' }); expect((await readFile(join(profileA, filename))).equals(larger)).toBe(true); expect(writes).not.toHaveBeenCalled();
  });
  it.each(['invalid JSON', 'future version', 'foreign field', 'duplicate record', 'duplicate execution', 'unsafe revision', 'malformed report', 'nested authority'] as const)('[668] preserves %s bytes rather than resetting or partially loading records', async fault => {
    const doc = document(); doc.entries = [entry()]; let bytes: Buffer;
    if (fault === 'invalid JSON') bytes = Buffer.from('PRIVATE UNSUPPORTED REPORT DATA');
    else { const raw = doc as unknown as Record<string,unknown>; if (fault === 'future version') raw.version = 2; else if (fault === 'foreign field') raw.approval = 'PRIVATE AUTHORITY'; else if (fault === 'duplicate record') doc.entries.push({ ...entry(1), id: doc.entries[0].id }); else if (fault === 'duplicate execution') doc.entries.push(entry(1,report('execution-0'))); else if (fault === 'unsafe revision') raw.revision = max + 1; else if (fault === 'malformed report') (doc.entries[0].report as unknown as Record<string,unknown>).status = 'running'; else (doc.entries[0].report.owner as unknown as Record<string,unknown>).token = 'PRIVATE AUTHORITY'; bytes = Buffer.from(JSON.stringify(doc)); }
    await seed(bytes); for (const request of [{ action: 'read' }, { action: 'delete', expectedCapture: '0'.repeat(64), id: 'record-0' }]) { const result = await send(make(),request); expect(result).toMatchObject({ ok: false, code: 'unavailable' }); expect(JSON.stringify(result)).not.toContain('PRIVATE'); }
    expect(await readFile(join(profileA,filename))).toEqual(bytes); expect(writes).not.toHaveBeenCalled();
  });
  it('[668] preserves invalid UTF8 stored bytes without accepting replacement text', async () => {
    const raw = Buffer.from(JSON.stringify(document())), bytes = Buffer.concat([raw.subarray(0,raw.length-1),Buffer.from([0xff]),raw.subarray(raw.length-1)]); await seed(bytes);
    expect(await send(make(),{action:'read'})).toMatchObject({ok:false,code:'unavailable'}); expect(await readFile(join(profileA,filename))).toEqual(bytes);
  });
  it.skipIf(process.platform === 'win32')('[668] refuses a symbolic-link profile store without reading or replacing its target', async () => {
    const other = output('retained-link-target.json'), bytes = Buffer.from(JSON.stringify(document())); await writeFile(other,bytes); await mkdir(profileA,{recursive:true}); await symlink(other,join(profileA,filename));
    const store = make(); expect(await send(store,{action:'read'})).toMatchObject({ok:false,code:'unavailable'}); expect(await send(store,{action:'keep',jobId:'unknown',expectedCapture:'0'.repeat(64)})).toMatchObject({ok:false,code:'unavailable'}); expect((await lstat(join(profileA,filename))).isSymbolicLink()).toBe(true); expect(await readFile(other)).toEqual(bytes);
  });
  it('[668] refuses a nonregular profile store without removing it', async () => { await mkdir(join(profileA,filename),{recursive:true}); expect(await send(make(),{action:'read'})).toMatchObject({ok:false,code:'unavailable'}); expect((await lstat(join(profileA,filename))).isDirectory()).toBe(true); });
  it.each(['write','staging verification'] as const)('[668] preserves the previous library after a real atomic %s failure and allows a deliberate retry', async fault => {
    const store = make(), first = await keep(store), bytes = await readFile(join(profileA,filename)); reports.set('second',report('second'));
    writes.mockImplementationOnce((path,data,validate)=>originalWrite(path,data,validate,{write:async file=>{ if(fault==='write')throw new Error('PRIVATE WRITE FAILURE'); await file.writeFile('different stage bytes'); }}));
    const request={action:'keep',expectedCapture:first.capture,jobId:'second'}, failed=await send(store,request); expect(failed).toMatchObject({ok:false,code:'unavailable'}); expect(JSON.stringify(failed)).not.toContain('PRIVATE'); expect(await readFile(join(profileA,filename))).toEqual(bytes);
    expect(good(await send(store,request)).library.entries).toHaveLength(2);
  });
  it('[668] reports post-rename directory-sync failure as unconfirmed rather than claiming durable retention or retrying', async () => {
    const store=make(), before=await read(store), value=report(); reports.set(value.executionId,value);
    writes.mockImplementationOnce((path,data,validate)=>originalWrite(path,data,validate,{syncDirectory:async()=>{throw new Error('PRIVATE SYNC FAILURE');}}));
    const request={action:'keep',expectedCapture:before.capture,jobId:value.executionId}, result=await send(store,request); expect(result).toMatchObject({ok:false,code:'unconfirmed'}); expect(JSON.stringify(result)).not.toContain('PRIVATE');
    const current=await read(store); expect(current.library.entries[0].report).toEqual(value); const count=writes.mock.calls.length; expect(good(await send(store,request)).changed).toBe(false); expect(writes.mock.calls).toHaveLength(count);
  });
  it('[668] keeps read-only and idempotent access at MAX while refusing a further library edit', async () => {
    const doc=document(); doc.revision=max-1; await seed(doc); const store=make(), first=await keep(store); expect(first.library.revision).toBe(max); const bytes=await readFile(join(profileA,filename));
    expect(good(await send(store,{action:'keep',expectedCapture:first.capture,jobId:'recorded-execution'})).changed).toBe(false);
    expect(await send(store,{action:'delete',expectedCapture:first.capture,id:first.entryId})).toMatchObject({ok:false,code:'capacity'}); expect(await readFile(join(profileA,filename))).toEqual(bytes);
  });
  it.each([
    {action:'keep',expectedCapture:'0'.repeat(64),jobId:'known',report:{approval:'PRIVATE'}},
    {action:'keep',expectedCapture:'0'.repeat(64),jobId:'known',path:'PRIVATE'},
    {action:'replace',expectedCapture:'0'.repeat(64),id:'known'},
    {action:'delete',expectedCapture:'bad',id:'known'},
    {action:'read',authority:'PRIVATE'},
  ])('[668] rejects unsupported request fields or controls %j before a storage write',async request=>{
    const result=await send(make(),request); expect(result).toMatchObject({ok:false,code:'invalid'}); expect(JSON.stringify(result)).not.toContain('PRIVATE'); expect(writes).not.toHaveBeenCalled(); await expect(lstat(join(profileA,filename))).rejects.toMatchObject({code:'ENOENT'});
  });

  it('[668] retains an actual settled MIDI export without changing project history or its live result', async () => {
    const f=await fixture(), path=output('actual-midi.mid'), before=f.projects.getActiveProject()!, id=start(f,{kind:'midi',destination:path}), captured=await settled(f,id), job=f.projects.getJob(id)!, store=make(profileA,jobId=>f.exports.captureSettledExportReport(jobId)), empty=await read(store);
    expect(captured).toMatchObject({executionId:id,exportKind:'midi',projectId:before.id,source:{name:before.name,revision:before.revision},status:'completed',owner:{id:HUMAN_ACTOR.id,kind:'human'},destination:path});
    const kept=good(await send(store,{action:'keep',expectedCapture:empty.capture,jobId:id})); expect(kept.library.entries[0].report).toEqual(captured); expect(f.projects.getProject(before.id)).toEqual(before); expect(f.projects.getJob(id)).toEqual(job); expect((await readFile(path)).subarray(0,4).toString()).toBe('MThd');
  });
  it('[668] preserves complete real master measurements cue omissions marker records and warnings in a settled snapshot', async () => {
    const f=await fixture(), project=f.projects.getActiveProject()!, markers=[
      {...entityBase('marker'),name:'Start é',tick:0,color:'#123456',kind:'cue' as const},
      {...entityBase('marker'),name:'Ranged cue',tick:50,endTick:80,color:'#123456',kind:'cue' as const},
      {...entityBase('marker'),name:'Literal <img src=x> &🙂 cue',tick:100,color:'#123456',kind:'cue' as const},
    ];
    expect(await f.projects.apply({id:createId('tx'),clientOperationId:createId('marker-fixture'),projectId:project.id,actor:HUMAN_ACTOR,label:'Owned cue fixture',createdAt:nowIso(),operations:markers.map(marker=>({kind:'marker.add' as const,marker})),checkpointPolicy:'none'},HUMAN_ACTOR)).toMatchObject({status:'committed'});
    vi.spyOn(f.audio,'render').mockImplementation(async(_project,destination)=>{await writeFile(destination,pcm());return{destination,durationSamples:12000,warnings:['Complete render warning','Complete render warning']};});
    const path=output('actual-master.wav'), id=start(f,{kind:'master',format:'wav',destination:path,startTick:0,endTick:480,includeCues:true}), snapshot=await settled(f,id), actual=f.projects.getJob(id)!.result as Record<string,unknown>;
    expect(snapshot.loudness).toEqual(actual.loudness); expect(snapshot.cueMetadata).toEqual(actual.cueMetadata); expect(snapshot.warnings).toEqual(actual.warnings); expect(snapshot.cueMetadata!.cuePoints).toHaveLength(2); expect(snapshot.cueMetadata!.cueOmissions).toHaveLength(1); expect(snapshot.cueMetadata!.cuePoints[1]).toHaveProperty('labelOmission'); expect(snapshot.warnings!.slice(0,2)).toEqual(['Complete render warning','Complete render warning']);
    const store=make(profileA,jobId=>f.exports.captureSettledExportReport(jobId)), initial=await read(store); expect(good(await send(store,{action:'keep',expectedCapture:initial.capture,jobId:id})).library.entries[0].report).toEqual(snapshot);
  });
  it.each(['success','failure'] as const)('[668] refuses cancelled master Keep while late %s output work is outstanding then freezes final effects',async outcome=>{
    const f=await fixture(), entered=held(), release=held(), path=output('late-master.wav'), original=f.projects.getActiveProject()!;
    vi.spyOn(f.audio,'render').mockImplementation(async(_project,destination)=>{entered.release();await release.promise;if(outcome==='failure'){await writeFile(destination,'RETAIN PARTIAL OUTPUT');throw new Error('Controlled late rendering failure');}await writeFile(destination,pcm());return{destination,durationSamples:12000,warnings:['Final late warning']};});
    const id=start(f,{kind:'master',format:'wav',destination:path}); await entered.promise; f.exports.cancel(id);
    expect(f.projects.getJob(id)).toMatchObject({status:'cancelled',cancellable:false,result:{partial:{output:'may-be-partial'}}}); expect(f.exports.captureSettledExportReport(id)).toBeUndefined();
    const store=make(profileA,jobId=>f.exports.captureSettledExportReport(jobId)), initial=await read(store); expect(await send(store,{action:'keep',expectedCapture:initial.capture,jobId:id})).toMatchObject({ok:false,code:'not-ready'}); await expect(lstat(join(profileA,filename))).rejects.toMatchObject({code:'ENOENT'});
    release.release(); const snapshot=await settled(f,id); expect(snapshot.status).toBe('cancelled'); expect(snapshot.source).toEqual({name:original.name,revision:original.revision}); expect(snapshot.partial!.output).toBe(outcome==='success'?'retained':'may-be-partial');
    if(outcome==='success')expect(snapshot.warnings).toContain('Final late warning'); else expect(await readFile(path,'utf8')).toBe('RETAIN PARTIAL OUTPUT');
    expect(good(await send(store,{action:'keep',expectedCapture:initial.capture,jobId:id})).library.entries[0].report).toEqual(snapshot);
  });
  it('[668] withholds capture inside a terminal job publication until the producer finally has settled',async()=>{
    const f=await fixture(), seen:unknown[]=[]; f.projects.on('event',event=>{if(event.type==='job'&&event.job.status==='completed')seen.push(f.exports.captureSettledExportReport(event.job.id));});
    const id=start(f,{kind:'midi',destination:output('terminal-publication.mid')}); await settled(f,id); expect(seen).toEqual([undefined]);
  });
  it('[668] reserves scheduled initial execution through reentrant queued-publication cancellation',async()=>{
    const f=await fixture(), seen:unknown[]=[]; f.projects.on('event',event=>{if(event.type==='job'&&event.job.status==='queued'){f.exports.cancel(event.job.id);seen.push(f.exports.captureSettledExportReport(event.job.id));}});
    const path=output('cancelled-before-entry.mid'), id=start(f,{kind:'midi',destination:path}); expect(seen).toEqual([undefined]); expect(f.exports.captureSettledExportReport(id)).toBeUndefined();
    const snapshot=await settled(f,id); expect(snapshot).toMatchObject({status:'cancelled',partial:{output:'unchanged',project:'unchanged'}}); expect(snapshot.source).toBeUndefined(); await expect(lstat(path)).rejects.toMatchObject({code:'ENOENT'});
  });
  it.each(['deny','expire'] as const)('[668] settles %s approval without retaining grants decisions or invented source metadata',async decision=>{
    const f=await fixture(), actor:Actor={id:'reported-agent',kind:'agent',name:'Recorded approved actor',color:'#123456'};
    vi.spyOn(f.authority,'file').mockResolvedValue({allowed:false,approvalKind:'file-write',reason:'Explicit review required'});
    const path=output('unapproved.mid'), id=start(f,{kind:'midi',destination:path},actor), waiting=await status(f,id,'waiting-for-user'); expect(f.exports.captureSettledExportReport(id)).toBeUndefined();
    const clock=decision==='expire'?vi.spyOn(Date,'now').mockReturnValue(Date.parse(waiting.approval!.expiresAt)):undefined;
    try{
      f.projects.resolveJob(id,decision==='deny'?'deny':'allow-once'); expect(f.exports.captureSettledExportReport(id)).toBeUndefined(); const snapshot=await settled(f,id);
      expect(snapshot.status).toBe('cancelled'); expect(snapshot.source).toBeUndefined(); expect(snapshot.owner).toEqual({id:actor.id,name:actor.name,kind:'agent'}); if(decision==='expire')expect(snapshot.error).toMatchObject({code:'approval-expired',retryable:false});
      const raw=JSON.stringify(snapshot); for(const forbidden of ['approvalDecision','approvalKind','expiresAt','allow-once','color'])expect(raw).not.toContain(forbidden); await expect(lstat(path)).rejects.toMatchObject({code:'ENOENT'});
    }finally{clock?.mockRestore();}
  });
  it('[668] covers an approval continuation and preserves recorded agent attribution without old-session authority',async()=>{
    const f=await fixture(), actor:Actor={id:'immutable-agent',kind:'agent',name:'Original actor',color:'#123456'}; (actor as unknown as Record<string,unknown>).token='PRIVATE TOKEN';
    vi.spyOn(f.authority,'file').mockResolvedValue({allowed:false,approvalKind:'file-write',reason:'Review'}); const path=output('approved-midi.mid'), id=start(f,{kind:'midi',destination:path},actor);
    actor.name='Changed actor after start'; await status(f,id,'waiting-for-user'); f.projects.resolveJob(id,'allow-once'); expect(f.exports.captureSettledExportReport(id)).toBeUndefined(); const snapshot=await settled(f,id);
    expect(snapshot.owner).toEqual({id:'immutable-agent',name:'Original actor',kind:'agent'}); const store=make(profileA,jobId=>f.exports.captureSettledExportReport(jobId)), initial=await read(store), saved=good(await send(store,{action:'keep',expectedCapture:initial.capture,jobId:id})); expect(saved.library.entries[0].report).toEqual(snapshot);
    const raw=await readFile(join(profileA,filename),'utf8'); for(const forbidden of ['PRIVATE TOKEN','approval','grant','color'])expect(raw).not.toContain(forbidden); expect((await readFile(path)).subarray(0,4).toString()).toBe('MThd');
  });
  it('[668] blocks capture during synchronous cancellation of a queued approval continuation before its handler enters',async()=>{
    const f=await fixture(), actor:Actor={id:'continuation-agent',kind:'agent',name:'Continuation actor',color:'#123456'}; let sawWaiting=false; const seen:unknown[]=[];
    vi.spyOn(f.authority,'file').mockResolvedValue({allowed:false,approvalKind:'file-write',reason:'Review'}); f.projects.on('event',event=>{if(event.type!=='job')return;if(event.job.status==='waiting-for-user')sawWaiting=true;else if(sawWaiting&&event.job.status==='queued'){f.exports.cancel(event.job.id);seen.push(f.exports.captureSettledExportReport(event.job.id));}});
    const path=output('cancelled-continuation.mid'), id=start(f,{kind:'midi',destination:path},actor); await status(f,id,'waiting-for-user'); f.projects.resolveJob(id,'allow-once'); expect(seen).toEqual([undefined]); expect(f.exports.captureSettledExportReport(id)).toBeUndefined(); expect((await settled(f,id)).status).toBe('cancelled'); await expect(lstat(path)).rejects.toMatchObject({code:'ENOENT'});
  });
  it('[668] waits for an in-flight portable-pack project save before freezing its final uncertain cancellation report',async()=>{
    const f=await fixture(), current=f.projects.getActiveProject()!, entered=held(), release=held(); vi.spyOn(f.projects,'getProject').mockReturnValue({...current,projectPath:join(root,'controlled-pack-source'),dirty:true});
    vi.spyOn(f.projects,'save').mockImplementationOnce(async()=>{entered.release();await release.promise;throw new Error('Controlled pack save rejection after cancellation');});
    const path=output('controlled-pack.aimusepack'), id=start(f,{kind:'pack',destination:path}); await entered.promise; f.exports.cancel(id); expect(f.exports.captureSettledExportReport(id)).toBeUndefined();
    const store=make(profileA,jobId=>f.exports.captureSettledExportReport(jobId)), before=await read(store); expect(await send(store,{action:'keep',expectedCapture:before.capture,jobId:id})).toMatchObject({ok:false,code:'not-ready'}); release.release();
    const snapshot=await settled(f,id); expect(snapshot).toMatchObject({status:'cancelled',partial:{output:'may-be-partial',project:'save-may-have-completed'}}); expect(snapshot.error).toBeUndefined(); expect(good(await send(store,{action:'keep',expectedCapture:before.capture,jobId:id})).library.entries[0].report).toEqual(snapshot);
    observations.push({qualification:'Actual ExportManager pack awaiting an explicitly controlled ProjectService.save rejection and controlled project-path/dirty observation; no real pack save/archive or native acceptance claimed.'});
  });
  it('[668] refuses unknown jobs and a forged terminal status while actual producer execution remains in flight',async()=>{
    const f=await fixture(), entered=held(), release=held(), path=output('forced-status.wav'); vi.spyOn(f.audio,'render').mockImplementation(async(_project,destination)=>{entered.release();await release.promise;await writeFile(destination,pcm());return{destination,durationSamples:12000,warnings:[]};});
    const id=start(f,{kind:'master',destination:path}); await entered.promise; const live=f.projects.getJob(id)!; f.projects.upsertJob({...live,status:'completed',progress:1,cancellable:false}); expect(f.exports.captureSettledExportReport(id)).toBeUndefined();
    f.projects.upsertJob({...live,id:'foreign-terminal-job',status:'completed',progress:1,cancellable:false}); expect(f.exports.captureSettledExportReport('foreign-terminal-job')).toBeUndefined();
    const store=make(profileA,jobId=>f.exports.captureSettledExportReport(jobId)), before=await read(store); for(const jobId of [id,'foreign-terminal-job','missing'])expect(await send(store,{action:'keep',expectedCapture:before.capture,jobId})).toMatchObject({ok:false,code:'not-ready'});
    release.release(); expect((await settled(f,id)).status).toBe('completed');
  });
  it('[668] keeps a detached settled snapshot rather than refreshing a changed project job or output path',async()=>{
    const f=await fixture(), path=output('frozen-midi.mid'), id=start(f,{kind:'midi',destination:path}), snapshot=await settled(f,id), caller=f.exports.captureSettledExportReport(id) as RetainedExportReport; caller.message='Caller mutation'; caller.warnings?.push('Caller warning');
    const originalJob=f.projects.getJob(id)!; f.projects.upsertJob({...originalJob,message:'Later unrelated job mutation',result:{destination:'different-path',warnings:['Later unrelated value']}}); const query=vi.spyOn(f.projects,'getProject').mockReturnValue({...f.projects.getActiveProject()!,name:'Later current project',revision:999}); query.mockClear();
    const store=make(profileA,jobId=>f.exports.captureSettledExportReport(jobId)), before=await read(store), first=good(await send(store,{action:'keep',expectedCapture:before.capture,jobId:id})); expect(first.library.entries[0].report).toEqual(snapshot); expect(query).not.toHaveBeenCalled(); expect(f.projects.getJob(id)!.message).toBe('Later unrelated job mutation'); expect((await readFile(path)).subarray(0,4).toString()).toBe('MThd');
  });
  it('[668] detaches request and actor inputs before awaited execution and binds the real result to those recorded values',async()=>{
    const f=await fixture(), path=output('detached-original.wav'), different=output('changed-caller.mid'), request:ExportRequest={projectId:f.projects.getActiveProjectId()!,kind:'master',format:'wav',destination:path}, actor:Actor={...HUMAN_ACTOR,name:'Original human'};
    const render=vi.spyOn(f.audio,'render').mockImplementation(async(_project,destination)=>{await writeFile(destination,pcm());return{destination,durationSamples:12000,warnings:[]};}); const {jobId:id}=f.exports.start(request,actor); f.ids.push(id); request.kind='midi';request.destination=different;actor.name='Changed human';
    const snapshot=await settled(f,id); expect(snapshot).toMatchObject({exportKind:'master',requestedLocation:path,destination:path,owner:{name:'Original human'}}); expect(render).toHaveBeenCalledTimes(1); await expect(lstat(different)).rejects.toMatchObject({code:'ENOENT'});
  });
  it('[668] drops arbitrary outer job result controls and refuses malformed nested measurements without altering a successful export',async()=>{
    const f=await fixture(), original=f.projects.upsertJob.bind(f.projects); let nested=false;
    vi.spyOn(f.projects,'upsertJob').mockImplementation(job=>{if(job.status==='completed')original({...job,result:{...(job.result as Record<string,unknown>),approval:{token:'PRIVATE OUTER'},...(nested?{loudness:{token:'PRIVATE NESTED'}}:{})}});else original(job);});
    const firstId=start(f,{kind:'midi',destination:output('outer-private.mid')}), snapshot=await settled(f,firstId); expect(JSON.stringify(snapshot)).not.toContain('PRIVATE'); expect(f.projects.getJob(firstId)!.status).toBe('completed');
    nested=true; const id=start(f,{kind:'midi',destination:output('unsupported-measurement.mid')}); await status(f,id,'completed'); await expect.poll(()=>f.exports.captureSettledExportReport(id)).toBeDefined(); const store=make(profileA,jobId=>f.exports.captureSettledExportReport(jobId)), before=await read(store), result=await send(store,{action:'keep',expectedCapture:before.capture,jobId:id});
    expect(result).toMatchObject({ok:false,code:'capacity'}); expect(JSON.stringify(result)).not.toContain('PRIVATE'); expect(f.projects.getJob(id)!.status).toBe('completed'); await expect(lstat(join(profileA,filename))).rejects.toMatchObject({code:'ENOENT'});
  });
  it('[668] wires lazy profile retention through the actual runtime without restoring live jobs or starting audio MCP',async()=>{
    const options={userDataPath:profileB,profileId:'B'.repeat(64),appVersion:'isolated-report-fixture',mode:'headless' as const}, runtime=new EngineRuntime(options); starts.push(vi.spyOn(runtime.audio,'start'),vi.spyOn(runtime.mcp,'start')); expect(writes).not.toHaveBeenCalled();
    expect((await read(runtime.exportReports)).library.entries).toEqual([]); await expect(lstat(join(profileB,filename))).rejects.toMatchObject({code:'ENOENT'});
    await runtime.projects.create({kind:'song',name:'Runtime report owner'}); const project=runtime.projects.getActiveProject()!, hash=createHash('sha256').update(project.id).digest('hex'); paths.push(join(profileB,'recovery',hash+'.jsonl'),join(profileB,'traces',hash+'.jsonl'));
    const value:Fixture={projects:runtime.projects,audio:runtime.audio,authority:runtime.authority,exports:runtime.exports,ids:[]}; fixtures.push(value); const id=start(value,{kind:'midi',destination:output('runtime-midi.mid')}), snapshot=await settled(value,id), before=runtime.projects.snapshot(), initial=await read(runtime.exportReports);
    expect(good(await send(runtime.exportReports,{action:'keep',expectedCapture:initial.capture,jobId:id})).library.entries[0].report).toEqual(snapshot); expect(runtime.projects.snapshot()).toEqual(before); await expect(lstat(join(profileA,filename))).rejects.toMatchObject({code:'ENOENT'});
    const restarted=new EngineRuntime(options); starts.push(vi.spyOn(restarted.audio,'start'),vi.spyOn(restarted.mcp,'start')); expect(restarted.projects.listJobs()).toEqual([]); expect((await read(restarted.exportReports)).library.entries[0].report).toEqual(snapshot); expect(restarted.exports.captureSettledExportReport(id)).toBeUndefined();
  });
});
