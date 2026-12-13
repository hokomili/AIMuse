import { expect, test, type Page, type TestInfo, type Locator } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { applyProjectTransaction, createProject, entityBase, HUMAN_ACTOR, validateProjectIntegrity, type AIMuseProject, type AutomationLane, type MediaAsset } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import { automationClipboardTarget, automationClipboardFromSelection, automationPhraseFromClipboard, duplicateAutomationPhrase } from '../../src/renderer/automation-duplication';
import { activeVariantFrame, variantProjectFrame } from '../../src/renderer/variant-dialog-model';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
import type { VariantZoneLaneCopyEntry, VariantZoneLaneCopySeed } from './variant-sampler-zone-point-lane-copy-harness';
type Request = Extract<common.HumanVariantRequest, { action: 'copy-automation-points-to-lane' }>;
const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_POINT_LANE_COPY_ROOT;
if (!output) throw new Error('Explicit owned Variant zone browser root required.');
const root: string = output;
let server: ViteDevServer, url: string;
type Meta = { path: string; bytes: number; sha256: string };
type Control = { mode: 'commit' | 'throw' | 'hidden'; hold: boolean; aborted: boolean; released: boolean; enter(): void; entered: Promise<void>; release(): void; wait: Promise<void> };
type Scene = { page: Page; seed: VariantZoneLaneCopySeed; projects: Map<string, AIMuseProject>; variantIds: Map<string, string>; projectId: string; secondId: string; laneId: string; pointId: string; deviceId: string; destinationLaneId: string; globalLaneId: string; globalPointId: string; controls: Control[]; allControls: Control[]; requests: { request: Request; status: string; error?: string }[]; pending: number; originals: Meta[]; changes: unknown[] };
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
  server = await createServer({ configFile: resolve('vite.renderer.config.ts'), logLevel: 'silent', server: { host: '127.0.0.1', port: 0, watch: null }, optimizeDeps: { entries: ['tests/renderer-browser/variant-sampler-zone-point-lane-copy-harness.tsx'] } });
  await server.listen(); const address = server.httpServer?.address(); if (!address || typeof address === 'string') throw new Error('Variant point fixture did not bind.'); url = 'http://127.0.0.1:' + address.port;
});
test.afterEach(async ({ page }, info) => {
  const s = scenes.get(info.testId), beforeCleanup = await page.evaluate(() => window.__variantZoneLaneCopyHarness?.get()).catch(cause => ({ unavailable: String(cause) }));
  if (s) { for (const c of s.allControls) if (c.hold && !c.released) { c.aborted = true; c.release(); } await until(() => s.pending === 0); }
  const final = await page.evaluate(() => ({ state: window.__variantZoneLaneCopyHarness?.get(), unexpected: window.__variantZoneLaneCopyUnexpected })).catch(cause => ({ unavailable: String(cause) }));
  const path = profilePath(info.title), bytes = Buffer.from(JSON.stringify({ title: info.title, seed: s?.seed, requests: s?.requests, controlledCoreProjects: s ? [...s.projects.values()] : [], changes: s?.changes, originals: s?.originals, beforeCleanup, final, errors: info.errors,
    qualification: 'Actual point-lane-copy form/producer/DeviceOriginals/styles with synthetic valid comparison frames and controlled exposed Node Core existing native transfer and duplication helpers adapter. Frames are not server opaque proof; Main/branch/snapshot/authority/history are checked separately. No actual App/Workspace/Main/IPC/MCP/native/audio/CU/AT/formal.' }, null, 2) + '\n');
  await writeFile(path, bytes, { flag: 'wx' }); files.push({ path, bytes: bytes.length, sha256: hash(bytes) }); await info.attach('variant-zone-point-lane-copy-result', { path, contentType: 'application/json' });
  expect('unexpected' in final ? final.unexpected : []).toEqual([]);
});
test.afterAll(async ({ browserName }, info) => {
  if (server) await server.close();
  if (declared.length !== 11 || new Set(declared).size !== 11) throw new Error('Variant point declaration inventory mismatch.');
  const name = info.workerIndex === 0 ? 'browser-case-subjects.json' : 'browser-case-subjects-worker-' + info.workerIndex + '.json';
  await writeFile(join(root, name), JSON.stringify({ browserName, declared: declared.map(title => ({ title, profile: profilePath(title) })), files }, null, 2) + '\n', { flag: 'wx' });
});
function entry(project: AIMuseProject, variantId: string, scoped = true): VariantZoneLaneCopyEntry {
  const variant = project.variants[variantId], expectedProject = variantProjectFrame(project), expectedVariant = activeVariantFrame(variant)!;
  const comparison = { projectId: project.id, variantId, comparisonCapture: { version: 1 as const, projectId: project.id, projectRevision: project.revision, variantId, variantRevision: variant.revision, stateSha256: hash(JSON.stringify(project)) },
    variantAutomationPointLaneCopyContext: common.buildHumanVariantAutomationPointLaneCopyContext(project, lane => automationClipboardTarget(project, lane)), ...(scoped ? common.buildHumanVariantSamplerZonePointEditComparison(project) : {}) } as unknown as common.HumanVariantComparison;
  return { project, variantId, expectedProject, expectedVariant, comparison };
}

function seedFixture() {
  const project = createProject('song', 'Captured lane transfer'), owner = project.tracks[project.trackOrder[0]], device = makeBuiltinDevice(owner.id, 'sampler'), utility = makeBuiltinDevice(owner.id, 'utility');
  const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Metadata only', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', externalPath: '/controlled/never-opened.wav' };
  project.assets[asset.id] = asset; Object.assign(device.parameters.gain, { min: -3, max: 3, value: 0, defaultValue: 0 });
  device.name = 'Scoped Sampler'; device.sampler = { assetId: asset.id, rootNote: 60, keyZones: [
    { assetId: asset.id, rootNote: 60, lowerKey: 60, upperKey: 60, gainDb: -6, name: 'Low', automation: { id: 'zone_first', gain: true } },
    { assetId: asset.id, rootNote: 61, lowerKey: 61, upperKey: 61, gainDb: 3, name: 'High', automation: { id: 'zone_second', gain: true } },
  ] };
  project.devices[device.id] = device; project.devices[utility.id] = utility; owner.deviceIds.push(device.id, utility.id);
  const first = { ...entityBase('point'), revision: Number.MAX_SAFE_INTEGER, createdBy: 'Original creator', updatedBy: 'Original editor', tick: 0, value: 0.2, curve: 'hold' as const };
  const point = { ...entityBase('point'), tick: 120, value: 0.7, curve: 'bezier' as const, tension: 0.25 }, last = { ...entityBase('point'), tick: 240, value: 0.9, curve: 'linear' as const };
  const lane: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain', samplerZoneId: 'zone_first' }, points: { [point.id]: point, [last.id]: last, [first.id]: first }, pointOrder: [first.id, point.id, last.id], armed: false, visible: true };
  const destinationPoint = { ...entityBase('point'), revision: Number.MAX_SAFE_INTEGER, tick: 300, value: 0.1234567890123456, curve: 'hold' as const }, destination: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain', samplerZoneId: 'zone_second' }, points: { [destinationPoint.id]: destinationPoint }, pointOrder: [destinationPoint.id], armed: true, visible: false, bypassed: false };
  const globalFirst = { ...entityBase('point'), tick: 0, value: 0.2, curve: 'hold' as const }, globalPoint = { ...entityBase('point'), tick: 120, value: 0.7, curve: 'bezier' as const, tension: 0.25 }, globalLast = { ...entityBase('point'), tick: 240, value: 0.9, curve: 'linear' as const };
  const globalLane: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'device', deviceId: utility.id, parameterId: 'gain' }, points: { [globalPoint.id]: globalPoint, [globalLast.id]: globalLast, [globalFirst.id]: globalFirst }, pointOrder: [globalFirst.id, globalPoint.id, globalLast.id], armed: false, visible: true };
  for (const row of [lane, destination, globalLane]) { project.automationLanes[row.id] = row; owner.automationLaneIds.push(row.id); }
  const snapshot: MediaAsset = { ...entityBase('asset'), kind: 'checkpoint', name: 'Synthetic metadata snapshot', mimeType: 'application/json', sha256: 'b'.repeat(64), byteLength: 1, storage: 'embedded', relativePath: 'synthetic.snapshot.json' };
  const checkpoint = { ...entityBase('checkpoint'), name: 'Synthetic checkpoint', projectRevision: project.revision, snapshotAssetId: snapshot.id, automatic: false };
  const variant = { ...entityBase('variant'), name: 'Lane transfer proposal', baseCheckpointId: checkpoint.id, snapshotAssetId: snapshot.id, status: 'active' as const, projectRevision: project.revision };
  project.assets[snapshot.id] = snapshot; project.checkpoints[checkpoint.id] = checkpoint; project.variants[variant.id] = variant; validateProjectIntegrity(project);
  return { project, variant, owner, device, utility, lane, point, first, last, destination, destinationPoint, globalLane, globalPoint };
}

function fixture(customize?: (project: AIMuseProject, deviceId: string, laneId: string, destinationLaneId: string, globalLaneId: string) => void) {
  const entries: VariantZoneLaneCopyEntry[] = []; let deviceId = '', laneId = '', pointId = '', destinationLaneId = '', globalLaneId = '', globalPointId = '';
  for (let slot = 0; slot < 2; slot++) {
    const h = seedFixture(); customize?.(h.project, h.device.id, h.lane.id, h.destination.id, h.globalLane.id); validateProjectIntegrity(h.project); entries.push(entry(h.project, h.variant.id));
    if (slot === 0) { deviceId = h.device.id; laneId = h.lane.id; pointId = h.point.id; destinationLaneId = h.destination.id; globalLaneId = h.globalLane.id; globalPointId = h.globalPoint.id; }
  }
  return { seed: { entries, projectId: entries[0].project.id }, deviceId, laneId, pointId, destinationLaneId, globalLaneId, globalPointId };
}
async function open(page: Page, info: TestInfo, value = fixture()): Promise<Scene> {
  const seed = structuredClone(value.seed), s: Scene = { page, seed, projects: new Map(seed.entries.map(e => [e.project.id, structuredClone(e.project)])), variantIds: new Map(seed.entries.map(e => [e.project.id, e.variantId])), projectId: seed.projectId, secondId: seed.entries[1].project.id, laneId: value.laneId, pointId: value.pointId, deviceId: value.deviceId, destinationLaneId: value.destinationLaneId, globalLaneId: value.globalLaneId, globalPointId: value.globalPointId, controls: [], allControls: [], requests: [], pending: 0, originals: [], changes: [] };
  scenes.set(info.testId, s);
  await page.exposeFunction('__variantZoneLaneCopyBridge', async (raw: Request) => {
    const c = s.controls.shift(), record: Scene['requests'][number] = { request: structuredClone(raw), status: 'pending' }; s.requests.push(record); s.pending++; c?.enter();
    try {
      if (c?.hold) await c.wait; if (c?.aborted) throw new Error('Controlled teardown released delivery without applying.');
      if (c?.mode === 'throw') throw new Error('Controlled point delivery exception.');
      const request = common.HumanVariantRequestSchema.parse(raw); if (request.action !== 'copy-automation-points-to-lane') throw new Error('Only fixture selected point lane copy allowed.');
      const project = s.projects.get(request.expectedProject.projectId); if (!project) throw new Error('Controlled project absent.');
      const variant = project.variants[s.variantIds.get(project.id)!];
      if (JSON.stringify(request.expectedProject) !== JSON.stringify(variantProjectFrame(project)) || JSON.stringify(request.expectedVariant) !== JSON.stringify(activeVariantFrame(variant))) throw new Error('Controlled observed frame changed.');
      const context = common.buildHumanVariantAutomationPointLaneCopyContext(project, lane => automationClipboardTarget(project, lane), request.expectedAutomationPointLaneCopy.automation.samplerZoneDevices !== undefined);
      if (!context || JSON.stringify(context) !== JSON.stringify(request.expectedAutomationPointLaneCopy)) throw new Error('Controlled captured lane transfer context changed.');
      const source = context.automation.lanes.find(row => row.id === request.expectedSourceLane.id), destination = context.automation.lanes.find(row => row.id === request.expectedDestinationLane.id);
      if (!source || !destination || JSON.stringify(source) !== JSON.stringify(request.expectedSourceLane) || JSON.stringify(destination) !== JSON.stringify(request.expectedDestinationLane) || !common.isHumanVariantAutomationPointLaneCopyEligible(context, source, destination, request.pointIds, context.automation.samplerZoneDevices !== undefined)) throw new Error('Controlled source/destination originals changed.');
      common.humanVariantAutomationPointLaneCopyPreview(context, source, destination, request.pointIds, request.destinationTick, context.automation.samplerZoneDevices !== undefined);
      const sourceLane = project.automationLanes[source.id], targetLane = project.automationLanes[destination.id], device = targetLane.target.kind === 'device' ? project.devices[targetLane.target.deviceId] : undefined;
      const copied = duplicateAutomationPhrase(targetLane, automationPhraseFromClipboard(automationClipboardFromSelection(sourceLane, request.pointIds, project), automationClipboardTarget(project, targetLane)), String(request.destinationTick));
      const result = applyProjectTransaction(project, transaction(project, 'Controlled native lane transfer Core adapter', copied.operations.map(operation => ({ ...operation, ...(device ? { expectedDeviceRevision: device.revision } : {}) }))), { authenticatedActor: HUMAN_ACTOR });
      validateProjectIntegrity(result.project); s.projects.set(project.id, result.project); record.status = 'Controlled Core committed';
      if (c?.mode === 'hidden') throw new Error('Controlled committed point acknowledgment withheld.');
      return { project: result.project };
    } catch (cause) { record.error = String(cause); if (record.status === 'pending') record.status = 'Controlled refusal/throw'; throw cause; }
    finally { s.pending--; }
  });
  await page.addInitScript(seed => {
    window.__variantZoneLaneCopySeed = seed; window.__variantZoneLaneCopyUnexpected = [];
    Object.defineProperty(window, 'aimuse', { configurable: true, value: new Proxy({}, { get: (_object, key) => () => { window.__variantZoneLaneCopyUnexpected.push(String(key)); throw new Error('Native/IPC outside point fixture: ' + String(key)); } }) });
  }, seed);
  const html = await server.transformIndexHtml('/__variant-zone-point', '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#0e1015"><div id="root"></div><script type="module" src="/tests/renderer-browser/variant-sampler-zone-point-lane-copy-harness.tsx"></script></body></html>');
  await page.route('**/__variant-zone-point', route => route.fulfill({ contentType: 'text/html', body: html })); await page.goto(url + '/__variant-zone-point'); await page.waitForFunction(() => Boolean(window.__variantZoneLaneCopyHarness));
  await page.evaluate(value => window.__variantZoneLaneCopyHarness.hydrate(value), seed);
  await page.getByText('Copy variant automation points to another lane', { exact: true }).click(); await expect(page.getByRole('combobox', { name: 'Compared source automation lane for point lane copy', exact: true })).toBeVisible(); return s;
}
const current = (s: Scene, id = s.projectId) => s.projects.get(id)!;
const form = (s: Scene) => s.page.getByLabel('Variant automation point lane copy proposal draft', { exact: true });
const save = (s: Scene) => s.page.getByRole('button', { name: 'Save captured variant automation point lane copy proposal', exact: true });
const begin = (s: Scene) => s.page.getByRole('button', { name: 'Begin variant automation point lane copy draft', exact: true });
const selected = (s: Scene) => [s.pointId, current(s).automationLanes[s.laneId].pointOrder[0]];
const checkbox = (s: Scene, id: string) => form(s).getByRole('checkbox', { name: 'Choose recorded source automation point ' + id, exact: true });
const scope = (s: Scene) => form(s).getByLabel('Variant automation point lane copy draft scope', { exact: true });
const reload = (s: Scene) => form(s).getByRole('button', { name: 'Reload compared variant automation point lane copy', exact: true });
const tick = (s: Scene) => form(s).getByRole('spinbutton', { name: 'Variant automation point lane copy destination tick', exact: true });
const sourceSelect = (s: Scene) => form(s).getByRole('combobox', { name: 'Compared source automation lane for point lane copy', exact: true });
const destinationSelect = (s: Scene) => form(s).getByRole('combobox', { name: 'Compared destination automation lane for point lane copy', exact: true });
async function choose(s: Scene, ids = selected(s)) {
  await sourceSelect(s).selectOption(s.laneId); await destinationSelect(s).selectOption(s.destinationLaneId);
  for (const id of ids) await checkbox(s, id).check();
}
async function draft(s: Scene, ids = selected(s)) { await choose(s, ids); await expect(begin(s)).toBeEnabled(); await begin(s).click(); await expect(scope(s)).toBeVisible(); }
async function change(s: Scene, destination = '480') { await tick(s).fill(destination); }
async function settled(s: Scene, count: number) { await until(() => s.requests.length === count && s.pending === 0); await expect.poll(() => s.page.evaluate(() => window.__variantZoneLaneCopyHarness.get().busy)).toBe(false); }
async function publish(s: Scene, compared: boolean, id = s.projectId, scoped = true) {
  const e = entry(current(s, id), s.variantIds.get(id)!, scoped); await s.page.evaluate(({ value, compared }) => window.__variantZoneLaneCopyHarness.publish(value, compared), { value: e, compared }); s.changes.push({ kind: 'Controlled publication', compared, entry: e });
}
async function original(s: Scene, info: TestInfo, name: string, target: Locator) { const path = info.outputPath(name + '.png'); await target.screenshot({ path, animations: 'disabled' }); const m = await meta(path); s.originals.push(m); await info.attach(name, { path, contentType: 'image/png' }); }

check('paired scoped lane copy keeps exact musical values and originals with fresh identities and full native review', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)), ids = selected(s); await choose(s, ids); await expect(checkbox(s, s.pointId).locator('..')).toContainText('level -6 dB'); await original(s, info, 'lane-copy-native-source', checkbox(s, s.pointId).locator('..'));
  await begin(s).click(); await expect(tick(s)).toBeFocused(); await expect(tick(s)).toHaveValue(''); await expect(save(s)).toBeDisabled(); await expect(scope(s)).toContainText('Low'); await expect(scope(s)).toContainText('High'); await expect(scope(s)).toContainText('-48 to 12 dB');
  await form(s).getByText('Captured Sampler zone devices · 1', { exact: true }).click(); await form(s).getByText('Recorded device 1 · Scoped Sampler · ' + s.deviceId, { exact: true }).click(); await expect(form(s).getByLabel('Captured recorded device instrument settings 1', { exact: true })).toBeVisible();
  await change(s); await save(s).click(); await settled(s, 1); const request = s.requests[0].request; expect(request.pointIds).toEqual(ids); expect(request.destinationTick).toBe(480); expect(request.expectedAutomationPointLaneCopy.automation.samplerZoneDevices).toEqual([before.devices[s.deviceId]]);
  const old = before.automationLanes[s.destinationLaneId], target = current(s).automationLanes[s.destinationLaneId], added = target.pointOrder.filter(id => !old.points[id]); expect(added).toHaveLength(2); expect(added.map(id => target.points[id].tick)).toEqual([480, 600]);
  const source = before.automationLanes[s.laneId]; for (const [index, id] of added.entries()) { expect(source.points[id]).toBeUndefined(); expect(target.points[id].value).toBe(source.points[source.pointOrder[index]].value); expect(target.points[id].curve).toBe(source.points[source.pointOrder[index]].curve); expect(target.points[id].tension).toBe(source.points[source.pointOrder[index]].tension); }
  expect(current(s).automationLanes[s.laneId]).toEqual(source); for (const id of old.pointOrder) expect(target.points[id]).toEqual(old.points[id]); expect(current(s).devices).toEqual(before.devices); expect(current(s).assets).toEqual(before.assets);
});
check('scope to wider compatible device range discloses linked native values without clamping or source edits', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); s.destinationLaneId = s.globalLaneId; await draft(s); await change(s); await expect(scope(s)).toContainText('-48 to 24 dB');
  await form(s).getByText('Recorded source and proposed automation point lane copy', { exact: true }).click(); const native = form(s).getByLabel('Native lane copy values ' + s.pointId, { exact: true }); await expect(native).toHaveText('Source -6 dB → destination -6 dB'); await original(s, info, 'lane-copy-linked-native-conversion', native);
  await save(s).click(); await settled(s, 1); const source = before.automationLanes[s.laneId], old = before.automationLanes[s.destinationLaneId], next = current(s).automationLanes[s.destinationLaneId], added = next.pointOrder.filter(id => !old.points[id]); expect(added).toHaveLength(2); expect(next.points[added[0]].value).toBe(1 / 6); expect(-48 + next.points[added[1]].value * 72).toBeCloseTo(-6, 12);
  expect(current(s).automationLanes[s.laneId]).toEqual(source); for (const id of old.pointOrder) expect(next.points[id]).toEqual(old.points[id]); expect(current(s).devices).toEqual(before.devices);
});
check('ordinary source to scoped destination withholds whole out-of-range selections and accepts an authored fitting subset', async ({ page }, info) => {
  const s = await open(page, info); s.laneId = s.globalLaneId; s.pointId = s.globalPointId; const before = structuredClone(current(s)), source = before.automationLanes[s.laneId]; await choose(s, [...source.pointOrder]); await expect(begin(s)).toBeDisabled(); await expect(form(s).getByLabel('Automation point lane copy lane compatibility', { exact: true })).toBeVisible();
  await checkbox(s, source.pointOrder[2]).uncheck(); await expect(begin(s)).toBeEnabled(); await begin(s).click(); await change(s); await save(s).click(); await settled(s, 1); const old = before.automationLanes[s.destinationLaneId], target = current(s).automationLanes[s.destinationLaneId], added = target.pointOrder.filter(id => !old.points[id]); expect(added).toHaveLength(2);
  for (const [index, id] of added.entries()) expect(-48 + target.points[id].value * 60).toBeCloseTo(-48 + source.points[source.pointOrder[index]].value * 72, 12); expect(current(s).automationLanes[s.laneId]).toEqual(source); expect(current(s).devices).toEqual(before.devices);
});
check('other-lane source ticks remain free while same lanes occupied destinations unsafe spans and Escape stay explicit', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); await sourceSelect(s).selectOption(s.laneId); await destinationSelect(s).selectOption(s.laneId); for (const id of selected(s)) await checkbox(s, id).check(); await expect(begin(s)).toBeDisabled(); await destinationSelect(s).selectOption(s.destinationLaneId); for (const id of selected(s)) await checkbox(s, id).check(); await begin(s).click();
  for (const value of ['300', '0.5', '-1', String(Number.MAX_SAFE_INTEGER)]) { await change(s, value); await expect(save(s)).toBeDisabled(); }
  await change(s, '0'); await expect(save(s)).toBeEnabled(); await tick(s).press('Escape'); await expect(scope(s)).toHaveCount(0); await expect(form(s).getByRole('checkbox', { checked: true })).toHaveCount(0); expect(s.requests).toHaveLength(0);
  await draft(s); await change(s, '0'); await save(s).click(); await settled(s, 1); const old = before.automationLanes[s.destinationLaneId], next = current(s).automationLanes[s.destinationLaneId]; expect(next.pointOrder.filter(id => !old.points[id]).map(id => next.points[id].tick)).toEqual([0, 120]); expect(current(s).automationLanes[s.laneId]).toEqual(before.automationLanes[s.laneId]);
});
check('explicit caller selections across128-point pages create canonical copies and keep every source record', async ({ page }, info) => {
  const value = fixture((project, _deviceId, laneId) => { const lane = project.automationLanes[laneId], original = lane.points[lane.pointOrder[1]]; lane.points = {}; lane.pointOrder = []; for (let i = 0; i < 130; i++) { const point = { ...original, id: i === 0 ? original.id : entityBase('point').id, tick: i * 10, value: i % 2 ? 0.1234567890123456 : 0.7 }; lane.points[point.id] = point; lane.pointOrder.push(point.id); } });
  const s = await open(page, info, value), before = structuredClone(current(s)), source = before.automationLanes[s.laneId], last = source.pointOrder[129]; await sourceSelect(s).selectOption(s.laneId); await destinationSelect(s).selectOption(s.destinationLaneId); await checkbox(s, s.pointId).check(); await form(s).getByRole('button', { name: 'Next source automation points', exact: true }).click(); await expect(form(s).getByLabel('Source automation point page', { exact: true })).toContainText('129–130 of 130'); await checkbox(s, last).check(); await begin(s).click(); await change(s); await save(s).click(); await settled(s, 1);
  expect(s.requests[0].request.pointIds).toEqual([s.pointId, last]); const old = before.automationLanes[s.destinationLaneId], next = current(s).automationLanes[s.destinationLaneId], added = next.pointOrder.filter(id => !old.points[id]); expect(added.map(id => next.points[id].tick)).toEqual([480, 1770]); expect(added.map(id => next.points[id].value)).toEqual([source.points[s.pointId].value, source.points[last].value]); expect(current(s).automationLanes[s.laneId]).toEqual(source);
});

check('Reload retains invalid raw destination and the exact pair while refreshing both full native bindings', async ({ page }, info) => {
  const s = await open(page, info); await draft(s); await change(s, '0.5'); await expect(save(s)).toBeDisabled(); const next = structuredClone(current(s)); next.devices[s.deviceId].sampler!.keyZones![0].name = 'Updated source'; next.devices[s.deviceId].sampler!.keyZones![1].name = 'Updated destination'; s.projects.set(s.projectId, next); await publish(s, true); await reload(s).click();
  await expect(scope(s)).toContainText('Updated source'); await expect(scope(s)).toContainText('Updated destination'); await expect(tick(s)).toHaveValue('0.5'); await expect(sourceSelect(s)).toHaveValue(s.laneId); await expect(destinationSelect(s)).toHaveValue(s.destinationLaneId); await expect(save(s)).toBeDisabled(); await change(s); await expect(save(s)).toBeEnabled(); expect(s.requests).toHaveLength(0);
});
check('missing malformed mismatched unavailable and lost paired originals never gain scoped transfer authority', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); await publish(s, true, s.projectId, false); await expect(sourceSelect(s).locator('option[value="' + s.laneId + '"]')).toHaveCount(0); await expect(destinationSelect(s).locator('option[value="' + s.destinationLaneId + '"]')).toHaveCount(0); await expect(begin(s)).toBeDisabled();
  for (const full of [null, {}]) {
    const malformed = { ...entry(current(s), s.variantIds.get(s.projectId)!), comparison: { ...entry(current(s), s.variantIds.get(s.projectId)!).comparison, variantSamplerZoneAutomationPointEditContext: full } } as unknown as VariantZoneLaneCopyEntry;
    await page.evaluate(value => window.__variantZoneLaneCopyHarness.publish(value, true), malformed); await expect(sourceSelect(s)).toBeDisabled(); await expect(begin(s)).toBeDisabled();
  }
  const mismatch = entry(current(s), s.variantIds.get(s.projectId)!); mismatch.comparison.variantSamplerZoneAutomationPointEditContext!.tracks[0].name = 'Different full frame'; await page.evaluate(value => window.__variantZoneLaneCopyHarness.publish(value, true), mismatch); await expect(sourceSelect(s)).toBeDisabled();
  const unavailable = structuredClone(before); unavailable.devices[s.deviceId].degraded = true; s.projects.set(s.projectId, unavailable); await publish(s, true); await expect(sourceSelect(s).locator('option[value="' + s.laneId + '"]')).toHaveCount(0); await expect(begin(s)).toBeDisabled();
  s.projects.set(s.projectId, structuredClone(before)); await publish(s, true); await draft(s); await change(s);
  const missing = structuredClone(current(s)), source = missing.automationLanes[s.laneId]; delete source.points[s.pointId]; source.pointOrder = source.pointOrder.filter(id => id !== s.pointId); validateProjectIntegrity(missing); s.projects.set(s.projectId, missing); await publish(s, true); await expect(save(s)).toBeDisabled(); await expect(reload(s)).toBeDisabled();
  await form(s).getByRole('button', { name: 'Cancel variant automation point lane copy draft', exact: true }).click(); await expect(scope(s)).toHaveCount(0); await expect(form(s).getByRole('checkbox', { checked: true })).toHaveCount(0); expect(s.requests).toHaveLength(0);
});
check('held paired copy blocks duplicate dispatch and remount choices until the shared parent settles', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); await draft(s); await change(s); const c = control(s, 'commit', true); await save(s).click(); await c.entered; await expect(save(s)).toBeDisabled(); await save(s).evaluate(button => (button as HTMLButtonElement).click()); expect(s.requests).toHaveLength(1);
  await page.evaluate(() => window.__variantZoneLaneCopyHarness.mount(false)); await expect(form(s)).toHaveCount(0); await page.evaluate(() => window.__variantZoneLaneCopyHarness.mount(true)); await expect(form(s)).toHaveCount(1); await form(s).locator(':scope > summary').click(); await expect(sourceSelect(s)).toBeDisabled(); await expect(destinationSelect(s)).toBeDisabled(); await expect(begin(s)).toBeDisabled();
  c.release(); await settled(s, 1); const old = before.automationLanes[s.destinationLaneId], next = current(s).automationLanes[s.destinationLaneId]; expect(next.pointOrder.filter(id => !old.points[id])).toHaveLength(2); expect(current(s).automationLanes[s.laneId]).toEqual(before.automationLanes[s.laneId]);
});
check('project switch confines late copied identities and acknowledgment to the original owning entry', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)), second = structuredClone(current(s, s.secondId)); await draft(s); await change(s); const c = control(s, 'commit', true); await save(s).click(); await c.entered; await page.evaluate(id => window.__variantZoneLaneCopyHarness.select(id), s.secondId); await expect.poll(() => page.evaluate(() => window.__variantZoneLaneCopyHarness.get().projectId)).toBe(s.secondId);
  c.release(); await settled(s, 1); expect(current(s, s.secondId)).toEqual(second); const old = before.automationLanes[s.destinationLaneId], next = current(s).automationLanes[s.destinationLaneId]; expect(next.pointOrder.filter(id => !old.points[id])).toHaveLength(2); expect(current(s).automationLanes[s.laneId]).toEqual(before.automationLanes[s.laneId]);
  const state = await page.evaluate(() => window.__variantZoneLaneCopyHarness.get()); expect(state.projectId).toBe(s.secondId); expect(state.entries.find(value => value.project.id === s.secondId)!.project).toEqual(second);
});
check('throw hidden acknowledgment and explicit old-view retry do not allocate another copied set', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)), ids = selected(s); await draft(s, ids); await change(s); control(s, 'throw'); await save(s).click(); await settled(s, 1); await expect(scope(s)).toHaveCount(0); await expect(form(s).getByRole('checkbox', { checked: true })).toHaveCount(0); await expect(form(s).getByLabel('Automation point lane copy draft feedback', { exact: true })).toContainText('not confirmed'); expect(current(s)).toEqual(before);
  await draft(s, ids); await change(s); control(s, 'hidden'); await save(s).click(); await settled(s, 2); const committed = structuredClone(current(s)), old = before.automationLanes[s.destinationLaneId], target = committed.automationLanes[s.destinationLaneId]; expect(target.pointOrder.filter(id => !old.points[id])).toHaveLength(2); await expect(scope(s)).toHaveCount(0);
  await draft(s, ids); await change(s); await save(s).click(); await settled(s, 3); expect(s.requests[2].status).toBe('Controlled refusal/throw'); expect(current(s)).toEqual(committed); expect(current(s).automationLanes[s.laneId]).toEqual(before.automationLanes[s.laneId]);
});
check('compact inert source and destination names preserve stable bindings and full captured Sampler originals', async ({ page }, info) => {
  await page.setViewportSize({ width: 640, height: 720 }); const sourceId = 'zone_<img src=x onerror=alert(1)>', destinationId = 'zone_<b>destination</b>', sourceName = '<b>Low</b>' + '長'.repeat(55), destinationName = '<b>High</b>' + '高'.repeat(55);
  const value = fixture((project, deviceId, laneId, destinationLaneId) => { const device = project.devices[deviceId]; device.name = '<img src=x onerror=alert(1)>' + 'S'.repeat(150); device.sampler!.keyZones![0].name = sourceName; device.sampler!.keyZones![1].name = destinationName; device.sampler!.keyZones![0].automation!.id = sourceId; device.sampler!.keyZones![1].automation!.id = destinationId; const source = project.automationLanes[laneId].target, destination = project.automationLanes[destinationLaneId].target; if (source.kind === 'device') source.samplerZoneId = sourceId; if (destination.kind === 'device') destination.samplerZoneId = destinationId; });
  const s = await open(page, info, value); await draft(s); await change(s); await expect(scope(s)).toContainText(sourceId); await expect(scope(s)).toContainText(destinationId); await expect(scope(s)).toContainText(sourceName); await expect(scope(s)).toContainText(destinationName);
  const binding = scope(s).locator('div').filter({ has: page.locator('dt').filter({ hasText: /^Source zone binding$/ }) }); await binding.scrollIntoViewIfNeeded(); await expect(binding).toBeInViewport(); await original(s, info, 'compact-lane-copy-source-binding', binding); const box = await binding.boundingBox(); expect(box).toBeTruthy(); expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.x + box!.width).toBeLessThanOrEqual(640);
  await form(s).getByText('Captured Sampler zone devices · 1', { exact: true }).click(); await expect(form(s).getByLabel('Captured Sampler zone lane copy originals', { exact: true })).toContainText(current(s).devices[s.deviceId].name); await expect(page.locator('img')).toHaveCount(0); expect(s.requests).toHaveLength(0);
});
