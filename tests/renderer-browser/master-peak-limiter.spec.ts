import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import { createProject, entityBase, HUMAN_ACTOR, ticksToSamples, type AIMuseProject, type AsyncJob } from '@aimuse/core';
import { ExportManager } from '../../src/main/export-manager';
import { ExportReportLibrary } from '../../src/main/export-report-library';
import { validateRetainedExportReport, type RetainedExportReport, type RetainedExportReportRequest } from '../../src/common/export-reports';
import { masterPeakLimiterRequest } from '../../src/common/master-peak-limiter';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { estimateTruePeak } from '../../src/main/true-peak';
import type { ProjectService } from '../../src/main/project-service';
import type { AudioEngineController } from '../../src/main/audio-engine';
import type { AuthorityManager } from '../../src/main/authority-manager';
import type { ExportRequest, AIMuseDesktopAPI } from '../../src/common/contracts';
import type { LimiterUiSeed, LimiterUiState } from './master-peak-limiter-harness';
type Gate = { entered: Promise<void>; enter(): void; wait: Promise<void>; release(): void };
type Scene = {
  page: Page; info: TestInfo; root: string; project: AIMuseProject; seed: LimiterUiSeed; projects: Map<string, AIMuseProject>; jobs: Map<string, AsyncJob>;
  manager: ExportManager; store: ExportReportLibrary; calls: { request: unknown; captured: unknown; jobId?: string; reply?: unknown; mode?: string }[];
  retention: unknown[]; changes: unknown[]; renders: unknown[]; known: Set<string>; pending: Promise<unknown>[]; gates: Gate[];
  dialog?: Gate; render?: Gate; response?: 'lost' | 'malformed' | 'cancelled' | 'refused'; nativeStarts: number; serial: number;
};
declare global { interface Window {
  __limiterUiExport(packet: Omit<ExportRequest, 'destination'>): Promise<unknown>;
  __limiterUiManage(packet: RetainedExportReportRequest): Promise<unknown>; __limiterUiCancel(id: string): Promise<AsyncJob | undefined>;
  __limiterUiUnexpected: unknown[]; __limiterUiAudio: unknown[]; __limiterUiClientReplies: number;
} }
let server: ViteDevServer, url: string;
const scenes = new Map<string, Scene[]>(), clone = <T,>(value: T): T => structuredClone(value);
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const meta = async (path: string) => { const bytes = await readFile(path); return { path, bytes: bytes.length, sha256: hash(bytes) }; };
function gate(): Gate { let enter!: () => void, release!: () => void; const entered = new Promise<void>(resolve => { enter = resolve; }), wait = new Promise<void>(resolve => { release = resolve; }); return { entered, enter, wait, release }; }
async function until(predicate: () => boolean) { const end = Date.now() + 5000; while (!predicate()) { if (Date.now() > end) throw new Error('Owned limiter continuation did not settle.'); await new Promise(resolve => setTimeout(resolve, 2)); } }
const action = (s: Scene) => s.page.getByRole('region', { name: 'Master WAV export', exact: true });
const toggle = (s: Scene) => s.page.getByRole('checkbox', { name: 'Limit master estimated peak', exact: true });
const ceiling = (s: Scene) => s.page.getByRole('spinbutton', { name: 'Master estimated peak ceiling dBTP', exact: true });
const master = (s: Scene) => s.page.getByRole('button', { name: /^Master WAV/ });
const live = (s: Scene) => s.page.locator('.master-limiter-job');
const history = (s: Scene) => s.page.getByRole('region', { name: 'Profile export report history', exact: true });
const historical = (s: Scene) => s.page.getByRole('article', { name: 'Historical export report', exact: true });
async function open(s: Scene) { await s.page.getByRole('button', { name: 'Export', exact: true }).click(); await expect(s.page.locator('.export-menu')).toBeVisible(); }
async function enable(s: Scene, value = '-1') { await open(s); await toggle(s).check(); await ceiling(s).fill(value); }
async function push(s: Scene, changes: Partial<LimiterUiState> = {}) {
  const desired = { jobs: [...s.jobs.values()], ...changes }, keys = Object.keys(desired);
  await s.page.evaluate(value => window.__limiterUiHarness.state(value), desired);
  await expect.poll(() => s.page.evaluate(keys => { const value = window.__limiterUiHarness.get() as unknown as Record<string, unknown>; return JSON.stringify(Object.fromEntries(keys.map(key => [key, value[key]]))); }, keys)).toBe(JSON.stringify(desired));
}
async function settled(s: Scene, id = s.calls.at(-1)?.jobId): Promise<RetainedExportReport> {
  expect(id).toBeTruthy(); await until(() => s.manager.captureSettledExportReport(id!) !== undefined);
  return validateRetainedExportReport(s.manager.captureSettledExportReport(id!));
}
async function launch(s: Scene, value = '-1') { await enable(s, value); await master(s).click(); await expect.poll(() => s.calls.length).toBe(1); await until(() => Boolean(s.calls[0].jobId)); const report = await settled(s); await push(s, { right: true }); await expect(live(s)).toHaveCount(1); await expect.poll(async () => (await s.page.evaluate(() => window.__limiterUiHarness.get())).actions.navigation).toBe(1); return report; }
async function untouched(s: Scene) {
  expect(await s.page.evaluate(() => window.__limiterUiUnexpected)).toEqual([]); expect(await s.page.evaluate(() => window.__limiterUiAudio)).toEqual([]); expect(s.nativeStarts).toBe(0);
  expect((await s.page.evaluate(() => window.__limiterUiHarness.get())).actions.apply).toBe(0);
}
test.beforeAll(async () => { server = await createServer({ configFile: resolve('vite.renderer.config.ts'), logLevel: 'silent', server: { host: '127.0.0.1', port: 0 } }); await server.listen(); const address = server.httpServer?.address(); if (!address || typeof address === 'string') throw new Error('Limiter UI server did not bind.'); url = 'http://127.0.0.1:' + address.port; });
test.afterAll(async () => { await server.close(); });
test.afterEach(async ({ page }, info) => {
  void page; const all = scenes.get(info.testId) ?? [], subjects: { path: string; bytes: number; sha256: string }[] = [], absent: string[] = [], results: unknown[] = [];
  for (const s of all) { await s.page.evaluate(() => window.__limiterUiHarness?.mount(false)).catch(() => undefined); for (const value of s.gates) value.release(); }
  await Promise.allSettled(all.flatMap(s => s.pending));
  for (const s of all) {
    await until(() => [...s.jobs.keys()].every(id => s.manager.captureSettledExportReport(id) !== undefined));
    const client = await s.page.evaluate(() => ({ state: window.__limiterUiHarness.get(), unexpected: window.__limiterUiUnexpected, audio: window.__limiterUiAudio, replies: window.__limiterUiClientReplies })).catch(cause => ({ unavailable: String(cause) }));
    const path = join(s.root, 'input-and-result.json'); await writeFile(path, JSON.stringify({ seed: s.seed, calls: s.calls, retention: s.retention, changes: s.changes, renders: s.renders, projects: [...s.projects.values()], jobs: [...s.jobs.values()], client, nativeStarts: s.nativeStarts }, null, 2) + '\n', { flag: 'wx' }); s.known.add(path);
    for (const path of s.known) { try { subjects.push(await meta(path)); } catch (cause) { if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause; absent.push(path); } }
    results.push({ root: s.root, client }); expect(s.nativeStarts).toBe(0);
  }
  await info.attach('master-limiter-profile-subjects.json', { body: Buffer.from(JSON.stringify({ subjects, absent }, null, 2)), contentType: 'application/json' });
  await info.attach('master-limiter-case-result.json', { body: Buffer.from(JSON.stringify({ results, errors: info.errors, qualification: 'Actual MasterWavExport/shared command/useProjectInsertion/AudioExportOptionsPanel/Jobs/history with real676 ExportManager, normalizer/WAV and explicit profile library. Controlled synthetic render/cloned in-memory project-job interface and native-dialog continuation; no actual native dialog/IPC/engine/graph/journal/acoustic/crash/formal/reference-meter acceptance. Other export kinds are request-routing observations stopped before their old backend. Seed reports are real676 outputs; explicit phase/malformed/safety DTO substitutions are labelled downstream UI data. Bounded286px menu/318x760 sidebar in document wrapper at ordinary viewports, not a full native app window/dock/AT/scaling claim. Old68 backend/57 bounce campaign not replayed.' }, null, 2)), contentType: 'application/json' });
});
async function createScene(page: Page, info: TestInfo, options: { seeded?: boolean; kept?: boolean; long?: boolean; silent?: boolean } = {}): Promise<Scene> {
  const root = info.outputPath('owned-profile'); await mkdir(root, { recursive: true });
  const project = createProject('song', options.long ? ('Current <literal> &🙂 project ' + 'long captured project '.repeat(12)).slice(0, 200) : 'Current master project');
  project.settings.masterLufsTarget = -8; Object.values(project.tracks).find(track => track.kind === 'master')!.gainDb = 12;
  const marker = { ...entityBase('marker'), kind: 'cue' as const, name: 'Captured cue é', tick: 8, color: '#9955aa' }; project.markers[marker.id] = marker; project.markerOrder.push(marker.id);
  const jobs = new Map<string, AsyncJob>(), projects = new Map([[project.id, clone(project)]]);
  const s = { page, info, root, project, seed: { project: clone(project), jobs: [], options: { range: 'selection', tailSeconds: 0 }, selection: { startTick: 0, endTick: 16 } }, projects, jobs, calls: [], retention: [], changes: [], renders: [], known: new Set([join(root, 'history', 'export-reports.json')]), pending: [], gates: [], nativeStarts: 0, serial: 0 } as unknown as Scene;
  scenes.set(info.testId, [...scenes.get(info.testId) ?? [], s]);
  const service = Object.assign(new EventEmitter(), {
    getProject: (id: string) => projects.has(id) ? clone(projects.get(id)!) : undefined,
    upsertJob: (job: AsyncJob) => jobs.set(job.id, clone(job)), getJob: (id: string) => jobs.get(id),
    cancelJob: (id: string) => { const job = jobs.get(id); if (!job) return undefined; const next = { ...job, status: 'cancelled' as const, cancellable: false }; jobs.set(id, next); return next; },
  }) as unknown as ProjectService;
  const audio = {
    start: () => { s.nativeStarts++; throw new Error('Native start forbidden in fixture.'); },
    render: async (subject: AIMuseProject, destination: string, startTick?: number, endTick?: number, trackIds?: string[], renderOptions?: unknown) => {
      const held = s.render; s.render = undefined; if (held) { held.enter(); await held.wait; }
      const frames = Math.max(1, ticksToSamples(subject, endTick ?? subject.settings.ppq * 4)) - ticksToSamples(subject, startTick ?? 0);
      if (!Number.isSafeInteger(frames) || frames < 0 || frames > subject.settings.sampleRate * 5) throw new Error('Controlled fixture render range exceeded; no product bound is inferred.');
      const left = Float32Array.from({ length: frames }, (_, n) => (options.silent ? 0 : 0.3) * Math.sin(n * 0.1)), right = Float32Array.from(left, value => -value * 0.5), bytes = encodeFloat32Wav([left, right], subject.settings.sampleRate, false);
      const raw = join(root, 'raw-render-' + s.renders.length + '.wav'); s.known.add(raw); s.known.add(destination); await writeFile(raw, bytes, { flag: 'wx' }); await writeFile(destination, bytes);
      s.renders.push({ subject: clone(subject), destination, startTick, endTick, trackIds, renderOptions, frames, raw });
      return { warnings: ['Complete repeated renderer warning', 'Complete repeated renderer warning', '', ...Array.from({ length: 10 }, (_, i) => 'Renderer warning ' + (i + 4) + (options.long ? ' · ' + 'Long literal <img src=x> &🙂 warning '.repeat(8) : ''))] };
    },
  } as unknown as AudioEngineController;
  s.manager = new ExportManager(service, audio, { file: async () => { throw new Error('Unexpected human file-authority callback.'); } } as unknown as AuthorityManager);
  s.store = new ExportReportLibrary(join(root, 'history'), id => s.manager.captureSettledExportReport(id));
  if (options.seeded) {
    const destination = join(root, 'seeded-master.wav'); s.known.add(destination);
    const id = s.manager.start({ projectId: project.id, kind: 'master', format: 'wav', destination, overwrite: true, startTick: 0, endTick: 16, includeCues: true, masterPeakLimiter: { enabled: true, ceilingDbtp: -1 } }, HUMAN_ACTOR).jobId;
    await settled(s, id); s.seed.jobs = [...jobs.values()];
    if (options.kept) { const read = await s.store.manage({ action: 'read' }); if (!read.ok) throw new Error(read.message); const kept = await s.store.manage({ action: 'keep', expectedCapture: read.capture, jobId: id }); s.retention.push({ fixtureSeedKeep: true, kept }); if (!kept.ok) throw new Error(kept.message); }
  }
  await page.exposeFunction('__limiterUiExport', (packet: Omit<ExportRequest, 'destination'>) => {
    const task = (async () => {
      const parsed = masterPeakLimiterRequest(packet, true), captured = { ...clone(packet), ...(parsed === undefined ? {} : { masterPeakLimiter: parsed }) }, call: Scene['calls'][number] = { request: clone(packet), captured: clone(captured), mode: s.response }; s.calls.push(call);
      const held = s.dialog; s.dialog = undefined; if (held) { held.enter(); await held.wait; }
      const mode = s.response; s.response = undefined;
      if (mode === 'cancelled') return call.reply = { exported: false, cancelled: true, warnings: [] };
      if (mode === 'refused' || captured.kind !== 'master') return call.reply = { exported: false, warnings: ['Controlled request routing observation; backend export not started.'] };
      const destination = join(root, 'master-' + s.serial++ + '.wav'); s.known.add(destination);
      const id = s.manager.start({ ...captured, destination, overwrite: true }, HUMAN_ACTOR).jobId; call.jobId = id;
      if (mode === 'lost') throw new Error('Controlled reply loss after actual export admission.');
      if (mode === 'malformed') return call.reply = { exported: true, destination, warnings: [] };
      return call.reply = { exported: true, jobId: id, destination, warnings: [] };
    })(); s.pending.push(task); return task;
  });
  await page.exposeFunction('__limiterUiManage', async (packet: RetainedExportReportRequest) => { const result = await s.store.manage(packet); s.retention.push({ request: clone(packet), result: clone(result) }); return result; });
  await page.exposeFunction('__limiterUiCancel', async (id: string) => { const result = s.manager.cancel(id); s.changes.push({ actualCancel: id, result }); return result; });
  await page.exposeFunction('__limiterUiReadJobs', () => [...s.jobs.values()]);
  await page.addInitScript(seed => {
    window.__limiterUiSeed = seed; window.__limiterUiUnexpected = []; window.__limiterUiAudio = []; window.__limiterUiClientReplies = 0;
    window.Audio = class { constructor(url?: string) { window.__limiterUiAudio.push({ kind: 'constructor', url }); } play() { window.__limiterUiAudio.push({ kind: 'play' }); return Promise.resolve(); } } as unknown as typeof Audio;
    URL.createObjectURL = () => { window.__limiterUiAudio.push({ kind: 'object-url' }); return 'blob:inert-limiter'; };
    window.aimuse = new Proxy({}, { get: (_target, key) => {
      if (key === 'exportProject') return async (packet: Omit<ExportRequest, 'destination'>) => { try { return await window.__limiterUiExport(packet); } finally { window.__limiterUiClientReplies++; } };
      if (key === 'manageExportReports') return window.__limiterUiManage;
      if (key === 'cancelJob') return window.__limiterUiCancel;
      return (...args: unknown[]) => { window.__limiterUiUnexpected.push({ key: String(key), args }); return Promise.resolve(undefined); };
    } }) as AIMuseDesktopAPI;
  }, s.seed);
  page.on('pageerror', cause => s.changes.push({ browserPageError: String(cause) }));
  const html = await server.transformIndexHtml('/master-limiter-fixture', '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,#root{height:auto!important;min-height:100%;overflow:visible!important}</style></head><body><div id="root"></div><script type="module" src="/tests/renderer-browser/master-peak-limiter-harness.tsx"></script></body></html>');
  await page.route('**/master-limiter-fixture', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
  await page.goto(url + '/master-limiter-fixture'); await page.waitForFunction(() => Boolean(window.__limiterUiHarness), undefined, { timeout: 10000 }); return s;
}
async function showHistory(s: Scene) { await s.page.getByRole('button', { name: 'Show export Jobs', exact: true }).click(); await s.page.getByRole('button', { name: 'Open retained export history', exact: true }).click(); await expect(history(s).getByLabel('Retained export report', { exact: true })).toBeEnabled(); }
async function chooseFirst(s: Scene) { const select = history(s).getByLabel('Retained export report', { exact: true }), id = await select.locator('option').nth(1).getAttribute('value'); expect(id).toBeTruthy(); await select.selectOption(id!); await expect(historical(s)).toBeVisible(); }
async function editJob(s: Scene, mutate: (job: AsyncJob) => void) { const job = clone([...s.jobs.values()][0]); mutate(job); s.changes.push({ syntheticUiJobOnly: job }); await push(s, { jobs: [job], right: true }); }

test('[677 baseline] offers actual explicit master limiter controls', async ({ page }, info) => { const s = await createScene(page, info); await open(s); expect(await toggle(s).count()).toBe(1); await untouched(s); });
test('[677 baseline] shares the actual App export command', async ({ page }, info) => { const s = await createScene(page, info); expect((await page.evaluate(() => window.__limiterUiHarness.get())).source.command).toBe(true); await untouched(s); });
test('[677 baseline] displays strict actual limiter job measurements', async ({ page }, info) => { const s = await createScene(page, info, { seeded: true }); await push(s, { right: true }); await expect(page.getByRole('region', { name: 'Jobs', exact: true })).toBeVisible(); expect(await live(s).count()).toBe(1); await untouched(s); });
test('[677 baseline] displays retained limiter measurements', async ({ page }, info) => { const s = await createScene(page, info, { seeded: true, kept: true }); await showHistory(s); await chooseFirst(s); expect(await historical(s).getByRole('region', { name: 'Recorded master limiter', exact: true }).count()).toBe(1); await untouched(s); });

test('defaults off per opened menu and retains existing range/tail/cue options', async ({ page }, info) => {
  const s = await createScene(page, info); await open(s); await expect(toggle(s)).not.toBeChecked(); await expect(ceiling(s)).toHaveValue('-1'); await expect(ceiling(s)).toBeDisabled();
  await expect(page.getByLabel('Audio export range', { exact: true })).toHaveValue('selection'); await expect(page.getByLabel('Master WAV point cues', { exact: true })).toHaveValue('omit');
  await toggle(s).check(); await ceiling(s).fill('-4.25'); await page.getByRole('button', { name: 'Export', exact: true }).click(); await open(s);
  await expect(toggle(s)).not.toBeChecked(); await expect(ceiling(s)).toHaveValue('-1'); expect(s.calls).toEqual([]); await untouched(s);
});
for (const value of ['-12', '-1.23456789', '0']) test('captures explicit valid estimated ceiling ' + value + ' into actual verified export', async ({ page }, info) => {
  const s = await createScene(page, info), report = await launch(s, value); expect((s.calls[0].request as ExportRequest).masterPeakLimiter).toEqual({ enabled: true, ceilingDbtp: Number(value) });
  expect(report.loudness?.limiter?.settings.ceilingDbtp).toBe(Number(value)); expect(estimateTruePeak(decodeWav(await readFile(report.destination!))).amplitude).toBeLessThanOrEqual(10 ** (Number(value) / 20));
  await expect(live(s)).toContainText(value + ' dBTP'); await expect(live(s)).toContainText('Uniform final safety attenuation'); await untouched(s);
});
for (const value of ['', '-12.01', '0.01']) test('blocks enabled invalid ceiling ' + JSON.stringify(value) + ' before RPC', async ({ page }, info) => {
  const s = await createScene(page, info); await enable(s, value); await expect(master(s)).toBeDisabled(); await expect(ceiling(s)).toHaveAttribute('aria-invalid', 'true'); expect(s.calls).toEqual([]); expect(s.jobs.size).toBe(0);
  await toggle(s).uncheck(); await expect(master(s)).toBeEnabled(); await untouched(s);
});
test('omits the option when off and preserves actual old normalization diagnostics', async ({ page }, info) => {
  const s = await createScene(page, info); await open(s); await master(s).click(); await expect.poll(() => s.calls.length).toBe(1); await until(() => Boolean(s.calls[0].jobId)); const report = await settled(s);
  expect(s.calls[0].request).not.toHaveProperty('masterPeakLimiter'); expect(report).not.toHaveProperty('masterPeakLimiter'); expect(report.loudness).not.toHaveProperty('limiter'); await push(s, { right: true });
  await expect(page.getByRole('note', { name: 'Master limiter not recorded', exact: true })).toBeVisible(); expect(report.loudness?.clippedSamples).toBeGreaterThan(0); await untouched(s);
});
test('captures cues/range before the held dialog and does not change settings during pending props updates', async ({ page }, info) => {
  const s = await createScene(page, info), held = gate(); s.gates.push(held); s.dialog = held; await enable(s, '-3.25');
  await page.getByLabel('Master WAV point cues', { exact: true }).selectOption('include'); await master(s).click(); await held.entered;
  await push(s, { options: { range: 'full', tailSeconds: 1, includeCues: false }, selection: { startTick: 40, endTick: 80 } }); held.release();
  await until(() => Boolean(s.calls[0].jobId)); const report = await settled(s); expect(s.calls[0].captured).toMatchObject({ startTick: 0, endTick: 16, includeCues: true, masterPeakLimiter: { enabled: true, ceilingDbtp: -3.25 } });
  expect(report.cueMetadata?.durationSamples).toBe(400); expect(report.loudness?.limiter?.frames).toBe(400); await push(s, { right: true }); await live(s).getByText('Complete master export cue metadata', { exact: true }).click(); await expect(live(s)).toContainText('Captured cue');
  await untouched(s);
});
for (const [kind, label] of [['stems','Stems'],['midi','MIDI'],['dawproject','DAWproject'],['sfx-batch','SFX batch'],['pack','Portable pack']] as const) test('keeps limiter config out of other ' + kind + ' routing', async ({ page }, info) => {
  const s = await createScene(page, info); await enable(s, '-8'); await page.getByRole('button', { name: label, exact: true }).click(); await expect.poll(() => s.calls.length).toBe(1);
  expect(s.calls[0].request).toMatchObject({ kind }); expect(s.calls[0].request).not.toHaveProperty('masterPeakLimiter'); expect(s.jobs.size).toBe(0); await untouched(s);
});
test('rejects a direct unsupported limiter command before RPC', async ({ page }, info) => {
  const s = await createScene(page, info); const result = await page.evaluate(() => window.__limiterUiHarness.invoke('stems', 'wav', { enabled: true, ceilingDbtp: -1 }));
  expect(result).toBe(false); expect(s.calls).toEqual([]); expect((await page.evaluate(() => window.__limiterUiHarness.get())).actions.notify[0].message).toContain('master WAV'); await untouched(s);
});
test('blocks repeat/IME keys and double-click continuation while admitting one explicit click', async ({ page }, info) => {
  const s = await createScene(page, info), held = gate(); s.gates.push(held); s.dialog = held; await enable(s);
  const prevented = await master(s).evaluate(element => ['repeat','composition'].map(mode => { const event = new KeyboardEvent('keydown', { key: 'Enter', repeat: mode === 'repeat', isComposing: mode === 'composition', bubbles: true, cancelable: true }); element.dispatchEvent(event); return event.defaultPrevented; }));
  expect(prevented).toEqual([true, true]); expect(s.calls).toEqual([]); await master(s).dblclick(); await held.entered; expect(s.calls).toHaveLength(1); held.release(); await until(() => Boolean(s.calls[0].jobId)); await settled(s); await untouched(s);
});
test('retires old callbacks and resets enabled drafts on an observed owner replacement', async ({ page }, info) => {
  const s = await createScene(page, info); await enable(s, '-5'); await page.evaluate(() => window.__limiterUiHarness.saveInvoke());
  const replacement = clone(s.project); replacement.createdAt = '2026-02-02T01:02:03.000Z'; replacement.name = 'Replacement owner'; await push(s, { project: replacement });
  await expect(toggle(s)).not.toBeChecked(); expect(await page.evaluate(() => window.__limiterUiHarness.invokeOld())).toBe(false); expect(s.calls).toEqual([]); await untouched(s);
});
for (const change of ['other-project','round-trip','same-id-creation','unmount'] as const) test('does not navigate or notify a retired ' + change + ' view after held export admission', async ({ page }, info) => {
  const s = await createScene(page, info), held = gate(); s.gates.push(held); s.dialog = held; await enable(s); await master(s).click(); await held.entered;
  if (change === 'unmount') { await page.evaluate(() => window.__limiterUiHarness.mount(false)); await expect(page.getByRole('region', { name: 'Current export controls', exact: true })).toHaveCount(0); }
  else if (change === 'same-id-creation') { const replacement = clone(s.project); replacement.createdAt = '2026-02-02T01:02:03.000Z'; await push(s, { project: replacement }); }
  else { const other = createProject('song', 'Other project'); await push(s, { project: other, openIds: [s.project.id, other.id] }); if (change === 'round-trip') await push(s, { project: clone(s.project) }); }
  held.release(); await until(() => Boolean(s.calls[0].jobId)); await settled(s); await expect.poll(async () => page.evaluate(() => window.__limiterUiClientReplies)).toBe(1); await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  const state = await page.evaluate(() => window.__limiterUiHarness.get()); expect(state.actions.navigation).toBe(0); expect(state.actions.notify).toEqual([]); expect(s.calls).toHaveLength(1); await untouched(s);
});
for (const mode of ['lost','malformed'] as const) test('reports unknown ' + mode + ' delivery after actual admission without retry or false no-output claim', async ({ page }, info) => {
  const s = await createScene(page, info); s.response = mode; await enable(s); await master(s).click(); await expect.poll(() => s.calls.length).toBe(1); await until(() => Boolean(s.calls[0].jobId)); const report = await settled(s);
  await expect(page.getByRole('status', { name: 'Export request status', exact: true })).toContainText('could not be confirmed'); expect(report.status).toBe('completed'); expect(await readFile(report.destination!)).toBeDefined();
  expect((await page.evaluate(() => window.__limiterUiHarness.get())).actions.navigation).toBe(0); expect(s.calls).toHaveLength(1); await open(s); await expect(toggle(s)).not.toBeChecked(); await untouched(s);
});
for (const mode of ['cancelled','refused'] as const) test('keeps explicit ' + mode + ' dialog outcome free of automatic work', async ({ page }, info) => {
  const s = await createScene(page, info); s.response = mode; await enable(s); await master(s).click(); await expect.poll(async () => page.evaluate(() => window.__limiterUiClientReplies)).toBe(1); await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  expect(s.jobs.size).toBe(0); expect(s.renders).toEqual([]); expect((await page.evaluate(() => window.__limiterUiHarness.get())).actions.navigation).toBe(0); await untouched(s);
});
test('shows complete methods/timing/actual peaks/shortfall and distinct old cap/master meanings', async ({ page }, info) => {
  const s = await createScene(page, info), report = await launch(s); await expect(live(s)).toContainText(report.loudness!.limiter!.encodedOutputPeak.method);
  for (const text of ['Before dynamics','After dynamics','Encoded output','Maximum dynamic reduction','Uniform final safety attenuation','Verification','Lookahead support','Release','Final integrated loudness','Output minus target','Clipped samples','zero boundaries','176.4','No makeup gain']) await expect(live(s)).toContainText(text);
  await live(s).getByText('Pre-master normalization and authored controls', { exact: true }).click(); await expect(live(s)).toContainText('Pre-master cap shortfall');
  await live(s).getByText('Complete limiter and normalization data', { exact: true }).click(); const json = JSON.parse(await live(s).getByLabel('Complete limiter and normalization data text', { exact: true }).innerText()); expect(json.normalization).toEqual(report.loudness); expect(json.settings).toEqual(report.masterPeakLimiter); await untouched(s);
});
test('preserves duplicate/empty warning entries and all indexed pages', async ({ page }, info) => {
  const s = await createScene(page, info), report = await launch(s); const list = live(s).getByLabel('Master export warning text', { exact: true }), observed: string[] = [];
  for (let pageIndex = 0; pageIndex < Math.ceil(report.warnings!.length / 8); pageIndex++) { observed.push(...await list.locator('li').allTextContents()); if (pageIndex + 1 < Math.ceil(report.warnings!.length / 8)) await live(s).getByRole('button', { name: 'Next', exact: true }).click(); }
  expect(observed).toEqual(report.warnings!.map(value => value || '(Empty recorded warning)')); expect(observed[0]).toBe(observed[1]); await untouched(s);
});
test('does not turn pending requested settings into a final ceiling measurement', async ({ page }, info) => {
  const s = await createScene(page, info), held = gate(); s.gates.push(held); s.render = held; await enable(s); await master(s).click(); await held.entered; await push(s, { right: true });
  await expect(live(s)).toContainText('A completed limiter measurement is unavailable'); await expect(live(s)).not.toContainText('Measured encoded estimate'); held.release(); await settled(s); await push(s); await expect(live(s)).toContainText('Measured encoded estimate'); await untouched(s);
});
test('keeps actual terminal cancellation and later encoded effects distinct with fully settled Keep', async ({ page }, info) => {
  const s = await createScene(page, info), held = gate(); s.gates.push(held); s.render = held; await enable(s); await master(s).click(); await held.entered; await push(s, { right: true });
  const id = s.calls[0].jobId!; s.manager.cancel(id); await push(s); await expect(live(s)).toContainText('Cancellation remains terminal');
  await page.getByRole('button', { name: 'Keep export report ' + id, exact: true }).click(); await expect(page.getByRole('status', { name: 'Export report history status', exact: true })).toContainText('fully settled');
  held.release(); const report = await settled(s); await push(s); await expect(live(s)).toContainText('Written output is retained'); expect(report.status).toBe('cancelled');
  await page.getByRole('button', { name: 'Keep export report ' + id, exact: true }).click(); await expect(page.getByRole('status', { name: 'Export report history status', exact: true })).toContainText('was kept'); await untouched(s);
});
test('replaces inconsistent live limiter data with a warning and no claimed measurement', async ({ page }, info) => {
  const s = await createScene(page, info, { seeded: true });
  await push(s, { right: true });
  await expect(live(s)).toContainText('Measured encoded estimate');
  await editJob(s, job => {
    (job.result as { masterPeakLimiter: { ceilingDbtp: number } }).masterPeakLimiter.ceilingDbtp = -12;
  });
  await expect(live(s)).toContainText('unavailable, inconsistent or unsupported'); await expect(live(s)).not.toContainText('Measured encoded estimate'); await untouched(s);
});
test('distinguishes explicit off from missing legacy without retrofitting measurements', async ({ page }, info) => {
  const s = await createScene(page, info, { seeded: true }); const original = clone([...s.jobs.values()][0]);
  await editJob(s, job => { const value = job.result as { masterPeakLimiter?: unknown; loudness: { limiter?: unknown } }; value.masterPeakLimiter = { enabled: false, ceilingDbtp: -7 }; delete value.loudness.limiter; });
  await expect(live(s)).toContainText('Off for this captured'); await expect(live(s)).toContainText('Inactive ceiling setting: -7');
  const legacy = clone(original); const data = legacy.result as { masterPeakLimiter?: unknown; loudness: { limiter?: unknown } }; delete data.masterPeakLimiter; delete data.loudness.limiter; await push(s, { jobs: [legacy], right: true }); await expect(page.getByRole('note', { name: 'Master limiter not recorded', exact: true })).toBeVisible(); await untouched(s);
});
test('keeps a real measured record explicitly and inspects its original data after job and project changes', async ({ page }, info) => {
  const s = await createScene(page, info), report = await launch(s), id = s.calls[0].jobId!;
  expect(s.retention).toEqual([]); await page.getByRole('button', { name: 'Keep export report ' + id, exact: true }).click(); await expect(page.getByRole('status', { name: 'Export report history status', exact: true })).toContainText('was kept');
  await push(s, { jobs: [], project: createProject('song', 'Current unrelated name'), right: true }); await showHistory(s); await chooseFirst(s);
  await expect(historical(s)).toContainText(report.source!.name); await expect(historical(s)).toContainText('Recorded encoded estimate; the file has not been checked now.');
  await historical(s).getByText('Complete recorded limiter and normalization data', { exact: true }).click(); const json = JSON.parse(await historical(s).getByLabel('Complete recorded limiter and normalization data text', { exact: true }).innerText()); expect(json.normalization).toEqual(report.loudness); expect(json.settings).toEqual(report.masterPeakLimiter); await untouched(s);
});
test('keeps old absent historical fields absent without retrofitting a ceiling', async ({ page }, info) => {
  const s = await createScene(page, info, { seeded: true }); const id = [...s.jobs.keys()][0], actual = await settled(s, id), legacy = clone(actual); delete legacy.masterPeakLimiter; delete legacy.loudness!.limiter;
  const store = new ExportReportLibrary(join(s.root, 'history'), () => legacy), before = await store.manage({ action: 'read' }); if (!before.ok) throw new Error(before.message); const kept = await store.manage({ action: 'keep', expectedCapture: before.capture, jobId: id }); expect(kept.ok).toBe(true); s.changes.push({ syntheticLegacySettledSeed: legacy });
  await showHistory(s); await chooseFirst(s); await expect(historical(s)).toContainText('Limiter settings and a final estimated ceiling measurement were not recorded'); await expect(historical(s)).not.toContainText('Recorded encoded estimate'); await untouched(s);
});

test('distinguishes actual measured silence/null units from an absent older field', async ({ page }, info) => {
  const s = await createScene(page, info, { silent: true }), report = await launch(s);
  expect(report.loudness!.limiter!.encodedOutputPeak).toMatchObject({ amplitude: 0, dbtp: null }); expect(report.loudness!.limiter!.outputMinusTargetLufs).toBeNull();
  await expect(live(s)).toContainText('Silence · amplitude 0 · dBTP null'); await expect(live(s)).toContainText('Below loudness gate / unmeasurable (null)'); await expect(live(s)).toContainText('Output minus target'); await untouched(s);
});
test('preserves positive safety precision through strict live and historical UI-only data consumption', async ({ page }, info) => {
  const s = await createScene(page, info, { seeded: true }), id = [...s.jobs.keys()][0], original = await settled(s, id), sample = clone(original);
  sample.loudness!.limiter!.safetyAttenuationDb = 1.23456789; sample.loudness!.limiter!.safetyPasses = 1; sample.loudness!.limiter!.verificationPasses = 2;
  validateRetainedExportReport(sample);
  s.changes.push({ syntheticDownstreamSafetyDtoOnly: sample, qualification: 'Existing real final encoded estimates are retained; positive safety fields are an explicit UI-consumption substitution, not a new DSP measurement, causal sound-quality or actual normalizer-safety claim.' });
  const job = clone([...s.jobs.values()][0]); job.result = { ...(job.result as Record<string, unknown>), loudness: sample.loudness };
  await push(s, { jobs: [job], right: true }); await expect(live(s)).toContainText('1.23456789 dB'); await expect(live(s)).toContainText('2 encoded pass(es) · 1 safety attenuation(s)');
  const seedStore = new ExportReportLibrary(join(s.root, 'history'), () => sample), before = await seedStore.manage({ action: 'read' }); if (!before.ok) throw new Error(before.message);
  expect((await seedStore.manage({ action: 'keep', expectedCapture: before.capture, jobId: id })).ok).toBe(true); await showHistory(s); await chooseFirst(s);
  await expect(historical(s)).toContainText('1.23456789 dB'); await historical(s).getByText('Complete recorded limiter and normalization data', { exact: true }).click();
  const json = JSON.parse(await historical(s).getByLabel('Complete recorded limiter and normalization data text', { exact: true }).innerText()); expect(json.normalization).toEqual(sample.loudness); await untouched(s);
});

for (const [width, kind] of [[640, 'menu'], [1280, 'job'], [640, 'history'], [640, 'requested']] as const) test('keeps original ' + kind + ' layout readable at ' + width, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 1000 }); const s = await createScene(page, info, { long: true, seeded: kind !== 'menu', kept: kind === 'history' });
  if (kind === 'menu') { await enable(s, '-1.23456789'); await action(s).getByText('Estimated ceiling limits', { exact: true }).click(); await expect(master(s)).toBeEnabled(); }
  else if (kind === 'history') { await showHistory(s); await chooseFirst(s); }
  else { await push(s, { right: true }); if (kind === 'requested') await editJob(s, job => { delete (job.result as { loudness?: unknown }).loudness; }); }
  const target = kind === 'menu' ? page.locator('.export-menu') : kind === 'history' ? historical(s) : live(s);
  await expect(target).toBeVisible(); const geometry = await target.evaluate(element => { const box = element.getBoundingClientRect(); return { x: box.x, width: box.width, height: box.height, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth, scrollHeight: element.scrollHeight, clientHeight: element.clientHeight }; });
  expect(geometry.x).toBeGreaterThanOrEqual(0); expect(geometry.x + geometry.width).toBeLessThanOrEqual(width + 0.1); expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth);
  await info.attach('master-limiter-layout-' + width + '-' + kind + '-01.json', { body: Buffer.from(JSON.stringify({ geometry, componentWrapper: true, viewport: { width, height: 1000 }, qualification: '286px popup or318x760 actual sidebar document wrapper; selected scroll position only. Hidden full fields tested as DOM/data, not all visible in this image.' }, null, 2)), contentType: 'application/json' });
  await info.attach('master-limiter-layout-' + width + '-' + kind + '-01.png', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' }); await untouched(s);
});
test('wires actual App to shared command before early returns and keeps the old generic body', async ({ page }, info) => {
  const s = await createScene(page, info), app = await readFile(resolve('src/renderer/App.tsx'), 'utf8'), common = await readFile(resolve('src/common/export-reports.ts'), 'utf8');
  expect(app.indexOf('const exportProject = useProjectExport(')).toBeGreaterThan(0); expect(app.indexOf('const exportProject = useProjectExport(')).toBeLessThan(app.indexOf('if (workspace.loading) return'));
  expect(app).toContain("onExport={settings => exportProject('master', 'wav', settings)}"); expect(app).toContain('projectName={project.name}'); expect(common).toContain('export const LoudnessNormalizationReportSchema =');
  s.changes.push({ namedSourceWiringInspection: true, noFullAppNativeClaim: true }); await untouched(s);
});

for (const [width, mode] of [[640, 'job'], [1280, 'history']] as const) test('inspects scrolled measured ' + mode + ' rows at ' + width, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 1000 }); const s = await createScene(page, info, { long: true, seeded: true, kept: mode === 'history' });
  if (mode === 'history') { await showHistory(s); await chooseFirst(s); } else await push(s, { right: true });
  const summary = (mode === 'history' ? historical(s) : live(s)).getByRole('region', { name: mode === 'history' ? 'Recorded master limiter' : 'Master limiter', exact: true });
  const row = summary.getByText('Encoded output', { exact: true }).locator('..'); await row.scrollIntoViewIfNeeded();
  const geometry = await row.evaluate(element => {
    const box = element.getBoundingClientRect(), panel = element.closest('.right-sidebar')!.getBoundingClientRect(), scrolls = [];
    for (let node: Element | null = element; node; node = node.parentElement) if (node instanceof HTMLElement && node.scrollHeight > node.clientHeight) scrolls.push({ tag: node.tagName, className: node.className, top: node.scrollTop, left: node.scrollLeft, scrollHeight: node.scrollHeight, clientHeight: node.clientHeight, scrollWidth: node.scrollWidth, clientWidth: node.clientWidth });
    return { row: { x: box.x, y: box.y, width: box.width, height: box.height }, panel: { x: panel.x, y: panel.y, width: panel.width, height: panel.height }, scrolls };
  });
  expect(geometry.row.y).toBeGreaterThanOrEqual(geometry.panel.y); expect(geometry.row.y + geometry.row.height).toBeLessThanOrEqual(Math.min(1000, geometry.panel.y + geometry.panel.height));
  expect(geometry.row.x).toBeGreaterThanOrEqual(geometry.panel.x); expect(geometry.row.x + geometry.row.width).toBeLessThanOrEqual(geometry.panel.x + geometry.panel.width);
  await expect(row).toContainText('dBTP'); await expect(summary).toContainText('Uniform final safety attenuation');
  await info.attach('master-limiter-measured-' + width + '-' + mode + '-01.json', { body: Buffer.from(JSON.stringify({ geometry, viewport: { width, height: 1000 }, distinctSelectedPosition: true, qualification: 'Additional coverage of measured rows below the eight retained initial captures. Original data/Source product unchanged. Selected position only; no full native/dock/AT/scaling/acoustic acceptance.' }, null, 2)), contentType: 'application/json' });
  await info.attach('master-limiter-measured-' + width + '-' + mode + '-01.png', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' }); await untouched(s);
});

for (const mode of ['live', 'historical'] as const) test('isolates ' + mode + ' report text keys from global app shortcuts', async ({ page }, info) => {
  const s = await createScene(page, info, { seeded: true, kept: mode === 'historical' });
  if (mode === 'historical') { await showHistory(s); await chooseFirst(s); } else await push(s, { right: true });
  const pane = mode === 'historical' ? historical(s) : live(s), label = mode === 'historical' ? 'Complete recorded limiter and normalization data' : 'Complete limiter and normalization data';
  await pane.getByText(label, { exact: true }).click();
  await page.evaluate(() => {
    const observed: { key: string; code: string; tag: string; defaultPrevented: boolean }[] = [];
    (window as unknown as { __limiterUiObservedKeys: typeof observed }).__limiterUiObservedKeys = observed;
    window.addEventListener('keydown', event => observed.push({ key: event.key, code: event.code, tag: event.target instanceof Element ? event.target.tagName : '', defaultPrevented: event.defaultPrevented }));
  });
  const code = pane.locator('code').first(), text = pane.getByLabel(label + ' text', { exact: true });
  await code.press('m'); await code.press('Space'); await text.press('m');
  const before = await text.evaluate(element => element.scrollTop); await text.press('Space');
  await expect.poll(() => text.evaluate(element => element.scrollTop)).toBeGreaterThan(before);
  const observed = await page.evaluate(() => (window as unknown as { __limiterUiObservedKeys: unknown[] }).__limiterUiObservedKeys);
  s.changes.push({ globalKeyPropagationObserverOnly: observed, qualification: 'Real bubbling window listener observes report code/pre m/Space. Actual App source binds project/playback shortcuts at window; no shortcut command or native playback is executed by this observer.' });
  expect(observed).toEqual([]); await untouched(s);
});
