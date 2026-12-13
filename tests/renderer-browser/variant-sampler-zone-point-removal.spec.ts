import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { applyProjectTransaction, createProject, entityBase, HUMAN_ACTOR, validateProjectIntegrity, type AIMuseProject, type AutomationLane, type MediaAsset } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import { activeVariantFrame, variantProjectFrame } from '../../src/renderer/variant-dialog-model';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
import type { VariantZoneRemovalEntry, VariantZoneRemovalSeed } from './variant-sampler-zone-point-removal-harness';
type Request = Extract<common.HumanVariantRequest, { action: 'delete-automation-point' }>;
const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_POINT_REMOVAL_ROOT;
if (!output) throw new Error('Explicit owned Variant zone browser root required.');
const root: string = output;
let server: ViteDevServer, url: string;
type Meta = { path: string; bytes: number; sha256: string };
type Control = { mode: 'commit' | 'throw' | 'hidden'; hold: boolean; aborted: boolean; released: boolean; enter(): void; entered: Promise<void>; release(): void; wait: Promise<void> };
type Scene = { page: Page; seed: VariantZoneRemovalSeed; projects: Map<string, AIMuseProject>; variantIds: Map<string, string>; projectId: string; secondId: string; laneId: string; pointId: string; deviceId: string; controls: Control[]; allControls: Control[]; requests: { request: Request; status: string; error?: string }[]; pending: number; originals: Meta[]; changes: unknown[] };
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const meta = async (path: string): Promise<Meta> => { const b = await readFile(path); return { path, bytes: b.length, sha256: hash(b) }; };
const profilePath = (title: string) => join(root, 'profiles', 'browser-' + hash(title).slice(0, 24) + '.json');
const scenes = new Map<string, Scene>(), declared: string[] = [], files: Meta[] = [];
function check(title: string, body: (args: { page: Page }, info: TestInfo) => Promise<void>) { declared.push(title); test(title, body); }
function control(s: Scene, mode: Control['mode'] = 'commit', hold = false) {
  let enter!: () => void, release!: () => void; const entered = new Promise<void>(resolve => { enter = resolve; }), wait = new Promise<void>(resolve => { release = resolve; });
  const c: Control = { mode, hold, aborted: false, released: false, entered, wait, enter, release: () => { c.released = true; release(); } }; s.controls.push(c); s.allControls.push(c); return c;
}
async function until(predicate: () => boolean) { const end = Date.now() + 5000; while (!predicate()) { if (Date.now() > end) throw new Error('Controlled point bridge did not settle.'); await new Promise<void>(resolve => setTimeout(resolve, 5)); } }
test.beforeAll(async () => {
  await mkdir(join(root, 'profiles'), { recursive: true });
  server = await createServer({ configFile: resolve('vite.renderer.config.ts'), logLevel: 'silent', server: { host: '127.0.0.1', port: 0, watch: null }, optimizeDeps: { entries: ['tests/renderer-browser/variant-sampler-zone-point-removal-harness.tsx'] } });
  await server.listen(); const address = server.httpServer?.address(); if (!address || typeof address === 'string') throw new Error('Variant point fixture did not bind.'); url = 'http://127.0.0.1:' + address.port;
});
test.afterEach(async ({ page }, info) => {
  const s = scenes.get(info.testId), beforeCleanup = await page.evaluate(() => window.__variantZoneRemovalHarness?.get()).catch(cause => ({ unavailable: String(cause) }));
  if (s) { for (const c of s.allControls) if (c.hold && !c.released) { c.aborted = true; c.release(); } await until(() => s.pending === 0); }
  const final = await page.evaluate(() => ({ state: window.__variantZoneRemovalHarness?.get(), unexpected: window.__variantZoneRemovalUnexpected })).catch(cause => ({ unavailable: String(cause) }));
  const path = profilePath(info.title), bytes = Buffer.from(JSON.stringify({ title: info.title, seed: s?.seed, requests: s?.requests, controlledCoreProjects: s ? [...s.projects.values()] : [], changes: s?.changes, originals: s?.originals, beforeCleanup, final, errors: info.errors,
    qualification: 'Actual removal form/producer/DeviceOriginals/styles with synthetic valid comparison frames and controlled exposed Node Core point adapter. Frames are not server opaque proof; Main/branch/snapshot/authority/history are checked separately. No actual App/Workspace/Main/IPC/MCP/native/audio/CU/AT/formal.' }, null, 2) + '\n');
  await writeFile(path, bytes, { flag: 'wx' }); files.push({ path, bytes: bytes.length, sha256: hash(bytes) }); await info.attach('variant-zone-point-result', { path, contentType: 'application/json' });
  expect('unexpected' in final ? final.unexpected : []).toEqual([]);
});
test.afterAll(async ({ browserName }, info) => {
  if (server) await server.close();
  if (declared.length !== 8 || new Set(declared).size !== 8) throw new Error('Variant point declaration inventory mismatch.');
  const name = info.workerIndex === 0 ? 'browser-case-subjects.json' : 'browser-case-subjects-worker-' + info.workerIndex + '.json';
  await writeFile(join(root, name), JSON.stringify({ browserName, declared: declared.map(title => ({ title, profile: profilePath(title) })), files }, null, 2) + '\n', { flag: 'wx' });
});
function entry(project: AIMuseProject, variantId: string, scoped = true): VariantZoneRemovalEntry {
  const variant = project.variants[variantId], expectedProject = variantProjectFrame(project), expectedVariant = activeVariantFrame(variant)!;
  const comparison = {
    projectId: project.id, variantId,
    comparisonCapture: { version: 1 as const, projectId: project.id, projectRevision: project.revision, variantId, variantRevision: variant.revision, stateSha256: hash(JSON.stringify(project)) },
    variantAutomationPointEditContext: common.buildHumanVariantAutomationPointEditContext(project),
    ...(scoped ? common.buildHumanVariantSamplerZonePointEditComparison(project) : {}),
  } as unknown as common.HumanVariantComparison;
  return { project, variantId, expectedProject, expectedVariant, comparison };
}
function fixture(customize?: (project: AIMuseProject, deviceId: string, laneId: string) => void) {
  const entries: VariantZoneRemovalEntry[] = []; let deviceId = '', laneId = '', pointId = '';
  for (let slot = 0; slot < 2; slot++) {
    const p = createProject('song', 'Point form fixture ' + (slot + 1)), owner = p.tracks[p.trackOrder[0]], device = makeBuiltinDevice(owner.id, 'sampler');
    const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Metadata only', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', externalPath: '/controlled/never-opened.wav' };
    p.assets[asset.id] = asset; device.name = 'Scoped Sampler'; Object.assign(device.parameters.gain, { min: -3, max: 3, value: 0, defaultValue: 0 });
    device.sampler = { assetId: asset.id, rootNote: 60, keyZones: [{ assetId: asset.id, rootNote: 60, lowerKey: 60, upperKey: 60, name: 'Low', gainDb: -6, automation: { id: 'zone_first', gain: true } }] };
    p.devices[device.id] = device; owner.deviceIds.push(device.id);
    const point = { ...entityBase('point'), tick: 120, value: 0.7, curve: 'bezier' as const, tension: 0.25 };
    const lane: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain', samplerZoneId: 'zone_first' }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true };
    p.automationLanes[lane.id] = lane; owner.automationLaneIds.push(lane.id);
    const snapshot: MediaAsset = { ...entityBase('asset'), kind: 'checkpoint', name: 'Synthetic metadata snapshot', mimeType: 'application/json', sha256: 'b'.repeat(64), byteLength: 1, storage: 'embedded', relativePath: 'synthetic.snapshot.json' };
    const checkpoint = { ...entityBase('checkpoint'), name: 'Synthetic checkpoint', projectRevision: p.revision, snapshotAssetId: snapshot.id, automatic: false };
    const variant = { ...entityBase('variant'), name: 'Zone point proposal', baseCheckpointId: checkpoint.id, snapshotAssetId: snapshot.id, status: 'active' as const, projectRevision: p.revision };
    p.assets[snapshot.id] = snapshot; p.checkpoints[checkpoint.id] = checkpoint; p.variants[variant.id] = variant;
    if (slot === 0 && customize) customize(p, device.id, lane.id); validateProjectIntegrity(p); entries.push(entry(p, variant.id));
    if (slot === 0) { deviceId = device.id; laneId = lane.id; pointId = point.id; }
  }
  return { seed: { entries, projectId: entries[0].project.id }, deviceId, laneId, pointId };
}
async function open(page: Page, info: TestInfo, value = fixture()): Promise<Scene> {
  const seed = structuredClone(value.seed), s: Scene = { page, seed, projects: new Map(seed.entries.map(e => [e.project.id, structuredClone(e.project)])), variantIds: new Map(seed.entries.map(e => [e.project.id, e.variantId])), projectId: seed.projectId, secondId: seed.entries[1].project.id, laneId: value.laneId, pointId: value.pointId, deviceId: value.deviceId, controls: [], allControls: [], requests: [], pending: 0, originals: [], changes: [] };
  scenes.set(info.testId, s);
  await page.exposeFunction('__variantZoneRemovalBridge', async (raw: Request) => {
    const c = s.controls.shift(), record: Scene['requests'][number] = { request: structuredClone(raw), status: 'pending' }; s.requests.push(record); s.pending++; c?.enter();
    try {
      if (c?.hold) await c.wait; if (c?.aborted) throw new Error('Controlled teardown released delivery without applying.');
      if (c?.mode === 'throw') throw new Error('Controlled point delivery exception.');
      const request = common.HumanVariantRequestSchema.parse(raw); if (request.action !== 'delete-automation-point') throw new Error('Only fixture point removal allowed.');
      const project = s.projects.get(request.expectedProject.projectId); if (!project) throw new Error('Controlled project absent.');
      const variant = project.variants[s.variantIds.get(project.id)!];
      if (JSON.stringify(request.expectedProject) !== JSON.stringify(variantProjectFrame(project)) || JSON.stringify(request.expectedVariant) !== JSON.stringify(activeVariantFrame(variant))) throw new Error('Controlled observed frame changed.');
      const context = common.buildHumanVariantAutomationPointEditContext(project, request.expectedAutomationPointRemoval.samplerZoneDevices !== undefined);
      if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedAutomationPointRemoval)) throw new Error('Controlled captured context changed.');
      const lane = project.automationLanes[request.expectedLane.id], original = lane?.points[request.expectedPoint.id];
      if (!lane || !original) throw new Error('Controlled point absent.');
      const capturedLane = context.lanes.find(value => value.id === lane.id), capturedPoint = capturedLane?.points.find(value => value.id === original.id);
      if (JSON.stringify(capturedLane) !== JSON.stringify(request.expectedLane) || JSON.stringify(capturedPoint) !== JSON.stringify(request.expectedPoint)) throw new Error('Controlled captured lane or point changed.');
      const deviceRevision = lane.target.kind === 'device' ? project.devices[lane.target.deviceId].revision : undefined;
      const result = applyProjectTransaction(project, transaction(project, 'Controlled removal-form Core adapter', [{ kind: 'automation.point.delete', laneId: lane.id, pointId: original.id, expectedRevision: lane.revision, ...(deviceRevision === undefined ? {} : { expectedDeviceRevision: deviceRevision }) }]), { authenticatedActor: HUMAN_ACTOR });
      validateProjectIntegrity(result.project); s.projects.set(project.id, result.project); record.status = 'Controlled Core committed';
      if (c?.mode === 'hidden') throw new Error('Controlled committed point acknowledgment withheld.');
      return { project: result.project };
    } catch (cause) { record.error = String(cause); if (record.status === 'pending') record.status = 'Controlled refusal/throw'; throw cause; }
    finally { s.pending--; }
  });
  await page.addInitScript(seed => {
    window.__variantZoneRemovalSeed = seed; window.__variantZoneRemovalUnexpected = [];
    Object.defineProperty(window, 'aimuse', { configurable: true, value: new Proxy({}, { get: (_object, key) => () => { window.__variantZoneRemovalUnexpected.push(String(key)); throw new Error('Native/IPC outside point fixture: ' + String(key)); } }) });
  }, seed);
  const html = await server.transformIndexHtml('/__variant-zone-point', '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#0e1015"><div id="root"></div><script type="module" src="/tests/renderer-browser/variant-sampler-zone-point-removal-harness.tsx"></script></body></html>');
  await page.route('**/__variant-zone-point', route => route.fulfill({ contentType: 'text/html', body: html })); await page.goto(url + '/__variant-zone-point'); await page.waitForFunction(() => Boolean(window.__variantZoneRemovalHarness));
  await page.evaluate(value => window.__variantZoneRemovalHarness.hydrate(value), seed);
  await page.getByText('Remove variant automation point', { exact: true }).click(); await expect(page.getByRole('combobox', { name: 'Compared variant automation lane for point removal', exact: true })).toBeVisible(); return s;
}
const current = (s: Scene, id = s.projectId) => s.projects.get(id)!;
const form = (s: Scene) => s.page.getByLabel('Variant automation point removal proposal draft', { exact: true });
const save = (s: Scene) => s.page.getByRole('button', { name: 'Remove variant automation point proposal', exact: true });
const begin = (s: Scene) => s.page.getByRole('button', { name: 'Begin variant automation point removal draft', exact: true });
async function choose(s: Scene) {
  await s.page.getByRole('combobox', { name: 'Compared variant automation lane for point removal', exact: true }).selectOption(s.laneId);
  await s.page.getByRole('combobox', { name: 'Compared variant automation point for removal', exact: true }).selectOption(s.pointId);
}
async function draft(s: Scene) { await choose(s); await expect(begin(s)).toBeEnabled(); await begin(s).click(); await expect(s.page.getByLabel('Variant automation point removal draft scope', { exact: true })).toBeVisible(); }
async function settled(s: Scene, count: number) { await until(() => s.requests.length === count && s.pending === 0); await expect.poll(() => s.page.evaluate(() => window.__variantZoneRemovalHarness.get().busy)).toBe(false); }
async function publish(s: Scene, compared: boolean, id = s.projectId, scoped = true) {
  const e = entry(current(s, id), s.variantIds.get(id)!, scoped); await s.page.evaluate(({ value, compared }) => window.__variantZoneRemovalHarness.publish(value, compared), { value: e, compared }); s.changes.push({ kind: 'Controlled publication', compared, entry: e });
}
async function original(s: Scene, info: TestInfo, name: string, selector: string) { const path = info.outputPath(name + '.png'); await s.page.locator(selector).screenshot({ path, animations: 'disabled' }); const m = await meta(path); s.originals.push(m); await info.attach(name, { path, contentType: 'image/png' }); }

check('the removal form discloses complete native zone originals and deletes only its existing point', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); await draft(s);
  const scope = page.getByLabel('Variant automation point removal draft scope', { exact: true });
  await expect(scope).toContainText('Original point value'); await expect(scope).toContainText('0.7'); await expect(scope).toContainText('-48 to 12 dB'); await expect(scope).toContainText('zone_first'); await expect(scope).toContainText('-6 dB');
  await expect(save(s)).toBeFocused(); await expect(form(s)).toContainText('If no points remain, the zone uses its static level');
  await page.getByText('Captured Sampler zone devices · 1', { exact: true }).click(); await page.getByText('Recorded device 1 · Scoped Sampler · ' + s.deviceId, { exact: true }).click();
  await expect(page.getByLabel('Captured recorded device originals 1', { exact: true })).toContainText('Scoped Sampler');
  await expect(page.getByLabel('Captured recorded device instrument settings 1', { exact: true })).toBeVisible();
  await original(s, info, 'native-removal-original-level', '[aria-label="Variant automation point removal draft scope"] > div:nth-last-child(3)');
  await save(s).click(); await settled(s, 1); const request = s.requests[0].request, after = current(s);
  expect(request.expectedPoint.id).toBe(s.pointId); expect(request.expectedAutomationPointRemoval.samplerZoneDevices).toEqual([before.devices[s.deviceId]]);
  expect(after.automationLanes[s.laneId].points).toEqual({}); expect(after.automationLanes[s.laneId].pointOrder).toEqual([]); expect(after.automationLanes[s.laneId].target).toEqual(before.automationLanes[s.laneId].target); expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets);
});
check('legacy-only comparison cannot begin scoped removal and Cancel retires a later complete draft', async ({ page }, info) => {
  const value = fixture(), first = value.seed.entries[0]; value.seed.entries[0] = entry(first.project, first.variantId, false);
  const s = await open(page, info, value); await choose(s); await expect(begin(s)).toBeDisabled(); await expect(page.getByLabel('Automation point removal target availability', { exact: true })).toBeVisible();
  await publish(s, true); await expect(begin(s)).toBeEnabled(); await begin(s).click(); await expect(save(s)).toBeEnabled();
  await page.getByRole('button', { name: 'Cancel variant automation point removal draft', exact: true }).click();
  await expect(page.getByLabel('Variant automation point removal draft scope', { exact: true })).toHaveCount(0); await expect(save(s)).toBeDisabled(); expect(s.requests).toHaveLength(0);
});
check('stale metadata requires comparison and Reload while a missing point cannot be submitted', async ({ page }, info) => {
  const s = await open(page, info); await draft(s);
  const p = structuredClone(current(s)); p.devices[s.deviceId].sampler!.keyZones![0].gainDb = -9; p.devices[s.deviceId].revision++; p.revision++; s.projects.set(p.id, p);
  await publish(s, false); await expect(save(s)).toBeDisabled(); await publish(s, true); await expect(save(s)).toBeEnabled(); await save(s).click();
  await expect(page.getByLabel('Automation point removal draft feedback', { exact: true })).toContainText('Reload the originals'); expect(s.requests).toHaveLength(0);
  await page.getByRole('button', { name: 'Reload compared variant automation point removal', exact: true }).click();
  await expect(page.getByLabel('Variant automation point removal draft scope', { exact: true })).toContainText('-9 dB');
  const absent = structuredClone(current(s)); delete absent.automationLanes[s.laneId].points[s.pointId]; absent.automationLanes[s.laneId].pointOrder = []; absent.revision++; validateProjectIntegrity(absent); s.projects.set(absent.id, absent); await publish(s, true);
  await expect(save(s)).toBeDisabled(); await expect(page.getByLabel('Captured automation point removal availability', { exact: true })).toContainText('captured point is absent'); expect(s.requests).toHaveLength(0);
});
check('a held removal excludes repeat activation and remounted children until its single acknowledgment', async ({ page }, info) => {
  const s = await open(page, info); await draft(s); const held = control(s, 'commit', true); await save(s).click(); await held.entered;
  await save(s).evaluate(node => (node as HTMLButtonElement).click()); await page.evaluate(() => window.__variantZoneRemovalHarness.mount(false)); await expect(form(s)).toHaveCount(0); await page.evaluate(() => window.__variantZoneRemovalHarness.mount(true)); await expect(form(s)).toHaveCount(1);
  await page.getByText('Remove variant automation point', { exact: true }).click(); await expect(begin(s)).toBeDisabled(); expect(s.requests).toHaveLength(1);
  held.release(); await settled(s, 1); expect(current(s).automationLanes[s.laneId].points[s.pointId]).toBeUndefined(); expect(s.requests).toHaveLength(1);
});
check('throwing and hidden removal delivery retire captures without automatic or accepted-point replay', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); await draft(s); control(s, 'throw'); await save(s).click(); await settled(s, 1);
  await expect(page.getByLabel('Automation point removal draft feedback', { exact: true })).toContainText('was not confirmed'); expect(current(s)).toEqual(before);
  await begin(s).click(); control(s, 'hidden'); await save(s).click(); await settled(s, 2); expect(current(s).automationLanes[s.laneId].points[s.pointId]).toBeUndefined();
  await expect(page.getByLabel('Automation point removal draft feedback', { exact: true })).toContainText('was not confirmed'); await begin(s).click(); await save(s).click(); await settled(s, 3);
  expect(s.requests[2].status).toBe('Controlled refusal/throw'); expect(s.requests[2].error).toContain('frame changed'); expect(current(s).automationLanes[s.laneId].points[s.pointId]).toBeUndefined();
});
check('a project switch confines a late removal acknowledgment to the original project', async ({ page }, info) => {
  const s = await open(page, info), second = structuredClone(current(s, s.secondId)); await draft(s); const held = control(s, 'commit', true);
  await save(s).click(); await held.entered; await page.evaluate(id => window.__variantZoneRemovalHarness.select(id), s.secondId); held.release(); await settled(s, 1);
  const state = await page.evaluate(() => window.__variantZoneRemovalHarness.get()); expect(state.projectId).toBe(s.secondId); expect(current(s, s.secondId)).toEqual(second);
  expect(state.entries.find(e => e.project.id === s.projectId)!.project.automationLanes[s.laneId].points[s.pointId]).toBeUndefined();
  expect(state.entries.find(e => e.project.id === s.secondId)!.project).toEqual(second);
});
check('an unavailable captured Sampler cannot remove a scoped point or call its controlled bridge', async ({ page }, info) => {
  const value = fixture((p, deviceId) => { p.devices[deviceId].degraded = true; }), s = await open(page, info, value); await choose(s);
  await expect(begin(s)).toBeDisabled(); await expect(page.getByLabel('Automation point removal target availability', { exact: true })).toBeVisible(); expect(s.requests).toHaveLength(0);
});
check('compact inert names preserve native review stable zone binding and complete saved-device disclosure', async ({ page }, info) => {
  await page.setViewportSize({ width: 640, height: 720 }); const zoneId = 'zone_<img src=x onerror=alert(1)>', zoneName = '<b>Zone</b>' + '長'.repeat(55);
  const value = fixture((p, deviceId, laneId) => { p.devices[deviceId].name = '<img src=x onerror=alert(1)>' + 'S'.repeat(150); p.devices[deviceId].sampler!.keyZones![0].name = zoneName; p.devices[deviceId].sampler!.keyZones![0].automation!.id = zoneId; const target = p.automationLanes[laneId].target; if (target.kind === 'device') target.samplerZoneId = zoneId; });
  const s = await open(page, info, value); await draft(s); const scope = page.getByLabel('Variant automation point removal draft scope', { exact: true });
  await expect(scope).toContainText('-6 dB'); await expect(scope).toContainText(zoneId); await expect(scope).toContainText(zoneName);
  await page.getByText('Captured Sampler zone devices · 1', { exact: true }).click(); await expect(page.getByLabel('Captured Sampler zone point removal originals', { exact: true })).toContainText(current(s).devices[s.deviceId].name); await expect(page.locator('img')).toHaveCount(0);
  const binding = page.locator('[aria-label="Variant automation point removal draft scope"] > div:last-child'); await binding.scrollIntoViewIfNeeded(); await expect(binding).toBeInViewport();
  await original(s, info, 'compact-removal-zone-binding', '[aria-label="Variant automation point removal draft scope"] > div:last-child');
  const box = await binding.boundingBox(); expect(box).toBeTruthy(); expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.x + box!.width).toBeLessThanOrEqual(640); expect(s.requests).toHaveLength(0);
});
