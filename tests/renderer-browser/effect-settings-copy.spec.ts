import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { HUMAN_ACTOR, applyHistoryPatches, applyProjectTransaction, createProject, validateProjectIntegrity, validateTransaction, type AIMuseProject, type AutomationLane, type BuiltinDeviceKind, type ProjectOperation, type ProjectTransaction, type ReducerResult } from '@aimuse/core';
import { entity, makeBuiltinDevice, transaction, type UiEditOptions } from '../../src/renderer/editor-helpers';
import type { CopyEditorSeed, CopyEditorState } from './effect-settings-copy-harness';

const run = process.env.AIMUSE_EFFECT_COPY_EDITOR_ROOT;
if (!run) throw new Error('Explicit owned effect-copy editor run root required.');
const root: string = run;
let server: ViteDevServer, editorUrl: string;
type Meta = { path: string; bytes: number; sha256: string };
type Mode = 'commit' | 'false' | 'throw' | 'hidden-false';
type Control = { mode: Mode; hold: boolean; aborted: boolean; released: boolean; enter(): void; entered: Promise<void>; release(): void; wait: Promise<void> };
type Scene = { page: Page; initial: CopyEditorSeed; projects: Map<string, AIMuseProject>; sourceId: string; peerId: string; secondId: string; secondSourceId: string; controls: Control[]; allControls: Control[]; requests: { edit: ProjectTransaction; options?: UiEditOptions; mode: Mode; status: string; error?: string }[]; pending: number; changes: unknown[]; originals: Meta[]; last?: ReducerResult };
const scenes = new Map<string, Scene>(), files: Meta[] = [], declared: string[] = [];
const hash = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const meta = async (path: string): Promise<Meta> => { const b = await readFile(path); return { path, bytes: b.length, sha256: hash(b) }; };
const profilePath = (title: string) => join(root, 'profiles', hash(title).slice(0, 24) + '.json');
function check(title: string, body: (args: { page: Page }, info: TestInfo) => Promise<void>) { declared.push(title); test(title, body); }
function control(s: Scene, mode: Mode = 'commit', hold = false): Control {
  let enter!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => { enter = resolve; }), wait = new Promise<void>(resolve => { release = resolve; });
  const c: Control = { mode, hold, aborted: false, released: false, enter, entered, wait, release: () => { c.released = true; release(); } };
  s.controls.push(c); s.allControls.push(c); return c;
}
async function until(predicate: () => boolean) {
  const end = Date.now() + 5000;
  while (!predicate()) { if (Date.now() > end) throw new Error('Controlled copy delivery did not settle.'); await new Promise<void>(resolve => setTimeout(resolve, 5)); }
}
test.beforeAll(async () => {
  await mkdir(join(root, 'profiles'), { recursive: true });
  server = await createServer({ configFile: resolve('vite.renderer.config.ts'), logLevel: 'silent', server: { host: '127.0.0.1', port: 0, watch: null }, optimizeDeps: { entries: ['tests/renderer-browser/effect-settings-copy-harness.tsx'] } });
  await server.listen(); const address = server.httpServer?.address(); if (!address || typeof address === 'string') throw new Error('Effect-copy fixture did not bind.');
  editorUrl = 'http://127.0.0.1:' + address.port;
});
test.afterEach(async ({ page }, info) => {
  const s = scenes.get(info.testId), beforeCleanup = await page.evaluate(() => window.__effectCopyHarness?.get()).catch(error => ({ unavailable: String(error) }));
  if (s) { for (const c of s.allControls) if (c.hold && !c.released) { c.aborted = true; c.release(); } await until(() => s.pending === 0); }
  const final = await page.evaluate(() => ({ state: window.__effectCopyHarness?.get(), transportKeys: window.__effectCopyTransportKeys, unexpected: window.__effectCopyUnexpected })).catch(error => ({ unavailable: String(error) }));
  const path = profilePath(info.title), bytes = Buffer.from(JSON.stringify({ title: info.title, initial: s?.initial, requests: s?.requests, actualCoreProjects: s ? [...s.projects.values()] : [], changes: s?.changes, originals: s?.originals, beforeCleanup, final, errors: info.errors, qualification: 'Actual DeviceCard/copy/ModalDialog/shared hooks/styles plus controlled exposed Node Core validation/reduction/history. No actual Main/Workspace/IPC/MCP/native/device/audio/formal acceptance. Held deliveries not explicitly released by the case are released false only for fixture teardown; this is not product cancellation.' }, null, 2) + '\n');
  await writeFile(path, bytes, { flag: 'wx' }); files.push({ path, bytes: bytes.length, sha256: hash(bytes) }); await info.attach('effect-copy-input-and-result', { path, contentType: 'application/json' });
});
test.afterAll(async () => {
  if (server) await server.close();
  if (declared.length !== 26 || new Set(declared).size !== declared.length) throw new Error('Effect-copy declaration inventory mismatch.');
  await writeFile(join(root, 'effect-copy-case-subjects.json'), JSON.stringify({ declared: declared.map(title => ({ title, profile: profilePath(title) })), files, qualification: '26 browser cases distinguished by interaction, exact explicit observer paths, no old suite or evidence-root scan.' }, null, 2) + '\n', { flag: 'wx' });
});
function fixture(kind: BuiltinDeviceKind = 'utility', customize?: (source: ReturnType<typeof makeBuiltinDevice>, project: AIMuseProject) => void): CopyEditorSeed & { peerId: string; secondSourceId: string } {
  const first = createProject('song', 'Copy source project'), trackId = first.trackOrder[0], source = makeBuiltinDevice(trackId, kind), peer = makeBuiltinDevice(trackId, 'eq');
  if (customize) customize(source, first);
  const seeded = applyProjectTransaction(first, transaction(first, 'Seed first chain', [source, peer].map(device => ({ kind: 'device.add', device })))).project;
  const second = createProject('song', 'Independent copy project'), secondSource = makeBuiltinDevice(second.trackOrder[0], 'utility');
  const seededSecond = applyProjectTransaction(second, transaction(second, 'Seed second chain', [{ kind: 'device.add', device: secondSource }])).project;
  return { projects: [seeded, seededSecond], projectId: seeded.id, deviceId: source.id, peerId: peer.id, secondSourceId: secondSource.id };
}
async function open(page: Page, info: TestInfo, input = fixture()): Promise<Scene> {
  const initial: CopyEditorSeed = { projects: structuredClone(input.projects), projectId: input.projectId, deviceId: input.deviceId };
  const s: Scene = { page, initial, projects: new Map(input.projects.map(p => [p.id, structuredClone(p)])), sourceId: input.deviceId, peerId: input.peerId, secondId: input.projects[1].id, secondSourceId: input.secondSourceId, controls: [], allControls: [], requests: [], pending: 0, changes: [], originals: [] };
  scenes.set(info.testId, s);
  await page.exposeFunction('__effectCopyBridge', async ({ edit, options }: { edit: ProjectTransaction; options?: UiEditOptions }) => {
    const c = s.controls.shift(), mode = c?.mode ?? 'commit';
    const record = { edit: structuredClone(edit), options: structuredClone(options), mode, status: 'pending' } as Scene['requests'][number]; s.requests.push(record); s.pending++; c?.enter();
    try {
      if (c?.hold) await c.wait;
      if (c?.aborted) { record.status = 'Fixture teardown false'; return { accepted: false }; }
      if (options?.preserveRevisions !== true) throw new Error('Actual device wrapper lost preserved revisions.');
      if (mode === 'throw') throw new Error('Controlled copy delivery exception.');
      const current = s.projects.get(edit.projectId); if (!current) throw new Error('Controlled project is closed.');
      if (mode === 'false') { record.status = 'Not confirmed without Core execution'; return { accepted: false, project: current }; }
      try {
        const result = applyProjectTransaction(current, validateTransaction(edit), { authenticatedActor: HUMAN_ACTOR }); validateProjectIntegrity(result.project); s.projects.set(edit.projectId, result.project); s.last = result;
        record.status = mode === 'hidden-false' ? 'Core committed; acknowledgment/snapshot withheld' : 'Core committed';
        return mode === 'hidden-false' ? { accepted: false } : { accepted: true, project: result.project };
      } catch (error) {
        record.status = 'Core refused'; record.error = error instanceof Error ? error.message : String(error); return { accepted: false, project: s.projects.get(edit.projectId) };
      }
    } catch (error) { record.status = 'Delivery threw'; record.error = String(error); throw error; }
    finally { s.pending--; }
  });
  await page.addInitScript(value => {
    window.__effectCopySeed = value; window.__effectCopyTransportKeys = 0; window.__effectCopyUnexpected = [];
    Object.defineProperty(window, 'aimuse', { configurable: true, value: new Proxy({}, { get: (_target, key) => () => { window.__effectCopyUnexpected.push(String(key)); throw new Error('Native/IPC outside this headless fixture: ' + String(key)); } }) });
  }, initial);
  const html = await server.transformIndexHtml('/__effect-copy-fixture', '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#0e1015"><div id="root"></div><script type="module" src="/tests/renderer-browser/effect-settings-copy-harness.tsx"></script></body></html>');
  await page.route('**/__effect-copy-fixture', route => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto(editorUrl + '/__effect-copy-fixture'); await page.waitForFunction(() => Boolean(window.__effectCopyHarness));
  const shapes = () => page.evaluate(() => window.__effectCopyHarness.get().projects.map(p => ({ id: p.id, devices: JSON.stringify(p.devices, (_key, value) => value === undefined ? { unset: true } : value) })));
  const before = await shapes(), expected = initial.projects.map(p => ({ id: p.id, devices: JSON.stringify(p.devices, (_key, value) => value === undefined ? { unset: true } : value) }));
  // addInitScript arguments use a JSON initializer; hydrate the exact structured
  // Node fixture before any review so later evaluate/bridge publications do not
  // introduce own-undefined fields as an unrelated source change.
  await page.evaluate(values => { for (const p of values) window.__effectCopyHarness.publish(p); }, initial.projects);
  await expect.poll(shapes).toEqual(expected);
  const after = await shapes();
  s.changes.push({ kind: 'Fixture initial structured-clone alignment before any review, not a product edit or read.', before: before.map(p => ({ id: p.id, sha256: hash(p.devices) })), expected: expected.map(p => ({ id: p.id, sha256: hash(p.devices) })), after: after.map(p => ({ id: p.id, sha256: hash(p.devices) })), exactDeviceShapeAfterHydration: true });
  await expect(page.locator('.device-card')).toHaveCount(1);
  return s;
}
const view = (s: Scene): Promise<CopyEditorState> => s.page.evaluate(() => window.__effectCopyHarness.get());
const current = (s: Scene, id = s.initial.projectId) => { const p = s.projects.get(id); if (!p) throw new Error('Missing controlled project.'); return p; };
const copyButton = (s: Scene) => s.page.getByRole('button', { name: 'Copy ' + current(s).devices[s.sourceId].name + ' settings', exact: true });
const addButton = (s: Scene) => s.page.getByRole('button', { name: 'Add settings copy', exact: true });
const dialog = (s: Scene) => s.page.getByRole('dialog', { name: 'Copy effect settings', exact: true });
const status = (s: Scene) => s.page.getByRole('status', { name: 'Effect settings copy request', exact: true });
async function review(s: Scene) { await copyButton(s).click(); await expect(dialog(s)).toBeVisible(); await expect(addButton(s)).toBeEnabled(); }
async function push(s: Scene, value = current(s)) { await s.page.evaluate(p => window.__effectCopyHarness.publish(p), value); await expect.poll(async () => (await view(s)).projects.find(p => p.id === value.id)?.revision).toBe(value.revision); }
function commit(s: Scene, operations: ProjectOperation[], id = s.initial.projectId) { const p = current(s, id), next = applyProjectTransaction(p, transaction(p, 'Controlled independent edit', operations)).project; s.projects.set(id, next); s.changes.push({ kind: 'Actual Node Core peer edit', operations }); return next; }
async function replace(s: Scene, edit: (project: AIMuseProject) => void) { const p = structuredClone(current(s)); edit(p); validateProjectIntegrity(p); s.projects.set(p.id, p); s.changes.push({ kind: 'Explicit controlled valid metadata substitution', sha256: hash(JSON.stringify(p)) }); await push(s, p); }
async function original(s: Scene, info: TestInfo, name: string) { const path = info.outputPath(name + '.png'); await s.page.screenshot({ path, animations: 'disabled' }); const m = await meta(path); s.originals.push(m); await info.attach(name, { path, contentType: 'image/png' }); }
function added(s: Scene) { const initial = s.initial.projects[0]; return Object.keys(current(s).devices).filter(id => !initial.devices[id]); }

check('review and ordinary keyboard focus send no edit before explicit confirmation', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 1000 }); const s = await open(page, info); await original(s, info, 'device-card-desktop');
  await review(s); await original(s, info, 'settings-review-desktop');
  await expect(dialog(s)).toContainText('Automation lanes and sidechain routing stay with the original'); await expect(status(s)).toContainText('No copy request');
  const close = page.getByRole('button', { name: 'Close', exact: true }); await expect(close).toBeFocused(); await page.keyboard.press('Tab'); await expect(addButton(s)).toBeFocused(); await page.keyboard.press('Tab'); await expect(page.getByLabel('Effect settings review', { exact: true })).toBeFocused();
  await page.keyboard.press('Escape'); await expect(dialog(s)).toHaveCount(0); await expect(copyButton(s)).toBeFocused(); expect(s.requests).toHaveLength(0); expect((await view(s)).applyCalls).toBe(0);
  expect(await page.evaluate(() => window.__effectCopyUnexpected)).toEqual([]);
});
check('actual card copies exact static settings and retains automation sidechains and ordinary accepted history', async ({ page }, info) => {
  const input = fixture('compressor'), p = input.projects[0], source = p.devices[input.deviceId], point = { ...entity('point'), tick: 0, value: 0.5, curve: 'hold' as const };
  const lane: AutomationLane = { ...entity('lane'), trackId: source.trackId, target: { kind: 'device', deviceId: source.id, parameterId: 'threshold' }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true };
  const route = { ...entity('sidechain'), sourceTrackId: p.trackOrder[1], destinationDeviceId: source.id, busIndex: 0, enabled: true };
  input.projects[0] = applyProjectTransaction(p, transaction(p, 'Original controls', [{ kind: 'automation.lane.add', lane }, { kind: 'sidechain.upsert', route }])).project;
  const s = await open(page, info, input), before = structuredClone(current(s)); await review(s); await addButton(s).click(); await expect(status(s)).toContainText('acknowledged'); expect(s.requests).toHaveLength(1);
  const request = s.requests[0], op = request.edit.operations[0]; if (op.kind !== 'device.add') throw new Error('Expected one ordinary addition.');
  expect(request.options).toEqual({ preserveRevisions: true }); expect(request.edit.label).toBe('Copy effect settings'); expect(request.edit.operations).toHaveLength(1); expect(op.expectedSourceDevice).toEqual({ deviceId: source.id, revision: before.devices[source.id].revision, createdAt: before.devices[source.id].createdAt }); expect(op.expectedDestinationOrder).toEqual(before.tracks[source.trackId].deviceIds);
  const after = current(s); expect(after.devices[source.id]).toEqual(before.devices[source.id]); expect(after.devices[op.device.id].parameters).toEqual(before.devices[source.id].parameters); expect(after.automationLanes).toEqual(before.automationLanes); expect(after.sidechains).toEqual(before.sidechains); expect(added(s)).toEqual([op.device.id]);
  if (!s.last) throw new Error('Actual Core history missing.'); const result = s.last;
  const undone = applyHistoryPatches(after, result.inversePatches, HUMAN_ACTOR, 'Fixture Undo accepted copy', 'undo', result.patches); s.projects.set(undone.id, undone); await push(s); expect(undone.devices[op.device.id]).toBeUndefined();
  const redone = applyHistoryPatches(undone, result.patches, HUMAN_ACTOR, 'Fixture Redo accepted copy', 'redo', result.inversePatches); s.projects.set(redone.id, redone); await push(s); expect(redone.devices[op.device.id].parameters).toEqual(after.devices[op.device.id].parameters); expect(redone.devices[op.device.id].createdAt).toBe(after.devices[op.device.id].createdAt); expect(s.requests).toHaveLength(1);
});
check('long inert names exact bounds defaults flags and bypass remain reviewable without a long transaction label', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  const name = ('<img src=x onerror=alert(1)> Authored effect ').repeat(20).slice(0, 500);
  const input = fixture('utility', source => { source.name = name; source.bypassed = true; source.presetName = 'Authored preset'; Object.assign(source.parameters.gain, { value: -3, min: -8, max: 2, defaultValue: -1, unit: 'dB', automatable: false }); });
  const s = await open(page, info, input); await review(s); await page.getByText('Copied parameter settings (2)', { exact: true }).click(); await expect(dialog(s)).toContainText(name); await expect(dialog(s)).toContainText('Value -3 dB'); await expect(dialog(s)).toContainText('Range -8 to 2'); await expect(dialog(s)).toContainText('Automation available: No'); expect(await page.locator('img').count()).toBe(0); await original(s, info, 'long-settings-review');
  expect(await page.locator('.effect-copy-dialog').evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true); await addButton(s).click(); await expect(status(s)).toContainText('acknowledged'); expect(s.requests[0].edit.label).toBe('Copy effect settings'); const id = added(s)[0]; expect(current(s).devices[id].name).toBe(name); expect(current(s).devices[id].bypassed).toBe(true);
});
// Core exercises every effectSettingsCopyIssue. Keep the three distinct UI paths.
for (const issue of ['sampler', 'vst3', 'opaque'] as const) check('no settings-copy entry for ' + issue, async ({ page }, info) => {
  const input = fixture(issue === 'sampler' ? 'sampler' : 'utility', source => {
    if (issue === 'vst3') { source.format = 'vst3'; delete source.builtinKind; }
  });
  const s = await open(page, info, input);
  if (issue === 'opaque') { const p = structuredClone(current(s)); p.devices[s.sourceId].stateAssetId = 'asset_controlled_opaque'; s.changes.push({ kind: 'Controlled UI-only opaque source descriptor; not a valid asset/render subject.' }); await page.evaluate(p => window.__effectCopyHarness.publish(p), p); }
  await expect(page.getByRole('button', { name: /Copy .* settings/ })).toHaveCount(0); expect(s.requests).toHaveLength(0);
});
const stale = ['source revision', 'source creation', 'project creation', 'track creation', 'chain order', 'source owner'] as const;
for (const kind of stale) check('captured review does not follow changed ' + kind, async ({ page }, info) => {
  const s = await open(page, info); await review(s); const source = current(s).devices[s.sourceId];
  if (kind === 'source revision') await push(s, commit(s, [{ kind: 'device.parameter.set', deviceId: source.id, parameterId: 'gain', value: -3 }]));
  else if (kind === 'chain order') await push(s, commit(s, [{ kind: 'device.move', deviceId: s.peerId, trackId: source.trackId, index: 0 }]));
  else if (kind === 'source owner') await push(s, commit(s, [{ kind: 'device.move', deviceId: source.id, trackId: current(s).trackOrder[1], index: 0 }]));
  else await replace(s, p => { if (kind === 'source creation') p.devices[source.id].createdAt = '2000-01-01T00:00:00.000Z'; else if (kind === 'project creation') p.createdAt = '2000-01-01T00:00:00.000Z'; else p.tracks[source.trackId].createdAt = '2000-01-01T00:00:00.000Z'; });
  if (kind === 'source revision' || kind === 'chain order') { await expect(addButton(s)).toBeDisabled(); await expect(dialog(s)).toContainText('source or chain changed'); }
  else await expect(dialog(s)).toHaveCount(0);
  expect(s.requests).toHaveLength(0);
});
check('an unrelated project title edit does not silently rebuild or invalidate the captured source', async ({ page }, info) => {
  const s = await open(page, info); await review(s); const originalOrder = [...current(s).tracks[current(s).devices[s.sourceId].trackId].deviceIds];
  await push(s, commit(s, [{ kind: 'project.rename', name: 'Independent title' }])); await expect(addButton(s)).toBeEnabled(); await addButton(s).click(); await expect(status(s)).toContainText('acknowledged'); const op = s.requests[0].edit.operations[0]; if (op.kind !== 'device.add') throw new Error('Expected add.'); expect(op.expectedDestinationOrder).toEqual(originalOrder); expect(current(s).name).toBe('Independent title');
});
for (const kind of ['own undefined', 'raw descriptor'] as const) check('full descriptor currentness rejects controlled ' + kind + ' changes without a revision bump', async ({ page }, info) => {
  const s = await open(page, info); await review(s);
  s.changes.push({ kind: 'Controlled browser-only descriptor/shape substitution, not a normal Core mutation or native snapshot certificate.', issue: kind });
  await page.evaluate(kind => { if (kind === 'own undefined') window.__effectCopyHarness.ownUndefined(); else window.__effectCopyHarness.rawDescriptorChange(); }, kind);
  await expect(addButton(s)).toBeDisabled(); expect(s.requests).toHaveLength(0);
});
check('pending review closes and reopens the same captured request with native focus return and no second apply', async ({ page }, info) => {
  const s = await open(page, info), c = control(s, 'commit', true); await review(s); await addButton(s).click(); await c.entered; await expect(status(s)).toContainText('does not cancel');
  await expect(page.getByRole('button', { name: 'Remove ' + current(s).devices[s.sourceId].name, exact: true })).toBeDisabled(); await page.getByRole('button', { name: 'Close', exact: true }).click();
  const pendingEntry = page.getByRole('button', { name: /Review pending .* settings copy/ }); await expect(pendingEntry).toBeEnabled(); await expect(pendingEntry).toBeFocused(); await pendingEntry.click(); await expect(dialog(s)).toBeVisible(); await expect(addButton(s)).toBeDisabled(); expect(s.requests).toHaveLength(1);
  c.release(); await expect(status(s)).toContainText('acknowledged'); expect(added(s)).toHaveLength(1);
});
check('actual shared pending ownership survives device-card remount without another copy request', async ({ page }, info) => {
  const s = await open(page, info), c = control(s, 'commit', true); await review(s); await addButton(s).click(); await c.entered;
  await page.evaluate(() => window.__effectCopyHarness.mount(false)); await expect(page.locator('.device-card')).toHaveCount(0); await page.evaluate(() => window.__effectCopyHarness.mount(true)); await expect(copyButton(s)).toBeDisabled(); expect(s.requests).toHaveLength(1);
  c.release(); await expect(copyButton(s)).toBeEnabled(); await expect.poll(() => added(s).length).toBe(1); await expect(dialog(s)).toHaveCount(0); await expect(status(s)).toHaveCount(0);
});
check('held native activation repeat composition and double-click cannot submit another attempt', async ({ page }, info) => {
  const s = await open(page, info); await copyButton(s).focus(); await page.keyboard.down('Enter'); await expect(dialog(s)).toBeVisible(); await page.keyboard.down('Enter'); await expect(dialog(s)).toBeVisible(); await page.keyboard.up('Enter'); expect(s.requests).toHaveLength(0);
  await addButton(s).focus(); const cancelled = await addButton(s).evaluate(button => !button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true }))); expect(cancelled).toBe(true); expect(s.requests).toHaveLength(0);
  const c = control(s, 'commit', true); await addButton(s).dblclick({ force: true }); await c.entered; expect(s.requests).toHaveLength(1); await expect(addButton(s)).toBeDisabled(); c.release(); await expect(status(s)).toContainText('acknowledged'); expect(added(s)).toHaveLength(1);
});
check('compact body Space scrolls without copy or transport while footer remains reachable', async ({ page }, info) => {
  await page.setViewportSize({ width: 640, height: 360 }); const s = await open(page, info); await review(s); const body = page.getByLabel('Effect settings review', { exact: true }); await original(s, info, 'compact-review-initial');
  await body.focus(); await page.keyboard.press('Space'); await expect.poll(() => body.evaluate(e => e.scrollTop)).toBeGreaterThan(0); await original(s, info, 'compact-review-body-scroll');
  expect(s.requests).toHaveLength(0); expect(await page.evaluate(() => window.__effectCopyTransportKeys)).toBe(0); await expect(page.getByRole('button', { name: 'Close', exact: true })).toBeVisible(); expect(await page.locator('.effect-copy-dialog').evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
});
for (const mode of ['false', 'throw', 'hidden-false'] as const) check('delivery ' + mode + ' stays uncertain and never retries automatically', async ({ page }, info) => {
  const s = await open(page, info); control(s, mode); await review(s); await addButton(s).click(); await expect(status(s)).toContainText('not confirmed'); await expect(status(s)).toContainText('may already have applied'); await expect(addButton(s)).toBeDisabled(); expect(s.requests).toHaveLength(1);
  if (mode === 'hidden-false') {
    expect(added(s)).toHaveLength(1); const first = added(s)[0]; await page.getByRole('button', { name: 'Close', exact: true }).click(); await review(s); await addButton(s).click(); await expect.poll(() => s.requests.length).toBe(2); await expect(status(s)).toContainText('not confirmed'); expect(s.requests[1].status).toBe('Core refused'); expect(s.requests[1].error).toMatch(/destination order changed/); expect(added(s)).toEqual([first]);
  } else expect(added(s)).toHaveLength(0);
});
check('Core source guard rejects a hidden source change despite the still-current rendered review', async ({ page }, info) => {
  const s = await open(page, info); await review(s); commit(s, [{ kind: 'device.parameter.set', deviceId: s.sourceId, parameterId: 'gain', value: -4 }]); await expect(addButton(s)).toBeEnabled(); await addButton(s).click(); await expect(status(s)).toContainText('not confirmed'); expect(s.requests[0].error).toMatch(/Source device changed/); expect(s.requests[0].options).toEqual({ preserveRevisions: true }); expect(added(s)).toHaveLength(0);
});
check('late old-project acceptance cannot close or report into a new-project review', async ({ page }, info) => {
  const s = await open(page, info), c = control(s, 'commit', true); await review(s); await addButton(s).click(); await c.entered;
  await page.evaluate(({ id, source }) => window.__effectCopyHarness.select(id, source), { id: s.secondId, source: s.secondSourceId }); const name = current(s, s.secondId).devices[s.secondSourceId].name; await page.getByRole('button', { name: 'Copy ' + name + ' settings', exact: true }).click(); await expect(dialog(s)).toBeVisible();
  c.release(); await until(() => s.pending === 0); await expect(dialog(s)).toBeVisible(); await expect(status(s)).toContainText('No copy request'); expect((await view(s)).projectId).toBe(s.secondId); expect(s.requests).toHaveLength(1); expect(added(s)).toHaveLength(1);
});
check('late original-source acceptance leaves a sibling review visible and stale rather than rebasing it', async ({ page }, info) => {
  const s = await open(page, info), c = control(s, 'commit', true); await review(s); await addButton(s).click(); await c.entered;
  await page.evaluate(({ id, source }) => window.__effectCopyHarness.select(id, source), { id: s.initial.projectId, source: s.peerId }); const name = current(s).devices[s.peerId].name; await page.getByRole('button', { name: 'Copy ' + name + ' settings', exact: true }).click(); await expect(dialog(s)).toBeVisible(); c.release(); await until(() => s.pending === 0);
  await expect(dialog(s)).toBeVisible(); await expect(addButton(s)).toBeDisabled(); await expect(dialog(s)).toContainText('source or chain changed'); expect((await view(s)).deviceId).toBe(s.peerId); expect(s.requests).toHaveLength(1);
});
check('synchronous shared isPending blocks confirmation before a busy render without consuming the review', async ({ page }, info) => {
  const s = await open(page, info); await review(s);
  await page.evaluate(() => { window.__effectCopyHarness.holdExternal(); const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Add settings copy'); button?.click(); });
  await expect(addButton(s)).toBeDisabled(); expect(s.requests).toHaveLength(0); await page.evaluate(() => window.__effectCopyHarness.releaseExternal()); await expect(addButton(s)).toBeEnabled(); await addButton(s).click(); await expect(status(s)).toContainText('acknowledged'); expect(s.requests).toHaveLength(1);
});
