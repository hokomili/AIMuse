import { expect, test, type Page } from '@playwright/test';
import { createProject } from '@aimuse/core';
import { bundledEditorUrl, startEditorServer } from '../fixtures/editor-server';
import type { WorkspaceSnapshot } from '../../src/common/contracts';

let server: Awaited<ReturnType<typeof startEditorServer>> | undefined;
let editorUrl: string;
test.beforeAll(async () => {
  test.setTimeout(90_000);
  server = await startEditorServer();
  editorUrl = server.url;
});
test.afterAll(async () => { await server?.close(); });

async function openFailedEditor(page: Page, options: { broken?: boolean; waitForFailure?: boolean } = {}) {
  const project = createProject('song', 'Preserved recovery project');
  project.revision = 42;
  const state: WorkspaceSnapshot = {
    activeProject: project, activeProjectId: project.id,
    projects: [{ id: project.id, name: project.name, kind: project.kind, dirty: true, revision: 42 }],
    jobs: [], plugins: [], locks: [], canUndo: true, canRedo: false,
    mcp: { running: true, connectionMode: 'stdio-bridge', sessions: [] },
    transport: { status: 'stopped', tick: 0, sample: 0, loopEnabled: false, loopStartTick: 0, loopEndTick: 15_360, metronomeEnabled: true, cpuLoad: 0, xruns: 0, latencySamples: 256, graphRevision: 0 },
  };
  await page.addInitScript(({ state, broken }) => {
    const fixture = { broken, subscriptions: 0, copies: [] as unknown[], copied: undefined as unknown, mode: 'ok', resolveCopy: undefined as (() => void) | undefined, calls: [] as string[] };
    Object.defineProperty(window, '__recoveryFixture', { value: fixture });
    Object.defineProperty(window, '__canonicalRecoveryProject', { value: state.activeProject });
    Object.defineProperty(window, 'aimuse', { value: {
      bootstrap: async () => {
        fixture.calls.push('bootstrap'); const observed = structuredClone(state);
        // Keep observation admission valid, then fail inside App's render derivation.
        if (fixture.broken) (observed.activeProject as unknown as { tempoOrder: null }).tempoOrder = null;
        return observed;
      },
      getEngineStatus: async () => ({ running: true, uiAttached: true, startsAtLogin: false, startAtLoginSupported: false, mode: 'interactive', audio: { connected: false, mode: 'fallback', driver: 'offline' } }),
      onEvent: () => { fixture.subscriptions++; return () => { fixture.subscriptions--; }; },
      onNewProjectRequested: () => { fixture.subscriptions++; return () => { fixture.subscriptions--; }; },
      copyRendererDiagnostic: async (report: unknown) => {
        fixture.copies.push(structuredClone(report));
        if (fixture.mode === 'delay') await new Promise<void>(resolve => { fixture.resolveCopy = resolve; });
        if (fixture.mode === 'reject') throw new Error('private native message');
        if (fixture.mode === 'fail') return { ok: false, error: 'private native message' };
        fixture.copied = structuredClone(report); return { ok: true };
      },
    }, configurable: true });
  }, { state, broken: options.broken ?? true });
  // Only module-fault cases need the individual import URLs. For a render
  // fault, exercise the same lazy chunks that the bundled editor loads.
  await page.goto(options.broken === false ? editorUrl : bundledEditorUrl(), { waitUntil: options.waitForFailure === false ? 'domcontentloaded' : 'load' });
  if (options.waitForFailure !== false) {
    // The page load event precedes the lazy module graph and first React mount.
    await expect(page.getByRole('heading', { name: 'The editor encountered a problem' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Retry editor' })).toBeFocused();
  }
  return project;
}

async function openRecoveredEditor(page: Page) {
  const project = await openFailedEditor(page);
  await page.evaluate(() => { (window as unknown as { __recoveryFixture: { broken: boolean } }).__recoveryFixture.broken = false; });
  await page.getByRole('button', { name: 'Retry editor' }).click(); await expect(page.getByRole('tab', { name: 'Preserved recovery project' })).toBeVisible();
  return project;
}

async function throwUnhandledFailure(page: Page, source: 'window-error' | 'unhandled-rejection') {
  if (source === 'window-error') {
    await page.evaluate(() => {
      const button = document.createElement('button'); button.textContent = 'Throw fixture event';
      button.onclick = () => { button.remove(); throw new TypeError('private project bearer-secret /Users/private/error.ts'); }; document.body.append(button);
    });
    await page.getByRole('button', { name: 'Throw fixture event', exact: true }).click();
  } else await page.evaluate(() => { void Promise.reject(new RangeError('private project bearer-secret /Users/private/rejection.ts')); });
  await expect(page.getByRole('heading', { name: 'The editor encountered a problem' })).toBeVisible(); await expect(page.getByRole('button', { name: 'Retry editor' })).toBeFocused();
}

for (const source of ['window-error', 'unhandled-rejection'] as const) test(`renderer recovery contains an actual ${source} without canonical edits or automatic copying and permits explicit retry`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 800, height: 450 }); const project = await openRecoveredEditor(page); await throwUnhandledFailure(page, source);
  const read = () => page.evaluate(() => ({ project: (window as unknown as { __canonicalRecoveryProject: unknown }).__canonicalRecoveryProject, fixture: (window as unknown as { __recoveryFixture: { subscriptions: number; copies: unknown[]; calls: string[] } }).__recoveryFixture }));
  const failed = await read(); expect(failed.project).toEqual(project); expect(failed.fixture.subscriptions).toBe(0); expect(failed.fixture.copies).toEqual([]); expect(failed.fixture.calls).toEqual(['bootstrap', 'bootstrap']);
  await page.getByRole('button', { name: 'Copy diagnostics' }).click(); await expect(page.getByRole('status')).toHaveText('Diagnostics copied.');
  const diagnostic = await page.evaluate(() => (window as unknown as { __recoveryFixture: { copied: unknown } }).__recoveryFixture.copied); expect(diagnostic).toMatchObject({ errorType: source === 'window-error' ? 'TypeError' : 'RangeError', failureSource: source, components: [] }); expect(JSON.stringify(diagnostic)).not.toMatch(/private|secret|bearer|Users|message|stack/);
  if (source === 'unhandled-rejection') await testInfo.attach('editor-unhandled-recovery.png', { body: await page.screenshot(), contentType: 'image/png' });
  await page.getByRole('button', { name: 'Retry editor' }).click(); await expect(page.getByRole('tab', { name: 'Preserved recovery project' })).toBeVisible(); const retried = await read(); expect(retried.project).toEqual(project); expect(retried.fixture.subscriptions).toBe(2); expect(retried.fixture.calls).toEqual(['bootstrap', 'bootstrap', 'bootstrap']);
});

test('renderer recovery retains the first simultaneous global fault and its pending copy through later events', async ({ page }) => {
  await openRecoveredEditor(page); await page.evaluate(() => {
    window.dispatchEvent(new ErrorEvent('error', { error: new TypeError('first private fault') }));
    window.dispatchEvent(new PromiseRejectionEvent('unhandledrejection', { promise: Promise.resolve(), reason: new RangeError('second private fault') }));
  }); await expect(page.getByRole('button', { name: 'Retry editor' })).toBeFocused();
  await page.evaluate(() => { (window as unknown as { __recoveryFixture: { mode: string } }).__recoveryFixture.mode = 'delay'; }); await page.getByRole('button', { name: 'Copy diagnostics' }).click(); await expect(page.getByRole('button', { name: 'Copying diagnostics…' })).toBeDisabled();
  await page.evaluate(() => { window.dispatchEvent(new ErrorEvent('error', { error: new RangeError('later private fault') })); (window as unknown as { __recoveryFixture: { resolveCopy(): void } }).__recoveryFixture.resolveCopy(); });
  await expect(page.getByRole('status')).toHaveText('Diagnostics copied.'); expect(await page.evaluate(() => (window as unknown as { __recoveryFixture: { copied: unknown } }).__recoveryFixture.copied)).toMatchObject({ errorType: 'TypeError', failureSource: 'window-error' });
});

test('renderer recovery ignores a late global diagnostic copy after retry and a different global failure', async ({ page }) => {
  await openRecoveredEditor(page); await throwUnhandledFailure(page, 'window-error'); await page.evaluate(() => { (window as unknown as { __recoveryFixture: { mode: string } }).__recoveryFixture.mode = 'delay'; }); await page.getByRole('button', { name: 'Copy diagnostics' }).click();
  await page.getByRole('button', { name: 'Retry editor' }).click(); await expect(page.getByRole('tab', { name: 'Preserved recovery project' })).toBeVisible(); await throwUnhandledFailure(page, 'unhandled-rejection'); await expect(page.getByRole('button', { name: 'Copy diagnostics' })).toBeEnabled();
  await page.evaluate(() => { const fixture = (window as unknown as { __recoveryFixture: { mode: string; resolveCopy(): void } }).__recoveryFixture; fixture.mode = 'ok'; fixture.resolveCopy(); }); await expect(page.getByRole('status')).toBeEmpty();
  await page.getByRole('button', { name: 'Copy diagnostics' }).click(); await expect(page.getByRole('status')).toHaveText('Diagnostics copied.'); expect(await page.evaluate(() => (window as unknown as { __recoveryFixture: { copied: unknown } }).__recoveryFixture.copied)).toMatchObject({ errorType: 'RangeError', failureSource: 'unhandled-rejection' });
});

test('renderer recovery leaves handled rejections and resource error events in the current editor', async ({ page }) => {
  const project = await openRecoveredEditor(page); await page.evaluate(async () => {
    await Promise.reject(new Error('handled private fault')).catch(() => undefined);
    const target = document.createElement('img'); document.body.append(target); target.dispatchEvent(new Event('error', { bubbles: true })); target.remove();
  }); await expect(page.getByRole('tab', { name: 'Preserved recovery project' })).toBeVisible(); await expect(page.getByRole('heading', { name: 'The editor encountered a problem' })).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __canonicalRecoveryProject: unknown }).__canonicalRecoveryProject)).toEqual(project); expect(await page.evaluate(() => (window as unknown as { __recoveryFixture: { subscriptions: number; copies: unknown[]; calls: string[] } }).__recoveryFixture)).toMatchObject({ subscriptions: 2, copies: [], calls: ['bootstrap', 'bootstrap'] });
});

for (const source of ['window-error', 'unhandled-rejection'] as const) test(`renderer recovery handles a hostile ${source} payload getter without recursive failure or diagnostic data`, async ({ page }) => {
  await openRecoveredEditor(page); await page.evaluate(source => {
    const event = source === 'window-error' ? new ErrorEvent('error') : new PromiseRejectionEvent('unhandledrejection', { promise: Promise.resolve(), reason: null });
    Object.defineProperty(event, source === 'window-error' ? 'error' : 'reason', { get: () => { throw new Error('private payload getter'); } }); window.dispatchEvent(event);
  }, source); await expect(page.getByRole('button', { name: 'Retry editor' })).toBeFocused(); await page.getByRole('button', { name: 'Copy diagnostics' }).click();
  const report = await page.evaluate(() => (window as unknown as { __recoveryFixture: { copied: unknown } }).__recoveryFixture.copied); expect(report).toMatchObject({ errorType: 'Unknown', components: [], failureSource: source }); expect(JSON.stringify(report)).not.toMatch(/private|payload|getter/);
});

test('renderer recovery repeatedly remounts after global failures without retaining editor subscriptions or replaying bootstrap work', async ({ page }) => {
  const project = await openRecoveredEditor(page);
  for (const source of ['window-error', 'unhandled-rejection', 'window-error'] as const) {
    await throwUnhandledFailure(page, source); expect(await page.evaluate(() => (window as unknown as { __recoveryFixture: { subscriptions: number } }).__recoveryFixture.subscriptions)).toBe(0);
    await page.getByRole('button', { name: 'Retry editor' }).click(); await expect(page.getByRole('tab', { name: 'Preserved recovery project' })).toBeVisible(); expect(await page.evaluate(() => (window as unknown as { __recoveryFixture: { subscriptions: number } }).__recoveryFixture.subscriptions)).toBe(2);
  }
  expect(await page.evaluate(() => (window as unknown as { __canonicalRecoveryProject: unknown }).__canonicalRecoveryProject)).toEqual(project); expect(await page.evaluate(() => (window as unknown as { __recoveryFixture: { calls: string[] } }).__recoveryFixture.calls)).toEqual(Array(5).fill('bootstrap'));
});

test('renderer recovery reconnects to unchanged canonical project and cleans up subscriptions', async ({ page }) => {
  const project = await openFailedEditor(page);
  expect(await page.evaluate(() => (window as unknown as { __recoveryFixture: { subscriptions: number } }).__recoveryFixture.subscriptions)).toBe(0);
  await page.evaluate(() => { (window as unknown as { __recoveryFixture: { broken: boolean } }).__recoveryFixture.broken = false; });
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'Preserved recovery project' })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __canonicalRecoveryProject: unknown }).__canonicalRecoveryProject)).toEqual(project);
  expect(await page.evaluate(() => (window as unknown as { __recoveryFixture: { subscriptions: number } }).__recoveryFixture.subscriptions)).toBe(2);
});

test('repeated failure stays recoverable and diagnostics are copied only on request', async ({ page }, testInfo) => {
  await openFailedEditor(page);
  expect(await page.evaluate(() => (window as unknown as { __recoveryFixture: { copies: unknown[] } }).__recoveryFixture.copies)).toEqual([]);
  await page.getByRole('button', { name: 'Retry editor' }).click();
  await expect(page.getByRole('heading', { name: 'The editor encountered a problem' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry editor' })).toBeFocused();
  await page.keyboard.press('Tab'); await page.keyboard.press('Enter');
  await expect(page.getByRole('status')).toHaveText('Diagnostics copied.');
  expect(await page.evaluate(() => (window as unknown as { __recoveryFixture: { copied: unknown } }).__recoveryFixture.copied)).toMatchObject({ errorType: 'TypeError', components: ['App'] });
  await testInfo.attach('editor-recovery.png', { body: await page.screenshot(), contentType: 'image/png' });
});

for (const mode of ['fail', 'reject']) test('diagnostic copy ' + mode + ' permits retry without showing native data', async ({ page }) => {
  await openFailedEditor(page);
  await page.evaluate(mode => { (window as unknown as { __recoveryFixture: { mode: string } }).__recoveryFixture.mode = mode; }, mode);
  await page.getByRole('button', { name: 'Copy diagnostics' }).click();
  await expect(page.getByRole('status')).toHaveText('Cannot copy diagnostics. Try again.');
  await expect(page.locator('body')).not.toContainText('private native');
  await page.evaluate(() => { (window as unknown as { __recoveryFixture: { mode: string } }).__recoveryFixture.mode = 'ok'; });
  await page.getByRole('button', { name: 'Copy diagnostics' }).click();
  await expect(page.getByRole('status')).toHaveText('Diagnostics copied.');
});

test('late copy completion does not alter a later failure or prevent editor retry', async ({ page }) => {
  await openFailedEditor(page);
  await page.evaluate(() => { (window as unknown as { __recoveryFixture: { mode: string } }).__recoveryFixture.mode = 'delay'; });
  await page.getByRole('button', { name: 'Copy diagnostics' }).click();
  await expect(page.getByRole('button', { name: 'Copying diagnostics…' })).toBeDisabled();
  await page.getByRole('button', { name: 'Retry editor' }).click();
  await expect(page.getByRole('button', { name: 'Copy diagnostics' })).toBeEnabled();
  await page.evaluate(() => { (window as unknown as { __recoveryFixture: { resolveCopy: () => void } }).__recoveryFixture.resolveCopy(); });
  await expect(page.getByRole('status')).toBeEmpty();
  await page.evaluate(() => { (window as unknown as { __recoveryFixture: { broken: boolean } }).__recoveryFixture.broken = false; });
  await page.getByRole('button', { name: 'Retry editor' }).click();
  await expect(page.getByRole('tab', { name: 'Preserved recovery project' })).toBeVisible();
});

async function readBootstrapRecovery(page: Page) {
  return page.evaluate(() => {
    const fixture = window as unknown as { __canonicalRecoveryProject: unknown; __recoveryFixture: { subscriptions: number; copies: unknown[]; copied?: unknown; calls: string[] } };
    return { project: fixture.__canonicalRecoveryProject, fixture: fixture.__recoveryFixture };
  });
}
const appModuleRequest = (url: URL) => url.origin === editorUrl && url.pathname === '/src/renderer/App.tsx';
const failedAppModule = "window.__bootstrapModuleEvaluated = true; throw new TypeError('private project app-module bearer-secret /Users/private/source.ts'); export function App() { return null; }";

for (const kind of ['evaluation', 'syntax'] as const) test(`editor bootstrap contains an ${kind} failure before any workspace observation with private recovery`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 800, height: 450 }); await page.route(appModuleRequest, route => route.fulfill({ status: 200, contentType: 'text/javascript', body: kind === 'evaluation' ? failedAppModule : 'export function App( {' })); const project = await openFailedEditor(page, { broken: false }); const before = await readBootstrapRecovery(page); expect(before.project).toEqual(project); expect(before.fixture).toMatchObject({ subscriptions: 0, calls: [], copies: [] });
  await expect(page.locator('body')).not.toContainText('bearer-secret'); await expect(page.locator('body')).not.toContainText('/Users/private'); if (kind === 'evaluation') await testInfo.attach('editor-app-load-recovery.png', { body: await page.screenshot(), contentType: 'image/png' });
  await page.getByRole('button', { name: 'Copy diagnostics', exact: true }).click(); await expect(page.getByRole('status')).toHaveText('Diagnostics copied.'); const after = await readBootstrapRecovery(page); expect(after.fixture.copied).toMatchObject({ format: 'aimuse-editor-diagnostic', version: 1, errorType: kind === 'evaluation' ? 'TypeError' : 'SyntaxError', components: [] }); expect(JSON.stringify(after.fixture.copied)).not.toMatch(/bearer-secret|private|message|stack|source\.ts/); expect(after.project).toEqual(project); expect(after.fixture.calls).toEqual([]);
});

test('editor bootstrap contains an App fetch failure without starting project observations', async ({ page }) => {
  let requests = 0; await page.route(appModuleRequest, route => { requests++; return route.abort('failed'); }); const project = await openFailedEditor(page, { broken: false }); expect(requests).toBe(1); const state = await readBootstrapRecovery(page); expect(state.project).toEqual(project); expect(state.fixture).toMatchObject({ subscriptions: 0, calls: [], copies: [] }); await expect(page.getByRole('button', { name: 'Reload editor', exact: true })).toBeEnabled();
});

test('editor bootstrap repeats a cached module fault on Retry and permits explicit page Reload after the module is repaired', async ({ page }) => {
  let broken = true; let requests = 0; await page.route(appModuleRequest, route => { requests++; return broken ? route.fulfill({ status: 200, contentType: 'text/javascript', body: failedAppModule }) : route.continue(); }); const project = await openFailedEditor(page, { broken: false });
  await page.getByRole('button', { name: 'Copy diagnostics', exact: true }).click(); const first = (await readBootstrapRecovery(page)).fixture.copied; await page.getByRole('button', { name: 'Retry editor', exact: true }).click(); await expect(page.getByRole('button', { name: 'Copy diagnostics', exact: true })).toBeEnabled(); await expect(page.getByRole('button', { name: 'Retry editor', exact: true })).toBeFocused(); expect(requests).toBe(1); expect((await readBootstrapRecovery(page)).fixture.calls).toEqual([]); expect((await readBootstrapRecovery(page)).fixture.copied).toEqual(first);
  broken = false; await Promise.all([page.waitForEvent('framenavigated', frame => frame === page.mainFrame()), page.getByRole('button', { name: 'Reload editor', exact: true }).click()]); await expect(page.getByRole('tab', { name: 'Preserved recovery project' })).toBeVisible(); const after = await readBootstrapRecovery(page); expect(after.project).toEqual(project); expect(after.fixture).toMatchObject({ subscriptions: 2, calls: ['bootstrap'], copies: [] }); expect(requests).toBe(2);
});

test('editor bootstrap ignores a late module fault after a first global failure and preserves its diagnostic', async ({ page }) => {
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); await page.route(appModuleRequest, async route => { await gate; await route.fulfill({ status: 200, contentType: 'text/javascript', body: failedAppModule }); }); const project = await openFailedEditor(page, { broken: false, waitForFailure: false });
  try {
    await expect(page.getByRole('status', { name: 'Loading editor', exact: true })).toBeVisible(); expect((await readBootstrapRecovery(page)).fixture.calls).toEqual([]); await page.evaluate(() => window.dispatchEvent(new ErrorEvent('error', { error: new RangeError('private first startup error') }))); await expect(page.getByRole('button', { name: 'Retry editor', exact: true })).toBeFocused(); await page.getByRole('button', { name: 'Copy diagnostics', exact: true }).click(); const first = (await readBootstrapRecovery(page)).fixture.copied; expect(first).toMatchObject({ errorType: 'RangeError', failureSource: 'window-error', components: [] }); release(); await expect.poll(() => page.evaluate(() => (window as unknown as { __bootstrapModuleEvaluated?: boolean }).__bootstrapModuleEvaluated)).toBe(true); await page.getByRole('button', { name: 'Copy diagnostics', exact: true }).click(); const after = await readBootstrapRecovery(page); expect(after.fixture.copies).toEqual([first, first]); expect(after.project).toEqual(project); expect(after.fixture).toMatchObject({ subscriptions: 0, calls: [] });
  } finally { release(); }
});

test('editor bootstrap loads one current App after Retry while the prior module request is still pending', async ({ page }) => {
  let release!: () => void; let requests = 0; const gate = new Promise<void>(resolve => { release = resolve; }); await page.route(appModuleRequest, async route => { requests++; await gate; await route.continue(); }); const project = await openFailedEditor(page, { broken: false, waitForFailure: false });
  try {
    await expect(page.getByRole('status', { name: 'Loading editor', exact: true })).toBeVisible(); await page.evaluate(() => window.dispatchEvent(new ErrorEvent('error', { error: new RangeError('private pending startup error') }))); await expect(page.getByRole('button', { name: 'Retry editor', exact: true })).toBeFocused(); await page.getByRole('button', { name: 'Retry editor', exact: true }).click(); await expect(page.getByRole('status', { name: 'Loading editor', exact: true })).toBeVisible(); release(); await expect(page.getByRole('tab', { name: 'Preserved recovery project' })).toBeVisible(); const after = await readBootstrapRecovery(page); expect(after.project).toEqual(project); expect(after.fixture).toMatchObject({ subscriptions: 2, calls: ['bootstrap'], copies: [] }); expect(requests).toBe(1);
  } finally { release(); }
});

const rendererEntryRequest = (url: URL) => url.origin === editorUrl && url.pathname === '/src/renderer/main.tsx';
const earlyLoaderRequest = (url: URL) => url.origin === editorUrl && url.pathname === '/src/renderer/entry.ts';

test('early editor entry contains a main fetch failure before the React boundary with a usable private Reload surface', async ({ page }) => {
  let requests = 0; await page.route(rendererEntryRequest, route => { requests++; return route.abort('failed'); }); const project = await openFailedEditor(page, { broken: false, waitForFailure: false }); await expect(page.getByRole('heading', { name: 'The editor could not start', exact: true })).toBeVisible({ timeout: 750 }); const reload = page.getByRole('link', { name: 'Reload editor', exact: true }); await expect(reload).toBeFocused(); expect(requests).toBe(1); const state = await readBootstrapRecovery(page); expect(state.project).toEqual(project); expect(state.fixture).toMatchObject({ subscriptions: 0, calls: [], copies: [] }); await expect(page.locator('body')).not.toContainText('Private');
});

test('early editor entry contains a main parse failure before any React or workspace observation', async ({ page }) => {
  await page.route(rendererEntryRequest, route => route.fulfill({ status: 200, contentType: 'text/javascript', body: 'export function Broken( {' })); const project = await openFailedEditor(page, { broken: false, waitForFailure: false }); await expect(page.getByRole('heading', { name: 'The editor could not start', exact: true })).toBeVisible({ timeout: 750 }); await expect(page.getByRole('link', { name: 'Reload editor', exact: true })).toBeFocused(); const state = await readBootstrapRecovery(page); expect(state.project).toEqual(project); expect(state.fixture).toMatchObject({ subscriptions: 0, calls: [], copies: [] });
});

const failedRendererEntry = "window.__entryModuleEvaluated = true; throw new TypeError('private entry bearer-secret /Users/private/entry.ts'); export {};";

test('early editor entry keeps an evaluation failure private and starts no workspace or clipboard work', async ({ page }) => {
  await page.route(rendererEntryRequest, route => route.fulfill({ status: 200, contentType: 'text/javascript', body: failedRendererEntry })); const project = await openFailedEditor(page, { broken: false, waitForFailure: false }); await expect(page.getByRole('heading', { name: 'The editor could not start', exact: true })).toBeVisible(); await expect(page.locator('body')).not.toContainText('bearer-secret'); await expect(page.locator('body')).not.toContainText('/Users/private'); const state = await readBootstrapRecovery(page); expect(state.project).toEqual(project); expect(state.fixture).toMatchObject({ subscriptions: 0, calls: [], copies: [] }); expect(await page.evaluate(() => (window as unknown as { __entryModuleEvaluated?: boolean }).__entryModuleEvaluated)).toBe(true);
});

test('early editor entry contains an actual React dependency fetch failure before the framework mounts', async ({ page }) => {
  const intercepted: string[] = []; await page.route(url => url.origin === editorUrl && (url.pathname.endsWith('/react.js') || url.pathname.endsWith('/react-dom_client.js') || url.pathname.includes('/react/') && url.pathname.endsWith('/index.js')), route => { intercepted.push(new URL(route.request().url()).pathname); return route.abort('failed'); }); const project = await openFailedEditor(page, { broken: false, waitForFailure: false }); await expect(page.getByRole('heading', { name: 'The editor could not start', exact: true })).toBeVisible(); expect(intercepted.length).toBeGreaterThan(0); await expect(page.getByRole('link', { name: 'Reload editor', exact: true })).toBeFocused(); const state = await readBootstrapRecovery(page); expect(state.project).toEqual(project); expect(state.fixture).toMatchObject({ subscriptions: 0, calls: [], copies: [] });
});

for (const fault of ['fetch', 'parse'] as const) test('early editor entry retains a static keyboard Reload link after the tiny loader itself fails to ' + fault, async ({ page }) => {
  let broken = true; let requests = 0; await page.route(earlyLoaderRequest, route => { requests++; return broken ? fault === 'fetch' ? route.abort('failed') : route.fulfill({ status: 200, contentType: 'text/javascript', body: 'export function Broken( {' }) : route.continue(); }); const project = await openFailedEditor(page, { broken: false, waitForFailure: false }); await expect(page.getByRole('heading', { name: 'Loading editor', exact: true })).toBeVisible(); const reload = page.getByRole('link', { name: 'Reload editor', exact: true }); await page.keyboard.press('Tab'); await expect(reload).toBeFocused(); const before = await readBootstrapRecovery(page); expect(before.fixture).toMatchObject({ subscriptions: 0, calls: [], copies: [] }); broken = false;
  await Promise.all([page.waitForEvent('framenavigated', frame => frame === page.mainFrame()), reload.press('Enter')]); await expect(page.getByRole('tab', { name: 'Preserved recovery project', exact: true })).toBeVisible(); expect(requests).toBe(2); const after = await readBootstrapRecovery(page); expect(after.project).toEqual(project); expect(after.fixture).toMatchObject({ subscriptions: 2, calls: ['bootstrap'], copies: [] }); await expect(page.locator('#editor-startup')).toHaveCount(0);
});

test('early editor entry Reload creates a fresh realm after a cached fault even with a fragment URL', async ({ page }) => {
  let broken = true; let requests = 0; await page.route(rendererEntryRequest, route => { requests++; return broken ? route.fulfill({ status: 200, contentType: 'text/javascript', body: failedRendererEntry }) : route.continue(); }); const project = await openFailedEditor(page, { broken: false, waitForFailure: false }); await expect(page.getByRole('heading', { name: 'The editor could not start', exact: true })).toBeVisible(); await page.evaluate(() => history.replaceState(null, '', '#startup-fragment')); broken = false; const reload = page.getByRole('link', { name: 'Reload editor', exact: true });
  await Promise.all([page.waitForEvent('framenavigated', frame => frame === page.mainFrame()), reload.press('Enter')]); await expect(page.getByRole('tab', { name: 'Preserved recovery project', exact: true })).toBeVisible(); expect(requests).toBe(2); const after = await readBootstrapRecovery(page); expect(after.project).toEqual(project); expect(after.fixture).toMatchObject({ subscriptions: 2, calls: ['bootstrap'], copies: [] });
});

for (const retirement of ['pagehide', 'replacement'] as const) test('early editor entry ignores a held failure after ' + retirement + ' without replacing current content or focus', async ({ page }) => {
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); await page.route(rendererEntryRequest, async route => { await gate; await route.fulfill({ status: 200, contentType: 'text/javascript', body: failedRendererEntry }); }); const project = await openFailedEditor(page, { broken: false, waitForFailure: false });
  try { await expect(page.getByRole('heading', { name: 'Loading editor', exact: true })).toBeVisible(); if (retirement === 'pagehide') await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide'))); else await page.evaluate(() => { const current = document.createElement('main'); const heading = document.createElement('h1'); heading.textContent = 'Current page'; const button = document.createElement('button'); button.textContent = 'Current page control'; current.append(heading, button); document.getElementById('root')!.replaceChildren(current); button.focus(); }); release(); await expect.poll(() => page.evaluate(() => (window as unknown as { __entryModuleEvaluated?: boolean }).__entryModuleEvaluated)).toBe(true); await expect(page.getByRole('heading', { name: retirement === 'pagehide' ? 'Loading editor' : 'Current page', exact: true })).toBeVisible(); if (retirement === 'replacement') await expect(page.getByRole('button', { name: 'Current page control', exact: true })).toBeFocused(); await expect(page.getByRole('heading', { name: 'The editor could not start', exact: true })).toHaveCount(0); const after = await readBootstrapRecovery(page); expect(after.project).toEqual(project); expect(after.fixture).toMatchObject({ subscriptions: 0, calls: [], copies: [] }); } finally { release(); }
});

test('early editor entry reports its current fault without stealing focus from a later field', async ({ page }) => {
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); await page.route(rendererEntryRequest, async route => { await gate; await route.fulfill({ status: 200, contentType: 'text/javascript', body: failedRendererEntry }); }); await openFailedEditor(page, { broken: false, waitForFailure: false });
  try { await expect(page.getByRole('heading', { name: 'Loading editor', exact: true })).toBeVisible(); await page.evaluate(() => { const field = document.createElement('input'); field.setAttribute('aria-label', 'Current field'); document.body.append(field); field.focus(); }); release(); await expect(page.getByRole('heading', { name: 'The editor could not start', exact: true })).toBeVisible(); await expect(page.getByLabel('Current field', { exact: true })).toBeFocused(); } finally { release(); }
});

for (const width of [800, 640]) test('early editor entry keeps the fixed failure and keyboard Reload within a compact ' + width + ' viewport', async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height: width === 800 ? 450 : 360 }); await page.route(rendererEntryRequest, route => route.abort('failed')); await openFailedEditor(page, { broken: false, waitForFailure: false }); await expect(page.getByRole('heading', { name: 'The editor could not start', exact: true })).toBeVisible(); const reload = page.getByRole('link', { name: 'Reload editor', exact: true }); await expect(reload).toBeFocused(); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true); const box = await reload.boundingBox(); expect(box).toBeTruthy(); expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.x + box!.width).toBeLessThanOrEqual(width); expect(box!.y + box!.height).toBeLessThanOrEqual(width === 800 ? 450 : 360); await testInfo.attach('early-editor-entry-' + width + '.png', { body: await page.screenshot(), contentType: 'image/png' });
});

test('early editor entry keeps its static Reload usable in forced colors', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 640, height: 360 }); await page.emulateMedia({ forcedColors: 'active' }); await page.route(earlyLoaderRequest, route => route.abort('failed')); await openFailedEditor(page, { broken: false, waitForFailure: false }); await expect(page.getByRole('heading', { name: 'Loading editor', exact: true })).toBeVisible(); await page.keyboard.press('Tab'); await expect(page.getByRole('link', { name: 'Reload editor', exact: true })).toBeFocused(); expect(await page.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(true); await testInfo.attach('early-editor-entry-forced-640.png', { body: await page.screenshot(), contentType: 'image/png' });
});
