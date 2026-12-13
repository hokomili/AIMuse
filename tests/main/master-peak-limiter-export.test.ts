import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MasterPeakLimiterJobDetails } from '../../src/renderer/MasterPeakLimiterDetails';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { lstat, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject, entityBase, HUMAN_ACTOR, type AIMuseProject, type Actor, type AsyncJob } from '@aimuse/core';
import type { ExportRequest } from '../../src/common/contracts';
import { validateRetainedExportReport, type RetainedExportReport, type RetainedExportReportResponse } from '../../src/common/export-reports';
import { ExportManager } from '../../src/main/export-manager';
import { ExportReportLibrary } from '../../src/main/export-report-library';
import type { ProjectService } from '../../src/main/project-service';
import type { AudioEngineController } from '../../src/main/audio-engine';
import type { AuthorityManager } from '../../src/main/authority-manager';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { estimateTruePeak } from '../../src/main/true-peak';
import { inspectWav } from '../../src/main/wav-inspection';
import * as persistence from '../../src/main/persistence';
const settings = { enabled: true as const, ceilingDbtp: -1 }, ceiling = 10 ** (-1 / 20);
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function gate() { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve; }); return { promise, release }; }
type Render = (subject: AIMuseProject, destination: string, startTick?: number, endTick?: number, trackIds?: string[], options?: unknown) => Promise<{ warnings: string[] }>;
type Good = Extract<RetainedExportReportResponse, { ok: true }>;
function good(value: RetainedExportReportResponse): Good { expect(value.ok).toBe(true); if (!value.ok) throw new Error(value.message); return value; }

describe('trusted-human optional master limiter export and report lifecycle', () => {
  const evidence = process.env.AIMUSE_LIMITER_EVIDENCE_DIR, cases: unknown[] = [];
  let serial = 0, root: string, observations: unknown[], paths: string[], releases: (() => void)[], managers: ExportManager[], jobs: Map<string, AsyncJob>, project: AIMuseProject;
  let render: ReturnType<typeof vi.fn<Render>>, nativeStart: ReturnType<typeof vi.fn>, fileAuthority: ReturnType<typeof vi.fn>;
  beforeEach(async () => {
    root = evidence ? join(evidence, 'export', 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-limiter-export-'));
    await mkdir(root, { recursive: true }); observations = []; paths = []; releases = []; managers = []; jobs = new Map(); project = createProject('song', 'Captured limiter export');
    project.settings.sampleRate = 48000; const master = Object.values(project.tracks).find(track => track.kind === 'master')!; master.gainDb = 12;
    nativeStart = vi.fn(); fileAuthority = vi.fn();
    const input = encodeFloat32Wav([Float32Array.from({ length: 12000 }, (_, n) => 0.3 * Math.sin(n * 0.1)), Float32Array.from({ length: 12000 }, (_, n) => -0.15 * Math.sin(n * 0.1))], 48000, false);
    const path = join(root, 'raw-render-input.wav'); await writeFile(path, input, { flag: 'wx' }); paths.push(path);
    render = vi.fn(async (_subject: AIMuseProject, destination: string, _start?: number, _end?: number, _tracks?: string[], _options?: unknown) => { void [_subject, _start, _end, _tracks, _options]; await writeFile(destination, input); return { warnings: ['Original complete render warning', 'Original complete render warning'] }; });
  });
  afterEach(async () => {
    try {
      for (const release of releases) release();
      for (const manager of managers) for (let attempt = 0; attempt < 500 && [...jobs.keys()].some(id => manager.captureSettledExportReport(id) === undefined); attempt++) await new Promise(resolve => setTimeout(resolve, 2));
      expect(nativeStart).not.toHaveBeenCalled();
      const subjects = [], absent = [];
      for (const path of [...new Set(paths)]) {
        try { const info = await lstat(path); expect(info.isFile()).toBe(true); const bytes = await readFile(path); subjects.push({ path, bytes: bytes.length, sha256: digest(bytes) }); }
        catch (cause) { if ((cause as NodeJS.ErrnoException).code === 'ENOENT') absent.push(path); else throw cause; }
      }
      const path = join(root, 'input-and-result.json'), bytes = Buffer.from(JSON.stringify({ observations, jobs: [...jobs.values()], project, renderCalls: render.mock.calls, nativeStartCalls: nativeStart.mock.calls, fileAuthorityCalls: fileAuthority.mock.calls, qualification: 'Actual ExportManager, WAV normalization and profile library; controlled synthetic render and in-memory cloned ProjectService/job interface. No native graph, journal, acoustic, IPC dialog or crash-durability acceptance.' }, null, 2) + '\n');
      await writeFile(path, bytes, { flag: 'wx' }); subjects.push({ path, bytes: bytes.length, sha256: digest(bytes) });
      const manifestPath = join(root, 'subjects.json'), manifest = Buffer.from(JSON.stringify({ title: expect.getState().currentTestName, subjects, absent }, null, 2) + '\n');
      await writeFile(manifestPath, manifest, { flag: 'wx' }); cases.push({ title: expect.getState().currentTestName, subjects: { path: manifestPath, bytes: manifest.length, sha256: digest(manifest) } });
      if (evidence) await writeFile(join(evidence, 'export', 'case-index.json'), JSON.stringify({ cases }, null, 2) + '\n');
    } finally { vi.restoreAllMocks(); }
  });
  function manager() {
    const service = Object.assign(new EventEmitter(), {
      getProject: (id: string) => id === project.id ? structuredClone(project) : undefined,
      upsertJob: (job: AsyncJob) => jobs.set(job.id, structuredClone(job)),
      getJob: (id: string) => jobs.get(id),
      cancelJob: (id: string) => { const job = jobs.get(id)!; const next = { ...job, status: 'cancelled' as const }; jobs.set(id, next); return next; },
    }) as unknown as ProjectService;
    const value = new ExportManager(service, { render, start: nativeStart } as unknown as AudioEngineController, { file: fileAuthority } as unknown as AuthorityManager);
    managers.push(value); return value;
  }
  function request(name: string, changes: Partial<ExportRequest> = {}): ExportRequest {
    const destination = join(root, name + '.wav'); paths.push(destination);
    return { projectId: project.id, kind: 'master', format: 'wav', destination, startTick: 0, endTick: 480, masterPeakLimiter: structuredClone(settings), ...changes };
  }
  async function settled(value: ExportManager, id: string): Promise<RetainedExportReport> {
    await expect.poll(() => value.captureSettledExportReport(id), { timeout: 5000 }).toBeDefined();
    const report = validateRetainedExportReport(value.captureSettledExportReport(id)); observations.push({ settled: report }); return report;
  }
  function held() { const value = gate(); releases.push(value.release); return value; }
  function library(value: ExportManager, name = 'profile') { const path = join(root, name, 'export-reports.json'); paths.push(path); return new ExportReportLibrary(join(root, name), id => value.captureSettledExportReport(id)); }
  async function keep(store: ExportReportLibrary, id: string) { const before = good(await store.manage({ action: 'read' })); return store.manage({ action: 'keep', jobId: id, expectedCapture: before.capture }); }
  it('[676 baseline] refuses limiter settings on non-WAV before job or output work', () => {
    const value = manager(), attempt = request('unsupported', { format: 'flac' });
    expect(() => value.start(attempt)).toThrow(/master WAV/); expect(jobs.size).toBe(0); expect(render).not.toHaveBeenCalled();
  });
  it('[676 baseline legacy] exports absent deterministic vector with complete old diagnostics', async () => {
    const value = manager(), attempt = request('legacy-export'); delete attempt.masterPeakLimiter;
    const id = value.start(attempt).jobId, report = await settled(value, id), bytes = await readFile(attempt.destination);
    observations.push({ legacyOutput: { wavSha256: digest(bytes), loudness: report.loudness, warnings: report.warnings } });
    expect(report).not.toHaveProperty('masterPeakLimiter'); expect(report.loudness).not.toHaveProperty('limiter'); expect(report.status).toBe('completed');
  });
  it('exports verified PCM with exact geometry/cues, immutable Main and complete warnings', async () => {
    const marker = { ...entityBase('marker'), name: 'At middle é', tick: 240, color: '#ff8800', kind: 'cue' as const };
    project.markers[marker.id] = marker; project.markerOrder.push(marker.id); const before = structuredClone(project), value = manager(), attempt = request('limited', { includeCues: true });
    const id = value.start(attempt).jobId, report = await settled(value, id), bytes = await readFile(attempt.destination), actual = decodeWav(bytes);
    expect(report.status).toBe('completed'); expect(report.masterPeakLimiter).toEqual(settings); expect(report.loudness?.limiter?.settings).toEqual(settings);
    expect([actual.frames, actual.sampleRate, actual.channels]).toEqual([12000, 48000, 2]); expect(estimateTruePeak(actual).amplitude).toBeLessThanOrEqual(ceiling);
    expect(inspectWav(bytes).sampleCues).toEqual([{ id: 2, frame: 6000, label: marker.name }]); expect(report.cueMetadata?.cuePoints[0].marker).toEqual(marker);
    expect(report.warnings?.slice(0, 2)).toEqual(['Original complete render warning', 'Original complete render warning']); expect(report.warnings?.some(warning => /fixed 4x/.test(warning))).toBe(true);
    expect(project).toEqual(before); expect(fileAuthority).not.toHaveBeenCalled(); expect(render.mock.calls[0][5]).toEqual({ skipMasterFader: true });
  });
  it('rejects inconsistent measurements in the live report using a single real completed export', async () => {
    const value = manager(), id = value.start(request('report-validation', { includeCues: true })).jobId;
    await settled(value, id);
    const original = jobs.get(id)!;
    const renderJob = (job: AsyncJob) => renderToStaticMarkup(createElement(MasterPeakLimiterJobDetails, { job }));
    expect(renderJob(original)).toContain('Measured encoded estimate');
    for (const mutation of ['ceiling', 'target', 'clipping', 'owner', 'kind', 'project', 'extra-report']) {
      const job = structuredClone(original);
      const result = job.result as { masterPeakLimiter: { ceilingDbtp: number }; loudness: { targetLufs: number; clippedSamples: number; limiter: Record<string, unknown> }; cueMetadata: { projectId: string } };
      if (mutation === 'ceiling') result.masterPeakLimiter.ceilingDbtp = -12;
      else if (mutation === 'target') result.loudness.targetLufs++;
      else if (mutation === 'clipping') result.loudness.clippedSamples++;
      else if (mutation === 'owner') job.ownerActorId = 'different-actor';
      else if (mutation === 'kind') job.kind = 'analysis';
      else if (mutation === 'project') job.projectId = 'different-project';
      else result.loudness.limiter.unknown = true;
      const rendered = renderJob(job);
      expect(rendered, mutation).toContain('unavailable, inconsistent or unsupported');
      expect(rendered, mutation).not.toContain('Measured encoded estimate');
    }
  });
  it('captures settings and subject before held rendering despite caller and job-view mutations', async () => {
    const value = manager(), attempt = request('held'), began = held(), finish = held(), actualRender = render.getMockImplementation()!;
    render.mockImplementation(async (...args: Parameters<NonNullable<typeof actualRender>>) => { began.release(); await finish.promise; return actualRender(...args); });
    const id = value.start(attempt).jobId; attempt.masterPeakLimiter = { enabled: false }; await began.promise;
    const job = jobs.get(id)!; (job.result as { request: ExportRequest }).request.masterPeakLimiter = { enabled: true, ceilingDbtp: -12 };
    (job.result as { masterPeakLimiter: unknown }).masterPeakLimiter = { enabled: true, ceilingDbtp: 0 };
    project.name = 'Peer changed after captured render'; project.revision++; finish.release();
    const report = await settled(value, id); expect(report.masterPeakLimiter).toEqual(settings); expect(report.loudness?.limiter?.settings).toEqual(settings);
    expect(report.source?.name).toBe('Captured limiter export'); expect(render.mock.calls[0][0].name).toBe('Captured limiter export');
    expect(project.name).toBe('Peer changed after captured render'); expect(estimateTruePeak(decodeWav(await readFile(attempt.destination))).amplitude).toBeLessThanOrEqual(ceiling);
  });
  for (const kind of ['stems', 'midi', 'dawproject', 'sfx-batch', 'pack'] as const) it('rejects enabled and explicit off settings for unsupported ' + kind, () => {
    const value = manager();
    for (const enabled of [true, false]) expect(() => value.start(request(kind + '-' + enabled, { kind, masterPeakLimiter: { enabled, ceilingDbtp: -1 } }))).toThrow(/master WAV/);
    expect(jobs.size).toBe(0); expect(render).not.toHaveBeenCalled(); expect(fileAuthority).not.toHaveBeenCalled();
  });
  for (const format of ['flac', 'mp3'] as const) it('rejects enabled and off settings for ' + format + ' before destination work', () => {
    const value = manager(); for (const enabled of [true, false]) expect(() => value.start(request(format + enabled, { format, masterPeakLimiter: { enabled, ceilingDbtp: -1 } }))).toThrow(/master WAV/);
    expect(jobs.size).toBe(0); expect(render).not.toHaveBeenCalled();
  });
  for (const kind of ['agent', 'system', 'human'] as const) it('refuses request-selected or non-designated ' + kind + ' actor before jobs or authority', () => {
    const value = manager(), actor: Actor = { id: 'untrusted-request-selected', name: 'Untrusted', kind, color: '#ff8800' };
    expect(() => value.start(request(kind), actor)).toThrow(/trusted human/); expect(jobs.size).toBe(0); expect(fileAuthority).not.toHaveBeenCalled();
  });
  it('rejects invalid and inherited settings before job allocation', () => {
    const value = manager();
    for (const config of [{ enabled: true, ceilingDbtp: NaN }, { enabled: true, ceilingDbtp: Infinity }, { enabled: true, ceilingDbtp: -13 }, { enabled: true, ceilingDbtp: 0.1 }, { ceilingDbtp: -1 }, { ...settings, unknown: true }]) {
      expect(() => value.start(request('invalid', { masterPeakLimiter: config as ExportRequest['masterPeakLimiter'] }))).toThrow();
    }
    const inherited = Object.create(request('inherited')) as ExportRequest; expect(() => value.start(inherited)).toThrow(/own/); expect(jobs.size).toBe(0); expect(render).not.toHaveBeenCalled();
  });
  it('keeps absent and off output bytes/diagnostics identical and records explicit off as an attempt only', async () => {
    const value = manager(), outputs = [];
    for (const [name, config] of [['absent', undefined], ['off', { enabled: false as const }], ['off-ceiling', { enabled: false as const, ceilingDbtp: -12 }]] as const) {
      const attempt = request(name); if (config === undefined) delete attempt.masterPeakLimiter; else attempt.masterPeakLimiter = config;
      const report = await settled(value, value.start(attempt).jobId); outputs.push({ report, bytes: await readFile(attempt.destination) });
    }
    for (const output of outputs.slice(1)) { expect(output.bytes).toEqual(outputs[0].bytes); expect(output.report.loudness).toEqual(outputs[0].report.loudness); expect(output.report.warnings).toEqual(outputs[0].report.warnings); expect(output.report.loudness).not.toHaveProperty('limiter'); }
    expect(outputs[0].report).not.toHaveProperty('masterPeakLimiter'); expect(outputs[1].report.masterPeakLimiter).toEqual({ enabled: false });
  });
  it('preserves overwrite refusal, captured attempt and untouched existing destination without rendering', async () => {
    const value = manager(), attempt = request('existing'), bytes = Buffer.from('original user destination'); await writeFile(attempt.destination, bytes, { flag: 'wx' });
    const report = await settled(value, value.start(attempt).jobId); expect(report.status).toBe('failed'); expect(report.error?.message).toMatch(/overwrite/);
    expect(report.masterPeakLimiter).toEqual(settings); expect(report).not.toHaveProperty('loudness'); expect(report.partial?.output).toBe('unchanged');
    expect(await readFile(attempt.destination)).toEqual(bytes); expect(render).not.toHaveBeenCalled();
  });
  it('retains a failed nonfinite raw render truthfully without invented completed limiter measurements', async () => {
    const value = manager(), attempt = request('invalid-raw');
    render.mockImplementation(async (_subject: AIMuseProject, destination: string) => { const bytes = encodeFloat32Wav([Float32Array.of(0.1, NaN)], 48000, false); bytes.writeFloatLE(NaN, bytes.length - 4); await writeFile(destination, bytes); return { warnings: [] }; });
    const report = await settled(value, value.start(attempt).jobId); expect(report.status).toBe('failed'); expect(report.masterPeakLimiter).toEqual(settings);
    expect(report).not.toHaveProperty('loudness'); expect(report.partial?.output).toBe('may-be-partial'); expect(await readFile(attempt.destination)).toBeDefined();
  });
  it('refuses Keep while cancellation is terminal but render remains in flight, then retains actual late limited output', async () => {
    const value = manager(), attempt = request('cancelled-late'), began = held(), finish = held(), actualRender = render.getMockImplementation()!;
    render.mockImplementation(async (...args: Parameters<NonNullable<typeof actualRender>>) => { began.release(); await finish.promise; return actualRender(...args); });
    const id = value.start(attempt).jobId; await began.promise; expect(value.cancel(id)?.status).toBe('cancelled');
    const store = library(value); expect(await keep(store, id)).toMatchObject({ ok: false, code: 'not-ready' }); expect(value.captureSettledExportReport(id)).toBeUndefined();
    finish.release(); const report = await settled(value, id); expect(report.status).toBe('cancelled'); expect(report.partial?.output).toBe('retained'); expect(report.masterPeakLimiter).toEqual(settings);
    expect(report.loudness?.limiter?.encodedOutputPeak.amplitude).toBeLessThanOrEqual(ceiling); expect(good(await keep(store, id)).library.entries[0].report).toEqual(report);
  });
  it('retains pre-write cancellation settings without audio or falsely measured output', async () => {
    const value = manager(), attempt = request('cancelled-queued'), id = value.start(attempt).jobId; value.cancel(id);
    const report = await settled(value, id); expect(report.status).toBe('cancelled'); expect(report.masterPeakLimiter).toEqual(settings); expect(report).not.toHaveProperty('loudness');
    expect(report.partial?.output).toBe('unchanged'); expect(render).not.toHaveBeenCalled(); expect(good(await keep(library(value), id)).library.entries[0].report).toEqual(report);
  });
  it('keeps complete strict limiter results explicitly, reopens them and isolates other profiles', async () => {
    const value = manager(), attempt = request('retained'), id = value.start(attempt).jobId, report = await settled(value, id), store = library(value);
    expect(good(await store.manage({ action: 'read' })).library.entries).toEqual([]); const kept = good(await keep(store, id)); expect(kept.library.entries[0].report).toEqual(report);
    const reopened = good(await library(value).manage({ action: 'read' })); expect(reopened.library).toEqual(kept.library); expect(good(await library(value, 'other-profile').manage({ action: 'read' })).library.entries).toEqual([]);
    const repeated = good(await keep(store, id)); expect(repeated.changed).toBe(false); expect(repeated.library).toEqual(kept.library);
    (jobs.get(id)!.result as { masterPeakLimiter: unknown }).masterPeakLimiter = { enabled: true, ceilingDbtp: -12 };
    expect(good(await library(value).manage({ action: 'read' })).library).toEqual(kept.library);
  });
  it('preserves stored report and successful output if a subsequent Keep cannot be written', async () => {
    const value = manager(), first = request('first'), firstId = value.start(first).jobId; await settled(value, firstId);
    const store = library(value); good(await keep(store, firstId)); const storedPath = join(root, 'profile', 'export-reports.json'), original = await readFile(storedPath);
    const second = request('second'), secondId = value.start(second).jobId, report = await settled(value, secondId), output = await readFile(second.destination);
    const originalWrite = persistence.atomicWriteFile;
    vi.spyOn(persistence, 'atomicWriteFile').mockImplementation(async (...args: Parameters<typeof originalWrite>) => { if (args[0] === storedPath) throw new Error('controlled storage unavailable'); return originalWrite(...args); });
    expect(await keep(store, secondId)).toMatchObject({ ok: false, code: 'unavailable' }); expect(await readFile(storedPath)).toEqual(original); expect(await readFile(second.destination)).toEqual(output); expect(value.captureSettledExportReport(secondId)).toEqual(report);
  });
  it('rejects mismatched or invented retained settings/results and accepts old absent records', async () => {
    const value = manager(), attempt = request('schema'), report = await settled(value, value.start(attempt).jobId);
    for (const changed of [
      { ...report, masterPeakLimiter: { enabled: true, ceilingDbtp: -12 } },
      { ...report, exportKind: 'stems' }, { ...report, format: 'mp3' }, { ...report, owner: { ...report.owner, kind: 'agent' } },
      { ...report, loudness: { ...report.loudness!, output: { ...report.loudness!.output, samplePeak: 0 } } },
      { ...report, loudness: { ...report.loudness!, limiter: { ...report.loudness!.limiter!, hidden: true } } },
    ]) expect(() => validateRetainedExportReport(changed)).toThrow();
    const legacy = structuredClone(report); delete legacy.masterPeakLimiter; delete legacy.loudness!.limiter; expect(validateRetainedExportReport(legacy)).toEqual(legacy);
    expect(validateRetainedExportReport(legacy)).not.toHaveProperty('masterPeakLimiter');
  });
  it('does not add public MCP control and validates/captures Main settings before its native dialog await', async () => {
    const main = await readFile(new URL('../../src/main/main.ts', import.meta.url), 'utf8'), mcp = await readFile(new URL('../../src/main/studio-commands.ts', import.meta.url), 'utf8');
    const exportMain = main.slice(main.indexOf('async function exportProject('), main.indexOf('async function closeProject('));
    expect(exportMain.indexOf('masterPeakLimiterRequest(request, true)')).toBeGreaterThan(0);
    expect(exportMain.indexOf('masterPeakLimiterRequest(request, true)')).toBeLessThan(exportMain.indexOf('await dialog.showSaveDialog'));
    expect(exportMain.indexOf('...structuredClone(request)')).toBeLessThan(exportMain.indexOf('await dialog.showSaveDialog'));
    const start = mcp.indexOf("'export_manage'"), schema = mcp.slice(start, mcp.indexOf('.strict()', start) + 9);
    expect(start).toBeGreaterThan(0); expect(schema).not.toContain('masterPeakLimiter'); observations.push({ mainValidationBeforeDialog: true, publicMcpUnchanged: true, qualification: 'Named source wiring inspection; no native IPC/dialog exercised.' });
    expect(HUMAN_ACTOR.kind).toBe('human');
  });
});
