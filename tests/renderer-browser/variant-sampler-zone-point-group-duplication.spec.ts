import { expect, test, type Page, type TestInfo, type Locator } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { applyProjectTransaction, createProject, entityBase, HUMAN_ACTOR, validateProjectIntegrity, type AIMuseProject, type AutomationLane, type MediaAsset } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import { captureAutomationPhrase, duplicateAutomationPhrase } from '../../src/renderer/automation-duplication';
import { activeVariantFrame, variantProjectFrame } from '../../src/renderer/variant-dialog-model';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
import type { VariantZoneGroupDuplicationEntry, VariantZoneGroupDuplicationSeed } from './variant-sampler-zone-point-group-duplication-harness';
type Request = Extract<common.HumanVariantRequest, { action: 'duplicate-automation-points' }>;
const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_POINT_GROUP_DUPLICATION_ROOT;
if (!output) throw new Error('Explicit owned Variant zone browser root required.');
const root: string = output;
let server: ViteDevServer, url: string;
type Meta = { path: string; bytes: number; sha256: string };
type Control = { mode: 'commit' | 'throw' | 'hidden'; hold: boolean; aborted: boolean; released: boolean; enter(): void; entered: Promise<void>; release(): void; wait: Promise<void> };
type Scene = { page: Page; seed: VariantZoneGroupDuplicationSeed; projects: Map<string, AIMuseProject>; variantIds: Map<string, string>; projectId: string; secondId: string; laneId: string; pointId: string; deviceId: string; controls: Control[]; allControls: Control[]; requests: { request: Request; status: string; error?: string }[]; pending: number; originals: Meta[]; changes: unknown[] };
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
  server = await createServer({ configFile: resolve('vite.renderer.config.ts'), logLevel: 'silent', server: { host: '127.0.0.1', port: 0, watch: null }, optimizeDeps: { entries: ['tests/renderer-browser/variant-sampler-zone-point-group-duplication-harness.tsx'] } });
  await server.listen(); const address = server.httpServer?.address(); if (!address || typeof address === 'string') throw new Error('Variant point fixture did not bind.'); url = 'http://127.0.0.1:' + address.port;
});
test.afterEach(async ({ page }, info) => {
  const s = scenes.get(info.testId), beforeCleanup = await page.evaluate(() => window.__variantZoneGroupDuplicationHarness?.get()).catch(cause => ({ unavailable: String(cause) }));
  if (s) { for (const c of s.allControls) if (c.hold && !c.released) { c.aborted = true; c.release(); } await until(() => s.pending === 0); }
  const final = await page.evaluate(() => ({ state: window.__variantZoneGroupDuplicationHarness?.get(), unexpected: window.__variantZoneGroupDuplicationUnexpected })).catch(cause => ({ unavailable: String(cause) }));
  const path = profilePath(info.title), bytes = Buffer.from(JSON.stringify({ title: info.title, seed: s?.seed, requests: s?.requests, controlledCoreProjects: s ? [...s.projects.values()] : [], changes: s?.changes, originals: s?.originals, beforeCleanup, final, errors: info.errors,
    qualification: 'Actual point-group-duplication form/producer/DeviceOriginals/styles with synthetic valid comparison frames and controlled exposed Node Core actual duplication helper/guarded upsert adapter. Frames are not server opaque proof; Main/branch/snapshot/authority/history are checked separately. No actual App/Workspace/Main/IPC/MCP/native/audio/CU/AT/formal.' }, null, 2) + '\n');
  await writeFile(path, bytes, { flag: 'wx' }); files.push({ path, bytes: bytes.length, sha256: hash(bytes) }); await info.attach('variant-zone-point-group-duplication-result', { path, contentType: 'application/json' });
  expect('unexpected' in final ? final.unexpected : []).toEqual([]);
});
test.afterAll(async ({ browserName }, info) => {
  if (server) await server.close();
  if (declared.length !== 10 || new Set(declared).size !== 10) throw new Error('Variant point declaration inventory mismatch.');
  const name = info.workerIndex === 0 ? 'browser-case-subjects.json' : 'browser-case-subjects-worker-' + info.workerIndex + '.json';
  await writeFile(join(root, name), JSON.stringify({ browserName, declared: declared.map(title => ({ title, profile: profilePath(title) })), files }, null, 2) + '\n', { flag: 'wx' });
});
function entry(project: AIMuseProject, variantId: string, scoped = true): VariantZoneGroupDuplicationEntry {
  const variant = project.variants[variantId], expectedProject = variantProjectFrame(project), expectedVariant = activeVariantFrame(variant)!;
  const comparison = {
    projectId: project.id, variantId,
    comparisonCapture: { version: 1 as const, projectId: project.id, projectRevision: project.revision, variantId, variantRevision: variant.revision, stateSha256: hash(JSON.stringify(project)) },
    variantAutomationPointGroupDuplicationContext: common.buildHumanVariantAutomationPointGroupDuplicationContext(project), variantAutomationPointGroupRemovalContext: common.buildHumanVariantAutomationPointGroupRemovalContext(project), variantAutomationPointEditContext: common.buildHumanVariantAutomationPointEditContext(project),
    ...(scoped ? common.buildHumanVariantSamplerZonePointEditComparison(project) : {}),
  } as unknown as common.HumanVariantComparison;
  return { project, variantId, expectedProject, expectedVariant, comparison };
}
function fixture(customize?: (project: AIMuseProject, deviceId: string, laneId: string) => void) {
  const entries: VariantZoneGroupDuplicationEntry[] = []; let deviceId = '', laneId = '', pointId = '';
  for (let slot = 0; slot < 2; slot++) {
    const p = createProject('song', 'Point form fixture ' + (slot + 1)), owner = p.tracks[p.trackOrder[0]], device = makeBuiltinDevice(owner.id, 'sampler');
    const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Metadata only', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', externalPath: '/controlled/never-opened.wav' };
    p.assets[asset.id] = asset; device.name = 'Scoped Sampler'; Object.assign(device.parameters.gain, { min: -3, max: 3, value: 0, defaultValue: 0 });
    device.sampler = { assetId: asset.id, rootNote: 60, keyZones: [{ assetId: asset.id, rootNote: 60, lowerKey: 60, upperKey: 60, name: 'Low', gainDb: -6, automation: { id: 'zone_first', gain: true } }] };
    p.devices[device.id] = device; owner.deviceIds.push(device.id);
    const point = { ...entityBase('point'), tick: 120, value: 0.7, curve: 'bezier' as const, tension: 0.25 };
    const lane: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain', samplerZoneId: 'zone_first' }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true };
    const first = { ...entityBase('point'), tick: 0, value: 0.2, curve: 'hold' as const }, last = { ...entityBase('point'), tick: 240, value: 0.9, curve: 'linear' as const };
    lane.points[first.id] = first; lane.points[last.id] = last; lane.pointOrder = [first.id, point.id, last.id];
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
  await page.exposeFunction('__variantZoneGroupDuplicationBridge', async (raw: Request) => {
    const c = s.controls.shift(), record: Scene['requests'][number] = { request: structuredClone(raw), status: 'pending' }; s.requests.push(record); s.pending++; c?.enter();
    try {
      if (c?.hold) await c.wait; if (c?.aborted) throw new Error('Controlled teardown released delivery without applying.');
      if (c?.mode === 'throw') throw new Error('Controlled point delivery exception.');
      const request = common.HumanVariantRequestSchema.parse(raw); if (request.action !== 'duplicate-automation-points') throw new Error('Only fixture selected point group duplication allowed.');
      const project = s.projects.get(request.expectedProject.projectId); if (!project) throw new Error('Controlled project absent.');
      const variant = project.variants[s.variantIds.get(project.id)!];
      if (JSON.stringify(request.expectedProject) !== JSON.stringify(variantProjectFrame(project)) || JSON.stringify(request.expectedVariant) !== JSON.stringify(activeVariantFrame(variant))) throw new Error('Controlled observed frame changed.');
      const context = common.buildHumanVariantAutomationPointEditContext(project, request.expectedAutomationPointGroupDuplication.samplerZoneDevices !== undefined);
      if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedAutomationPointGroupDuplication)) throw new Error('Controlled captured context changed.');
      const lane = project.automationLanes[request.expectedLane.id], capturedLane = context.lanes.find(value => value.id === request.expectedLane.id);
      if (!lane || !capturedLane || JSON.stringify(capturedLane) !== JSON.stringify(request.expectedLane) || !common.isHumanVariantAutomationPointGroupDuplicationEligible(context, capturedLane, request.pointIds, context.samplerZoneDevices !== undefined)) throw new Error('Controlled captured lane or selected points changed.');
      common.humanVariantAutomationPointGroupDuplicationPreview(context, capturedLane, request.pointIds, request.destinationTick, context.samplerZoneDevices !== undefined);
      const duplicated = duplicateAutomationPhrase(lane, captureAutomationPhrase(lane, request.pointIds), String(request.destinationTick)), device = lane.target.kind === 'device' ? project.devices[lane.target.deviceId] : undefined;
      const result = applyProjectTransaction(project, transaction(project, 'Controlled point group duplication Core adapter', duplicated.operations.map(operation => ({ ...operation, ...(device ? { expectedDeviceRevision: device.revision } : {}) }))), { authenticatedActor: HUMAN_ACTOR });
      validateProjectIntegrity(result.project); s.projects.set(project.id, result.project); record.status = 'Controlled Core committed';
      if (c?.mode === 'hidden') throw new Error('Controlled committed point acknowledgment withheld.');
      return { project: result.project };
    } catch (cause) { record.error = String(cause); if (record.status === 'pending') record.status = 'Controlled refusal/throw'; throw cause; }
    finally { s.pending--; }
  });
  await page.addInitScript(seed => {
    window.__variantZoneGroupDuplicationSeed = seed; window.__variantZoneGroupDuplicationUnexpected = [];
    Object.defineProperty(window, 'aimuse', { configurable: true, value: new Proxy({}, { get: (_object, key) => () => { window.__variantZoneGroupDuplicationUnexpected.push(String(key)); throw new Error('Native/IPC outside point fixture: ' + String(key)); } }) });
  }, seed);
  const html = await server.transformIndexHtml('/__variant-zone-point', '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#0e1015"><div id="root"></div><script type="module" src="/tests/renderer-browser/variant-sampler-zone-point-group-duplication-harness.tsx"></script></body></html>');
  await page.route('**/__variant-zone-point', route => route.fulfill({ contentType: 'text/html', body: html })); await page.goto(url + '/__variant-zone-point'); await page.waitForFunction(() => Boolean(window.__variantZoneGroupDuplicationHarness));
  await page.evaluate(value => window.__variantZoneGroupDuplicationHarness.hydrate(value), seed);
  await page.getByText('Duplicate variant automation points', { exact: true }).click(); await expect(page.getByRole('combobox', { name: 'Compared variant automation lane for point group duplication', exact: true })).toBeVisible(); return s;
}
const current = (s: Scene, id = s.projectId) => s.projects.get(id)!;
const form = (s: Scene) => s.page.getByLabel('Variant automation point group duplication proposal draft', { exact: true });
const save = (s: Scene) => s.page.getByRole('button', { name: 'Save captured variant automation point duplication proposal', exact: true });
const begin = (s: Scene) => s.page.getByRole('button', { name: 'Begin variant automation point group duplication draft', exact: true });
const selected = (s: Scene) => [s.pointId, current(s).automationLanes[s.laneId].pointOrder[0]];
const checkbox = (s: Scene, id: string) => form(s).getByRole('checkbox', { name: 'Choose recorded source automation point ' + id, exact: true });
const scope = (s: Scene) => form(s).getByLabel('Variant automation point group duplication draft scope', { exact: true });
const reload = (s: Scene) => form(s).getByRole('button', { name: 'Reload compared variant automation point group duplication', exact: true });
const destination = (s: Scene) => form(s).getByRole('spinbutton', { name: 'Variant automation point duplication destination tick', exact: true });
async function choose(s: Scene, ids = selected(s)) {
  await form(s).getByRole('combobox', { name: 'Compared variant automation lane for point group duplication', exact: true }).selectOption(s.laneId);
  for (const id of ids) await checkbox(s, id).check();
}
async function draft(s: Scene, ids = selected(s)) { await choose(s, ids); await expect(begin(s)).toBeEnabled(); await begin(s).click(); await expect(scope(s)).toBeVisible(); }
async function change(s: Scene, value = '480') { await destination(s).fill(value); }
async function settled(s: Scene, count: number) { await until(() => s.requests.length === count && s.pending === 0); await expect.poll(() => s.page.evaluate(() => window.__variantZoneGroupDuplicationHarness.get().busy)).toBe(false); }
async function publish(s: Scene, compared: boolean, id = s.projectId, scoped = true) {
  const e = entry(current(s, id), s.variantIds.get(id)!, scoped); await s.page.evaluate(({ value, compared }) => window.__variantZoneGroupDuplicationHarness.publish(value, compared), { value: e, compared }); s.changes.push({ kind: 'Controlled publication', compared, entry: e });
}
async function original(s: Scene, info: TestInfo, name: string, target: Locator) { const path = info.outputPath(name + '.png'); await target.screenshot({ path, animations: 'disabled' }); const m = await meta(path); s.originals.push(m); await info.attach(name, { path, contentType: 'image/png' }); }

check('explicit scoped destination copies exact levels spacing and musical fields with fresh identities and full review', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)), ids = selected(s); await choose(s, ids); await expect(checkbox(s, s.pointId).locator('..')).toContainText('level -6 dB'); await original(s, info, 'group-duplication-native-original', checkbox(s, s.pointId).locator('..'));
  await begin(s).click(); await expect(destination(s)).toBeFocused(); await expect(destination(s)).toHaveValue(''); await expect(save(s)).toBeDisabled(); await expect(scope(s)).toContainText('-48 to 12 dB'); await expect(scope(s)).toContainText('-6 dB'); await expect(scope(s)).toContainText('zone_first');
  await form(s).getByText('Captured Sampler zone devices · 1', { exact: true }).click(); await form(s).getByText('Recorded device 1 · Scoped Sampler · ' + s.deviceId, { exact: true }).click(); await expect(form(s).getByLabel('Captured recorded device instrument settings 1', { exact: true })).toBeVisible();
  await change(s); await original(s, info, 'group-duplication-explicit-destination', destination(s).locator('..')); await save(s).click(); await settled(s, 1);
  const request = s.requests[0].request; expect(request.pointIds).toEqual(ids); expect(request.destinationTick).toBe(480); expect(request.expectedAutomationPointGroupDuplication.samplerZoneDevices).toEqual([before.devices[s.deviceId]]); for (const key of ['idMap', 'points', 'actor', 'operations']) expect(Object.hasOwn(request, key)).toBe(false);
  const old = before.automationLanes[s.laneId], lane = current(s).automationLanes[s.laneId], copies = lane.pointOrder.filter(id => !old.points[id]); expect(copies).toHaveLength(2); expect(copies.map(id => lane.points[id].tick)).toEqual([480, 600]);
  for (const [index, id] of copies.entries()) { const source = old.points[[old.pointOrder[0], s.pointId][index]]; expect(lane.points[id]).toMatchObject({ tick: 480 + index * 120, value: source.value, curve: source.curve, revision: 0, createdBy: HUMAN_ACTOR.id }); expect(lane.points[id].tension).toBe(source.tension); }
  for (const [id, point] of Object.entries(old.points)) expect(lane.points[id]).toEqual(point); expect(current(s).devices).toEqual(before.devices); expect(current(s).assets).toEqual(before.assets);
});
check('invalid occupied and overlong destinations stay visible while an unoccupied overlapping span is explicit', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); await draft(s);
  for (const value of ['-1', '0.5', '0', '120', String(Number.MAX_SAFE_INTEGER)]) { await change(s, value); await expect(destination(s)).toHaveValue(value); await expect(save(s)).toBeDisabled(); await expect(form(s).getByLabel('Automation point group duplication settings feedback', { exact: true })).toBeVisible(); }
  expect(s.requests).toHaveLength(0); await change(s, '60'); await expect(save(s)).toBeEnabled(); await destination(s).press('Enter'); await settled(s, 1); const old = before.automationLanes[s.laneId], lane = current(s).automationLanes[s.laneId];
  expect(lane.pointOrder.map(id => lane.points[id].tick)).toEqual([0, 60, 120, 180, 240]); for (const [id, point] of Object.entries(old.points)) expect(lane.points[id]).toEqual(point);
});
check('an explicit zero destination may place copies before an intact later source phrase', async ({ page }, info) => {
  const value = fixture((project, _deviceId, laneId) => { for (const point of Object.values(project.automationLanes[laneId].points)) point.tick += 480; });
  const s = await open(page, info, value), before = structuredClone(current(s)); await draft(s); await change(s, '0'); await save(s).click(); await settled(s, 1);
  const old = before.automationLanes[s.laneId], lane = current(s).automationLanes[s.laneId], copies = lane.pointOrder.filter(id => !old.points[id]); expect(copies.map(id => lane.points[id].tick)).toEqual([0, 120]); expect(lane.pointOrder).toEqual([...copies, ...old.pointOrder]); for (const [id, point] of Object.entries(old.points)) expect(lane.points[id]).toEqual(point);
});
check('caller selections span128-point pages while canonical copies preserve every recorded point', async ({ page }, info) => {
  const value = fixture((project, _deviceId, laneId) => { const lane = project.automationLanes[laneId]; for (let i = 3; i < 130; i++) { const point = { ...entityBase('point'), tick: i * 120, value: i / 130, curve: 'hold' as const }; lane.points[point.id] = point; lane.pointOrder.push(point.id); } });
  const s = await open(page, info, value), before = structuredClone(current(s)), old = before.automationLanes[s.laneId], ids = [old.pointOrder[129], old.pointOrder[0]];
  await form(s).getByRole('combobox', { name: 'Compared variant automation lane for point group duplication', exact: true }).selectOption(s.laneId);
  await form(s).getByRole('button', { name: 'Next source automation points', exact: true }).click(); await checkbox(s, ids[0]).check(); await form(s).getByRole('button', { name: 'Previous source automation points', exact: true }).click(); await checkbox(s, ids[1]).check();
  await begin(s).click(); await change(s, '20000'); await save(s).click(); await settled(s, 1); expect(s.requests[0].request.pointIds).toEqual(ids); const lane = current(s).automationLanes[s.laneId], copies = lane.pointOrder.filter(id => !old.points[id]);
  expect(copies.map(id => lane.points[id].tick)).toEqual([20000, 35480]); expect(copies.map(id => lane.points[id].value)).toEqual([old.points[ids[1]].value, old.points[ids[0]].value]); for (const [id, point] of Object.entries(old.points)) expect(lane.points[id]).toEqual(point);
});
check('Reload refreshes the same selected originals and retains invalid raw destination without clamping', async ({ page }, info) => {
  const s = await open(page, info); await draft(s); await change(s, '-1'); await expect(save(s)).toBeDisabled();
  const next = structuredClone(current(s)); next.devices[s.deviceId].sampler!.keyZones![0].name = 'Refreshed original'; s.projects.set(s.projectId, next); await publish(s, true); await reload(s).click();
  await expect(scope(s)).toContainText('Refreshed original'); await expect(destination(s)).toHaveValue('-1'); await expect(save(s)).toBeDisabled(); await change(s); await expect(save(s)).toBeEnabled(); expect(s.requests).toHaveLength(0);
});

check('missing full unavailable and lost selected originals withhold scoped duplication or recapture', async ({ page }, info) => {
  const s = await open(page, info); await publish(s, true, s.projectId, false); await expect(form(s).getByRole('combobox')).toBeDisabled(); await expect(begin(s)).toBeDisabled();
  const unavailable = structuredClone(current(s)); unavailable.devices[s.deviceId].degraded = true; s.projects.set(s.projectId, unavailable); await publish(s, true); await expect(begin(s)).toBeDisabled();
  const available = structuredClone(current(s)); available.devices[s.deviceId].degraded = false; s.projects.set(s.projectId, available); await publish(s, true); await draft(s); await change(s);
  const missing = structuredClone(current(s)), lane = missing.automationLanes[s.laneId]; delete lane.points[s.pointId]; lane.pointOrder = lane.pointOrder.filter(id => id !== s.pointId); validateProjectIntegrity(missing); s.projects.set(s.projectId, missing); await publish(s, true);
  await expect(save(s)).toBeDisabled(); await expect(reload(s)).toBeDisabled(); await form(s).getByRole('button', { name: 'Cancel variant automation point group duplication draft', exact: true }).click(); await expect(scope(s)).toHaveCount(0); await expect(form(s).getByRole('checkbox', { checked: true })).toHaveCount(0); expect(s.requests).toHaveLength(0);
});
check('held duplication blocks duplicate dispatch and an observed remount until the shared parent settles', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); await draft(s); await change(s); const c = control(s, 'commit', true); await save(s).click(); await c.entered; await expect(save(s)).toBeDisabled(); await save(s).evaluate(button => (button as HTMLButtonElement).click()); expect(s.requests).toHaveLength(1);
  await page.evaluate(() => window.__variantZoneGroupDuplicationHarness.mount(false)); await expect(form(s)).toHaveCount(0); await page.evaluate(() => window.__variantZoneGroupDuplicationHarness.mount(true)); await expect(form(s)).toHaveCount(1); await form(s).locator(':scope > summary').click(); await expect(form(s).getByRole('combobox')).toBeDisabled(); await expect(begin(s)).toBeDisabled();
  c.release(); await settled(s, 1); const old = before.automationLanes[s.laneId], lane = current(s).automationLanes[s.laneId]; expect(lane.pointOrder.filter(id => !old.points[id])).toHaveLength(2); for (const [id, point] of Object.entries(old.points)) expect(lane.points[id]).toEqual(point);
});
check('project switch confines a late copy acknowledgment and new identities to the original project entry', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)), second = structuredClone(current(s, s.secondId)); await draft(s); await change(s); const c = control(s, 'commit', true); await save(s).click(); await c.entered;
  await page.evaluate(id => window.__variantZoneGroupDuplicationHarness.select(id), s.secondId); await expect.poll(() => page.evaluate(() => window.__variantZoneGroupDuplicationHarness.get().projectId)).toBe(s.secondId); c.release(); await settled(s, 1);
  expect(current(s, s.secondId)).toEqual(second); const old = before.automationLanes[s.laneId]; expect(current(s).automationLanes[s.laneId].pointOrder.filter(id => !old.points[id])).toHaveLength(2);
  const state = await page.evaluate(() => window.__variantZoneGroupDuplicationHarness.get()); expect(state.projectId).toBe(s.secondId); expect(state.entries.find(value => value.project.id === s.secondId)!.project).toEqual(second);
});
check('throw hidden acknowledgment and explicit old-view retry do not allocate another set of copied identities', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)), ids = selected(s); await draft(s, ids); await change(s); control(s, 'throw'); await save(s).click(); await settled(s, 1);
  await expect(scope(s)).toHaveCount(0); await expect(form(s).getByRole('checkbox', { checked: true })).toHaveCount(0); await expect(form(s).getByLabel('Automation point group duplication draft feedback', { exact: true })).toContainText('not confirmed'); expect(current(s)).toEqual(before);
  await draft(s, ids); await change(s); control(s, 'hidden'); await save(s).click(); await settled(s, 2); const committed = structuredClone(current(s)); await expect(scope(s)).toHaveCount(0); expect(committed.automationLanes[s.laneId].pointOrder.filter(id => !before.automationLanes[s.laneId].points[id])).toHaveLength(2);
  await draft(s, ids); await change(s); await save(s).click(); await settled(s, 3); expect(s.requests[2].status).toBe('Controlled refusal/throw'); expect(current(s)).toEqual(committed);
});
check('compact inert names preserve native stable binding and full original Sampler settings', async ({ page }, info) => {
  await page.setViewportSize({ width: 640, height: 720 }); const zoneId = 'zone_<img src=x onerror=alert(1)>', zoneName = '<b>Zone</b>' + '長'.repeat(55);
  const value = fixture((project, deviceId, laneId) => { project.devices[deviceId].name = '<img src=x onerror=alert(1)>' + 'S'.repeat(150); project.devices[deviceId].sampler!.keyZones![0].name = zoneName; project.devices[deviceId].sampler!.keyZones![0].automation!.id = zoneId; const target = project.automationLanes[laneId].target; if (target.kind === 'device') target.samplerZoneId = zoneId; });
  const s = await open(page, info, value); await draft(s); await change(s); await expect(scope(s)).toContainText(zoneId); await expect(scope(s)).toContainText(zoneName); await expect(form(s)).toContainText('Copies keep the recorded zone levels and relative spacing');
  const binding = scope(s).locator('div').filter({ has: page.locator('dt').filter({ hasText: /^Zone binding$/ }) }); await binding.scrollIntoViewIfNeeded(); await expect(binding).toBeInViewport(); await original(s, info, 'compact-zone-group-duplication-binding', binding);
  const box = await binding.boundingBox(); expect(box).toBeTruthy(); expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.x + box!.width).toBeLessThanOrEqual(640);
  await form(s).getByText('Captured Sampler zone devices · 1', { exact: true }).click(); await expect(form(s).getByLabel('Captured Sampler zone point group duplication originals', { exact: true })).toContainText(current(s).devices[s.deviceId].name); await expect(page.locator('img')).toHaveCount(0); expect(s.requests).toHaveLength(0);
});
