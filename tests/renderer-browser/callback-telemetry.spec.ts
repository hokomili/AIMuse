import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { createServer, type ViteDevServer } from 'vite';
import { AudioEngineController, type AudioEngineStatus } from '../../src/main/audio-engine';
import type { CallbackFixtureState } from './callback-telemetry-harness';
type Controlled = { native?: ChildProcessWithoutNullStreams; statusValue: AudioEngineStatus; nativeCall(method: string, params: unknown, timeout?: number): Promise<unknown> };
type Scene = { page: Page; info: TestInfo; seed: CallbackFixtureState; host: unknown; errors: string[]; geometry: unknown[]; mode: string; absent: string };
let server: ViteDevServer | undefined, url: string;
const scenes = new Map<string, Scene[]>(), root = process.env.AIMUSE_TELEMETRY_RUN_ROOT;
if (!root) throw new Error('The focused renderer check requires its explicit owned output root.');
const runRoot: string = root;
const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const meta = async (path: string) => { const bytes = await readFile(path); return { path, bytes: bytes.length, sha256: hash(bytes) }; };
const inspect = (page: Page) => page.getByRole('button', { name: 'Inspect callback telemetry', exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Callback telemetry', exact: true });
test.beforeAll(async () => {
  server = await createServer({ configFile: resolve('vite.renderer.config.ts'), cacheDir: join(runRoot, 'vite-cache'), logLevel: 'silent', server: { host: '127.0.0.1', port: 0 } });
  await server.listen(); const address = server.httpServer?.address(); if (!address || typeof address === 'string') throw new Error('Callback fixture server did not bind.'); url = 'http://127.0.0.1:' + address.port;
});
test.afterAll(async () => { await server?.close(); });
test.afterEach(async ({ page }, info) => {
  const own = scenes.get(info.testId) ?? [], files: { path: string; bytes: number; sha256: string }[] = [], absent: string[] = [];
  for (let index = 0; index < own.length; index++) {
    const s = own[index], folder = info.outputPath('callback-profile-' + index); await mkdir(folder, { recursive: true });
    const browser = await page.evaluate(() => ({ observation: window.__callbackFixture?.read(), audio: window.__callbackAudio, ipc: window.__callbackIpc })).catch(cause => ({ unavailable: String(cause) }));
    for (const [name, value] of [['host.json', s.host], ['browser.json', browser], ['geometry.json', s.geometry], ['qualification.json', { mode: s.mode, pageErrors: s.errors, qualification: 'Actual EngineReadouts/ModalDialog plus actual Main status with controlled child/RPC. No full App, IPC, native, hardware, acoustic, AT or scaling acceptance.' }]] as const) {
      const path = join(folder, name); await writeFile(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' }); files.push(await meta(path));
    }
    if (existsSync(s.absent)) throw new Error('A product playback/render path was unexpectedly created.');
    absent.push(s.absent); expect(s.errors).toEqual([]);
    if ('audio' in browser) { expect(browser.audio).toBe(0); expect(browser.ipc).toBe(0); }
  }
  await info.attach('callback-profile-subjects.json', { body: Buffer.from(JSON.stringify({ files, absent, qualification: 'Explicit named owned outputs/absences; no directory scan.' })), contentType: 'application/json' });
});
async function scene(page: Page, info: TestInfo, options: { packet?: Record<string, unknown>; state?: Partial<CallbackFixtureState>; mode?: string; width?: number; height?: number; omitPair?: boolean } = {}) {
  await page.setViewportSize({ width: options.width ?? 1600, height: options.height ?? 1000 });
  const absent = info.outputPath('unused-product-playback');
  const engine = new AudioEngineController(undefined, 'controlled-callback-ui', absent), controlled = engine as unknown as Controlled;
  const native = { exitCode: null, killed: false } as unknown as ChildProcessWithoutNullStreams;
  controlled.native = native; controlled.statusValue = { ...engine.status(), mode: 'native', connected: true, driver: 'coreaudio', effectivePlaybackMode: 'shared' };
  const requests: unknown[] = []; let nativeStarts = 0, renders = 0;
  engine.start = async () => { nativeStarts++; throw new Error('Native startup is outside this fixture.'); };
  engine.render = async () => { renders++; throw new Error('Rendering is outside this fixture.'); };
  controlled.nativeCall = async (method, params) => { requests.push({ method, params }); return options.packet ?? (options.omitPair ? { sample: 0 } : { sample: 0, cpuLoad: 0.125, xruns: 7 }); };
  const before = engine.status(); await engine.transport('pause'); const after = engine.status();
  const seed: CallbackFixtureState = { audioStatus: after, pending: false, latencySamples: 256, sampleRate: 48_000, mounted: true, ...options.state };
  const s: Scene = { page, info, seed, host: { kind: 'Actual host pause/status with controlled child/RPC only; UI-only substitutions explicitly labelled', before, after, legacy: engine.snapshot(), controlledRequests: requests, nativeStarts, renders }, errors: [], geometry: [], mode: options.mode ?? 'Actual controlled Main report', absent };
  const all = scenes.get(info.testId) ?? []; all.push(s); scenes.set(info.testId, all);
  expect(nativeStarts).toBe(0); expect(renders).toBe(0); expect(requests).toHaveLength(1);
  await page.addInitScript(value => {
    window.__callbackSeed = value; window.__callbackAudio = 0; window.__callbackIpc = 0;
    window.Audio = function () { window.__callbackAudio++; throw new Error('Audio is outside this read-only fixture.'); } as unknown as typeof Audio;
    HTMLMediaElement.prototype.play = async function () { window.__callbackAudio++; throw new Error('Audio is outside this read-only fixture.'); };
  }, seed);
  page.on('pageerror', cause => s.errors.push(String(cause)));
  if (!server) throw new Error('Callback server is unavailable.');
  const html = await server.transformIndexHtml('/callback-telemetry-fixture', '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,#root{min-height:100%;height:auto!important;overflow:visible!important}.callback-fixture{padding:18px;color:var(--text);font:13px system-ui}.callback-fixture>h1{font-size:18px}.callback-fixture>p{max-width:620px;line-height:1.5}.callback-fixture-header{display:flex;justify-content:flex-end;min-height:60px;padding:12px;margin-top:16px;border:1px solid var(--line);background:var(--panel)}#callback-outside{padding:8px;border:1px solid var(--line)}</style></head><body><div id="root"></div><script type="module" src="/tests/renderer-browser/callback-telemetry-harness.tsx"></script></body></html>');
  await page.route('**/callback-telemetry-fixture', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
  await page.goto(url + '/callback-telemetry-fixture'); await page.waitForFunction(() => Boolean(window.__callbackFixture), undefined, { timeout: 10_000 }); return s;
}
async function push(page: Page, next: Partial<CallbackFixtureState>) {
  await page.evaluate(value => window.__callbackFixture.push(value), next);
  const keys = Object.keys(next); await expect.poll(async () => page.evaluate(({ wanted, keys }) => {
    const current = window.__callbackFixture.read().state;
    return keys.every(key => JSON.stringify(current[key as keyof CallbackFixtureState]) === JSON.stringify(wanted[key as keyof CallbackFixtureState]));
  }, { wanted: next, keys })).toBe(true);
}
async function open(page: Page) { await inspect(page).click(); await expect(dialog(page)).toBeVisible(); }
async function quiet(page: Page, checks = 0) { const value = await page.evaluate(() => ({ ...window.__callbackFixture.read(), audio: window.__callbackAudio, ipc: window.__callbackIpc })); expect(value.checks).toBe(checks); expect(value.outsideClicks).toBe(0); expect(value.audio).toBe(0); expect(value.ipc).toBe(0); }
async function original(page: Page, info: TestInfo, name: string) { const png = await page.screenshot({ fullPage: true }); await info.attach(name, { body: png, contentType: 'image/png' }); }

test('shows exact reported values and a rounded header without another action', async ({ page }, info) => {
  await scene(page, info); await expect(page.locator('.callback-load-label')).toHaveText('13%'); await open(page);
  await expect(dialog(page).getByText('0.125', { exact: true })).toBeVisible(); await expect(dialog(page).getByText('12.5%', { exact: true })).toBeVisible(); await expect(dialog(page).getByText('7', { exact: true })).toBeVisible();
  await expect(dialog(page)).toContainText('not continuous sampling'); await expect(dialog(page)).toContainText('hardware underruns'); await quiet(page);
});
test('distinguishes an actual zero report from unknown initial legacy values', async ({ page }, info) => {
  await scene(page, info, { packet: { sample: 0, cpuLoad: 0, xruns: 0 } }); await expect(page.locator('.callback-load-label')).toHaveText('0%'); await open(page);
  await expect(dialog(page).locator('code')).toHaveText(['0', '0%', '0']); await quiet(page);
});
test('does not reinterpret omitted legacy telemetry as measured zero', async ({ page }, info) => {
  await scene(page, info, { omitPair: true }); await expect(page.locator('.callback-load-label')).toHaveText('—'); await open(page);
  await expect(dialog(page)).toContainText('No paired callback report'); await expect(dialog(page).locator('dl')).toHaveCount(0); await quiet(page);
});
test('does not cap an overload report above one hundred percent', async ({ page }, info) => {
  await scene(page, info, { packet: { sample: 0, cpuLoad: 1.25, xruns: 42 } }); await expect(page.locator('.callback-load-label')).toHaveText('125%'); await open(page); await expect(dialog(page).locator('code')).toHaveText(['1.25', '125%', '42']); await quiet(page);
});
test('retains exact large finite ratio and safe count without displaying Infinity', async ({ page }, info) => {
  await scene(page, info, { packet: { sample: 0, cpuLoad: Number.MAX_VALUE, xruns: Number.MAX_SAFE_INTEGER } }); await expect(page.locator('.callback-load-label')).toHaveText('See report'); await open(page);
  await expect(dialog(page)).toContainText(Number.MAX_VALUE.toString()); await expect(dialog(page)).toContainText(Number.MAX_SAFE_INTEGER.toString()); await expect(dialog(page)).toContainText('Outside the numeric percentage range'); await expect(dialog(page)).not.toContainText('Infinity'); await quiet(page);
});
for (const item of [
  { name: 'pending check', state: { pending: true }, text: 'Checking engine status' },
  { name: 'status error', state: { error: 'Controlled metadata read failure.' }, text: 'Engine status could not be checked' },
  { name: 'fallback output', state: { audioStatus: { mode: 'fallback', connected: true, driver: 'offline' } }, text: 'unavailable for the current audio output' },
  { name: 'disconnected output', state: { audioStatus: { mode: 'native', connected: false, driver: 'coreaudio' } }, text: 'unavailable for the current audio output' },
  { name: 'missing status', state: { audioStatus: undefined }, text: 'unavailable for the current audio output' },
] satisfies { name: string; state: Partial<CallbackFixtureState>; text: string }[]) test('withholds data during ' + item.name, async ({ page }, info) => {
  await scene(page, info, { state: item.state, mode: 'UI-only availability substitution over controlled host result' }); await expect(page.locator('.callback-load-label')).toHaveText('—'); await open(page);
  await expect(dialog(page)).toContainText(item.text); await expect(dialog(page).locator('dl')).toHaveCount(0); await quiet(page);
});
for (const item of [
  { name: 'future version', value: { version: 2, cpuLoad: 0.5, deadlineOverruns: 2 } },
  { name: 'string ratio', value: { version: 1, cpuLoad: '0.5', deadlineOverruns: 2 } },
  { name: 'fractional count', value: { version: 1, cpuLoad: 0.5, deadlineOverruns: 2.5 } },
  { name: 'unsafe count', value: { version: 1, cpuLoad: 0.5, deadlineOverruns: Number.MAX_SAFE_INTEGER + 1 } },
  { name: 'nonfinite ratio', value: { version: 1, cpuLoad: Infinity, deadlineOverruns: 2 } },
  { name: 'extra path field', value: { version: 1, cpuLoad: 0.5, deadlineOverruns: 2, path: 'file:///inert-not-opened' } },
]) test('withholds a downstream DTO with ' + item.name, async ({ page }, info) => {
  await scene(page, info, { state: { audioStatus: { mode: 'native', connected: true, driver: 'coreaudio', callbackTelemetry: item.value } as CallbackFixtureState['audioStatus'] }, mode: 'UI-only malformed DTO substitution, not a native measurement' });
  await expect(page.locator('.callback-load-label')).toHaveText('—'); await open(page); await expect(dialog(page)).toContainText('values or version are not supported'); await expect(dialog(page).locator('dl')).toHaveCount(0); await expect(dialog(page).locator('a')).toHaveCount(0); await quiet(page);
});
test('keeps a mounted report current through availability changes without moving focus', async ({ page }, info) => {
  const s = await scene(page, info); await open(page); const body = dialog(page).getByLabel('Callback report', { exact: true }); await body.focus();
  await push(page, { pending: true }); await expect(dialog(page)).toContainText('Checking engine status'); await expect(body).toBeFocused();
  await push(page, { pending: false, audioStatus: { ...s.seed.audioStatus!, callbackTelemetry: { version: 1, cpuLoad: 0.5, deadlineOverruns: 10 } } });
  await expect(dialog(page).locator('code')).toHaveText(['0.5', '50%', '10']); await expect(body).toBeFocused(); await quiet(page);
});
test('retains the existing explicit metadata Check action and pending state', async ({ page }, info) => {
  await scene(page, info); const check = page.getByRole('button', { name: 'Check audio engine status', exact: true }); await check.click(); await expect.poll(async () => page.evaluate(() => window.__callbackFixture.read().checks)).toBe(1);
  await push(page, { pending: true }); await expect(check).toBeDisabled(); await expect(check).toHaveAttribute('aria-busy', 'true'); await expect(check).toHaveText('CHECKING');
  await open(page); await quiet(page, 1);
});
test('uses native keyboard activation, Escape and focus return without triggering Check', async ({ page }, info) => {
  await scene(page, info); await inspect(page).focus(); await page.keyboard.press('Enter'); await expect(dialog(page)).toBeVisible(); await expect(dialog(page).getByRole('button', { name: 'Close', exact: true })).toBeFocused();
  await page.keyboard.press('Escape'); await expect(dialog(page)).toHaveCount(0); await expect(inspect(page)).toBeFocused();
  await page.keyboard.press('Space'); await expect(dialog(page)).toBeVisible(); await dialog(page).getByRole('button', { name: 'Close', exact: true }).click(); await expect(inspect(page)).toBeFocused(); await quiet(page);
});
test('contains Tab focus and keeps report scrolling available in a short view', async ({ page }, info) => {
  await scene(page, info, { width: 640, height: 360 }); await open(page); const close = dialog(page).getByRole('button', { name: 'Close', exact: true }), body = dialog(page).getByLabel('Callback report', { exact: true });
  await expect(close).toBeFocused(); await page.keyboard.press('Tab'); await expect(body).toBeFocused(); await page.keyboard.press('Tab'); await expect(close).toBeFocused(); await page.keyboard.press('Shift+Tab'); await expect(body).toBeFocused();
  await body.evaluate(element => { element.scrollTop = 0; }); await page.keyboard.press('Space'); await expect.poll(async () => body.evaluate(element => element.scrollTop)).toBeGreaterThan(0); await quiet(page);
});
test('suppresses repeated activation keys and resets local disclosure on remount', async ({ page }, info) => {
  await scene(page, info); const prevented = await inspect(page).evaluate(element => { const event = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true }); element.dispatchEvent(event); return event.defaultPrevented; });
  expect(prevented).toBe(true); await expect(dialog(page)).toHaveCount(0); await open(page); await push(page, { mounted: false }); await expect(dialog(page)).toHaveCount(0); await push(page, { mounted: true }); await expect(inspect(page)).toHaveAttribute('aria-expanded', 'false'); await quiet(page);
});
test('keeps long failed-status text inert and scrollable without losing Close', async ({ page }, info) => {
  const text = 'file:///INERT-NOT-OPENED/未知狀態-'.repeat(45);
  await scene(page, info, { width: 640, height: 360, state: { error: text }, mode: 'UI-only controlled long metadata failure' }); await open(page); await expect(dialog(page)).toContainText(text); await expect(dialog(page).locator('a')).toHaveCount(0); await expect(dialog(page).getByRole('button', { name: 'Close', exact: true })).toBeInViewport();
  const body = dialog(page).getByLabel('Callback report', { exact: true }); expect(await body.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true); await quiet(page);
});
test('labels latency as an output hint and withholds nonfinite presentation', async ({ page }, info) => {
  await scene(page, info); await expect(page.locator('[title^="Output latency hint"]')).toContainText('5 ms'); await expect(page.locator('[title="Round-trip latency"]')).toHaveCount(0);
  await push(page, { latencySamples: Number.MAX_VALUE, sampleRate: Number.MIN_VALUE }); await expect(page.locator('[title^="Output latency hint"]')).toContainText('—'); await quiet(page);
});
for (const width of [1280, 640]) test('original bounded header and report layout ' + width, async ({ page }, info) => {
  const s = await scene(page, info, { width, height: width === 640 ? 360 : 1000, packet: { sample: 0, cpuLoad: 1.25, xruns: Number.MAX_SAFE_INTEGER } });
  await expect(inspect(page)).toBeInViewport(); await inspect(page).focus(); await original(page, info, 'original-callback-header-' + width + '.png'); await open(page);
  const body = dialog(page).getByLabel('Callback report', { exact: true }), close = dialog(page).getByRole('button', { name: 'Close', exact: true });
  await expect(close).toBeInViewport(); const geometry = await dialog(page).evaluate(element => { const body = element.querySelector('.callback-telemetry-body')!, report = element.querySelector('.callback-telemetry-dialog')!; const bounds = report.getBoundingClientRect(); return { viewport: { width: innerWidth, height: innerHeight }, report: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }, body: { clientWidth: body.clientWidth, scrollWidth: body.scrollWidth, clientHeight: body.clientHeight, scrollHeight: body.scrollHeight, scrollTop: body.scrollTop }, text: body.textContent }; });
  s.geometry.push(geometry); expect(geometry.body.scrollWidth).toBeLessThanOrEqual(geometry.body.clientWidth + 1); await original(page, info, 'original-callback-report-' + width + '.png');
  if (width === 640) { await dialog(page).getByText(Number.MAX_SAFE_INTEGER.toString(), { exact: true }).scrollIntoViewIfNeeded(); await expect(dialog(page).getByText(Number.MAX_SAFE_INTEGER.toString(), { exact: true })).toBeInViewport(); s.geometry.push(await body.evaluate(element => ({ selectedDeadlinePosition: true, scrollTop: element.scrollTop, clientHeight: element.clientHeight, scrollHeight: element.scrollHeight }))); await original(page, info, 'original-callback-deadline-640.png'); }
  await quiet(page);
});
