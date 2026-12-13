import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { applyProjectTransaction, createProject, entityBase, HUMAN_ACTOR, validateProjectIntegrity, type AIMuseProject, type AutomationLane, type MediaAsset } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import { activeVariantFrame, variantProjectFrame } from '../../src/renderer/variant-dialog-model';
import { makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';
import type { VariantZoneLaneStateEntry, VariantZoneLaneStateSeed } from './variant-sampler-zone-lane-state-harness';
type Request = Extract<common.HumanVariantRequest, { action: 'edit-automation-lane' | 'edit-automation-lane-bypass' }>;
const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_LANE_STATE_ROOT;
if (!output) throw new Error('Explicit owned Variant zone browser root required.');
const root: string = output;
let server: ViteDevServer, url: string;
type Meta = { path: string; bytes: number; sha256: string };
type Control = { mode: 'commit' | 'throw' | 'hidden'; hold: boolean; aborted: boolean; released: boolean; enter(): void; entered: Promise<void>; release(): void; wait: Promise<void> };
type Scene = { page: Page; seed: VariantZoneLaneStateSeed; projects: Map<string, AIMuseProject>; variantIds: Map<string, string>; projectId: string; secondId: string; laneId: string; pointId: string; deviceId: string; controls: Control[]; allControls: Control[]; requests: { request: Request; status: string; error?: string }[]; pending: number; originals: Meta[]; changes: unknown[] };
function contextOf(request: Request) { return request.action === 'edit-automation-lane' ? request.expectedAutomationLaneEdit : request.expectedAutomationLaneBypassEdit; }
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
  server = await createServer({ configFile: resolve('vite.renderer.config.ts'), logLevel: 'silent', server: { host: '127.0.0.1', port: 0, watch: null }, optimizeDeps: { entries: ['tests/renderer-browser/variant-sampler-zone-lane-state-harness.tsx'] } });
  await server.listen(); const address = server.httpServer?.address(); if (!address || typeof address === 'string') throw new Error('Variant point fixture did not bind.'); url = 'http://127.0.0.1:' + address.port;
});
test.afterEach(async ({ page }, info) => {
  const s = scenes.get(info.testId), beforeCleanup = await page.evaluate(() => window.__variantZoneLaneStateHarness?.get()).catch(cause => ({ unavailable: String(cause) }));
  if (s) { for (const c of s.allControls) if (c.hold && !c.released) { c.aborted = true; c.release(); } await until(() => s.pending === 0); }
  const final = await page.evaluate(() => ({ state: window.__variantZoneLaneStateHarness?.get(), unexpected: window.__variantZoneLaneStateUnexpected })).catch(cause => ({ unavailable: String(cause) }));
  const path = profilePath(info.title), bytes = Buffer.from(JSON.stringify({ title: info.title, seed: s?.seed, requests: s?.requests, controlledCoreProjects: s ? [...s.projects.values()] : [], changes: s?.changes, originals: s?.originals, beforeCleanup, final, errors: info.errors,
    qualification: 'Actual lane-state forms/producers/DeviceOriginals/styles with synthetic valid comparison frames and controlled exposed Node Core point adapter. Frames are not server opaque proof; Main/branch/snapshot/authority/history are checked separately. No actual App/Workspace/Main/IPC/MCP/native/audio/CU/AT/formal.' }, null, 2) + '\n');
  await writeFile(path, bytes, { flag: 'wx' }); files.push({ path, bytes: bytes.length, sha256: hash(bytes) }); await info.attach('variant-zone-lane-state-result', { path, contentType: 'application/json' });
  expect('unexpected' in final ? final.unexpected : []).toEqual([]);
});
test.afterAll(async ({ browserName }, info) => {
  if (server) await server.close();
  if (declared.length !== 10 || new Set(declared).size !== 10) throw new Error('Variant point declaration inventory mismatch.');
  const name = info.workerIndex === 0 ? 'browser-case-subjects.json' : 'browser-case-subjects-worker-' + info.workerIndex + '.json';
  await writeFile(join(root, name), JSON.stringify({ browserName, declared: declared.map(title => ({ title, profile: profilePath(title) })), files }, null, 2) + '\n', { flag: 'wx' });
});
function entry(project: AIMuseProject, variantId: string, scoped = true): VariantZoneLaneStateEntry {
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
  const entries: VariantZoneLaneStateEntry[] = []; let deviceId = '', laneId = '', pointId = '';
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
  await page.exposeFunction('__variantZoneLaneStateBridge', async (raw: Request) => {
    const c = s.controls.shift(), record: Scene['requests'][number] = { request: structuredClone(raw), status: 'pending' }; s.requests.push(record); s.pending++; c?.enter();
    try {
      if (c?.hold) await c.wait; if (c?.aborted) throw new Error('Controlled teardown released delivery without applying.');
      if (c?.mode === 'throw') throw new Error('Controlled point delivery exception.');
      const request = common.HumanVariantRequestSchema.parse(raw); if (request.action !== 'edit-automation-lane' && request.action !== 'edit-automation-lane-bypass') throw new Error('Only fixture lane state actions allowed.');
      const project = s.projects.get(request.expectedProject.projectId); if (!project) throw new Error('Controlled project absent.');
      const variant = project.variants[s.variantIds.get(project.id)!];
      if (JSON.stringify(request.expectedProject) !== JSON.stringify(variantProjectFrame(project)) || JSON.stringify(request.expectedVariant) !== JSON.stringify(activeVariantFrame(variant))) throw new Error('Controlled observed frame changed.');
      const observed = contextOf(request), context = common.buildHumanVariantAutomationPointEditContext(project, observed.samplerZoneDevices !== undefined);
      if (!context || JSON.stringify(context) !== JSON.stringify(observed)) throw new Error('Controlled captured context changed.');
      const lane = project.automationLanes[request.expectedLane.id], capturedLane = context.lanes.find(value => value.id === request.expectedLane.id);
      if (!lane || JSON.stringify(capturedLane) !== JSON.stringify(request.expectedLane)) throw new Error('Controlled captured lane changed.');
      if (request.action === 'edit-automation-lane' ? lane.armed === request.flags.armed && lane.visible === request.flags.visible : (lane.bypassed === true) === request.bypassed) throw new Error('Controlled unchanged effective lane state.');
      const changes = request.action === 'edit-automation-lane' ? { armed: request.flags.armed, visible: request.flags.visible } : { bypassed: request.bypassed };
      const result = applyProjectTransaction(project, transaction(project, 'Controlled lane-state form Core adapter', [{ kind: 'automation.lane.update', laneId: lane.id, changes, expectedRevision: lane.revision }]), { authenticatedActor: HUMAN_ACTOR });
      validateProjectIntegrity(result.project); s.projects.set(project.id, result.project); record.status = 'Controlled Core committed';
      if (c?.mode === 'hidden') throw new Error('Controlled committed point acknowledgment withheld.');
      return { project: result.project };
    } catch (cause) { record.error = String(cause); if (record.status === 'pending') record.status = 'Controlled refusal/throw'; throw cause; }
    finally { s.pending--; }
  });
  await page.addInitScript(seed => {
    window.__variantZoneLaneStateSeed = seed; window.__variantZoneLaneStateUnexpected = [];
    Object.defineProperty(window, 'aimuse', { configurable: true, value: new Proxy({}, { get: (_object, key) => () => { window.__variantZoneLaneStateUnexpected.push(String(key)); throw new Error('Native/IPC outside point fixture: ' + String(key)); } }) });
  }, seed);
  const html = await server.transformIndexHtml('/__variant-zone-point', '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#0e1015"><div id="root"></div><script type="module" src="/tests/renderer-browser/variant-sampler-zone-lane-state-harness.tsx"></script></body></html>');
  await page.route('**/__variant-zone-point', route => route.fulfill({ contentType: 'text/html', body: html })); await page.goto(url + '/__variant-zone-point'); await page.waitForFunction(() => Boolean(window.__variantZoneLaneStateHarness));
  await page.evaluate(value => window.__variantZoneLaneStateHarness.hydrate(value), seed);
  return s;
}
const current = (s: Scene, id = s.projectId) => s.projects.get(id)!;
type Kind = 'flags' | 'bypass';
const form = (s: Scene, kind: Kind) => s.page.getByLabel(kind === 'flags' ? 'Variant automation lane edit proposal draft' : 'Variant automation lane bypass edit proposal draft', { exact: true });
const save = (s: Scene, kind: Kind) => form(s, kind).getByRole('button', { name: kind === 'flags' ? 'Save variant automation lane proposal' : 'Save variant automation lane bypass proposal', exact: true });
const begin = (s: Scene, kind: Kind) => form(s, kind).getByRole('button', { name: kind === 'flags' ? 'Begin variant automation lane edit draft' : 'Begin variant automation lane bypass edit draft', exact: true });
const reload = (s: Scene, kind: Kind) => form(s, kind).getByRole('button', { name: kind === 'flags' ? 'Reload compared variant automation lane edit' : 'Reload compared variant automation lane bypass edit', exact: true });
const field = (s: Scene, kind: Kind, name: 'armed' | 'visible' | 'bypassed') => form(s, kind).getByRole('checkbox', { name: 'Variant automation lane ' + (kind === 'flags' ? 'edit ' : 'bypass edit ') + name, exact: true });
const scope = (s: Scene, kind: Kind) => form(s, kind).getByLabel(kind === 'flags' ? 'Variant automation lane edit draft scope' : 'Variant automation lane bypass edit draft scope', { exact: true });
async function choose(s: Scene, kind: Kind) {
  if (await form(s, kind).getAttribute('open') === null) await form(s, kind).locator(':scope > summary').click();
  await form(s, kind).getByRole('combobox', { name: kind === 'flags' ? 'Compared variant automation lane for editing' : 'Compared variant automation lane for bypass editing', exact: true }).selectOption(s.laneId);
}
async function draft(s: Scene, kind: Kind) { await choose(s, kind); await expect(begin(s, kind)).toBeEnabled(); await begin(s, kind).click(); await expect(scope(s, kind)).toBeVisible(); }
async function change(s: Scene, kind: Kind) { if (kind === 'flags') { await field(s, kind, 'armed').check(); await field(s, kind, 'visible').uncheck(); } else await field(s, kind, 'bypassed').check(); }
async function settled(s: Scene, count: number) { await until(() => s.requests.length === count && s.pending === 0); await expect.poll(() => s.page.evaluate(() => window.__variantZoneLaneStateHarness.get().busy)).toBe(false); }
async function publish(s: Scene, compared: boolean, id = s.projectId, scoped = true) {
  const e = entry(current(s, id), s.variantIds.get(id)!, scoped); await s.page.evaluate(({ value, compared }) => window.__variantZoneLaneStateHarness.publish(value, compared), { value: e, compared }); s.changes.push({ kind: 'Controlled publication', compared, entry: e });
}
async function original(s: Scene, info: TestInfo, name: string, selector: string) { const path = info.outputPath(name + '.png'); await s.page.locator(selector).screenshot({ path, animations: 'disabled' }); const m = await meta(path); s.originals.push(m); await info.attach(name, { path, contentType: 'image/png' }); }

check('the flags form reviews the exact zone and commits only Armed and Visible with complete saved originals', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); await draft(s, 'flags'); await expect(field(s, 'flags', 'armed')).toBeFocused(); await expect(save(s, 'flags')).toBeDisabled();
  await expect(scope(s, 'flags')).toContainText('-48 to 12 dB'); await expect(scope(s, 'flags')).toContainText('-6 dB'); await expect(scope(s, 'flags')).toContainText('zone_first');
  await form(s, 'flags').getByText('Captured Sampler zone devices · 1', { exact: true }).click();
  await form(s, 'flags').getByText('Recorded device 1 · Scoped Sampler · ' + s.deviceId, { exact: true }).click();
  await expect(form(s, 'flags').getByLabel('Captured recorded device instrument settings 1', { exact: true })).toBeVisible(); await change(s, 'flags');
  await original(s, info, 'zone-lane-armed-choice', 'label:has(input[aria-label="Variant automation lane edit armed"])');
  await save(s, 'flags').click(); await settled(s, 1); const request = s.requests[0].request, after = current(s);
  expect(request.action).toBe('edit-automation-lane'); expect(contextOf(request).samplerZoneDevices).toEqual([before.devices[s.deviceId]]);
  expect(after.automationLanes[s.laneId]).toMatchObject({ armed: true, visible: false, target: before.automationLanes[s.laneId].target, points: before.automationLanes[s.laneId].points, pointOrder: before.automationLanes[s.laneId].pointOrder });
  expect(Object.hasOwn(after.automationLanes[s.laneId], 'bypassed')).toBe(false); expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets);
});
check('the bypass form keeps unset Off as a no-op and toggles with static-level disclosure', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); await draft(s, 'bypass'); await expect(field(s, 'bypass', 'bypassed')).toBeFocused();
  await expect(scope(s, 'bypass')).toContainText('Not set'); await expect(save(s, 'bypass')).toBeDisabled(); await expect(form(s, 'bypass')).toContainText('Zone bypass uses the static zone level');
  await field(s, 'bypass', 'bypassed').check(); await field(s, 'bypass', 'bypassed').uncheck(); await expect(save(s, 'bypass')).toBeDisabled(); expect(s.requests).toHaveLength(0); expect(Object.hasOwn(current(s).automationLanes[s.laneId], 'bypassed')).toBe(false);
  await field(s, 'bypass', 'bypassed').check(); await original(s, info, 'zone-lane-bypass-choice', 'label:has(input[aria-label="Variant automation lane bypass edit bypassed"])'); await save(s, 'bypass').click(); await settled(s, 1);
  expect(current(s).automationLanes[s.laneId].bypassed).toBe(true); expect(current(s).automationLanes[s.laneId].points).toEqual(before.automationLanes[s.laneId].points);
  await publish(s, true); await draft(s, 'bypass'); await expect(field(s, 'bypass', 'bypassed')).toBeChecked(); await field(s, 'bypass', 'bypassed').uncheck(); await save(s, 'bypass').click(); await settled(s, 2);
  expect(current(s).automationLanes[s.laneId]).toMatchObject({ bypassed: false, armed: before.automationLanes[s.laneId].armed, visible: before.automationLanes[s.laneId].visible, points: before.automationLanes[s.laneId].points, pointOrder: before.automationLanes[s.laneId].pointOrder }); expect(current(s).devices).toEqual(before.devices);
});
check('both state forms refuse legacy-only and unavailable captured zone targets without bridge calls', async ({ page }, info) => {
  const value = fixture(), first = value.seed.entries[0]; value.seed.entries[0] = entry(first.project, first.variantId, false); const s = await open(page, info, value);
  for (const kind of ['flags', 'bypass'] as const) { await choose(s, kind); await expect(begin(s, kind)).toBeDisabled(); }
  const p = structuredClone(current(s)); p.devices[s.deviceId].degraded = true; p.revision++; validateProjectIntegrity(p); s.projects.set(p.id, p); await publish(s, true);
  for (const kind of ['flags', 'bypass'] as const) { await expect(begin(s, kind)).toBeDisabled(); await expect(form(s, kind).getByRole('status')).toBeVisible(); }
  expect(s.requests).toHaveLength(0);
});
check('both state drafts retain entered choices through stale metadata comparison and explicit Reload', async ({ page }, info) => {
  const s = await open(page, info); for (const kind of ['flags', 'bypass'] as const) { await draft(s, kind); await change(s, kind); }
  const p = structuredClone(current(s)); p.devices[s.deviceId].sampler!.keyZones![0].gainDb = -9; p.devices[s.deviceId].revision++; p.revision++; s.projects.set(p.id, p); await publish(s, false);
  for (const kind of ['flags', 'bypass'] as const) await expect(save(s, kind)).toBeDisabled();
  await expect(field(s, 'flags', 'armed')).toBeChecked(); await expect(field(s, 'flags', 'visible')).not.toBeChecked(); await expect(field(s, 'bypass', 'bypassed')).toBeChecked();
  await publish(s, true);
  for (const kind of ['flags', 'bypass'] as const) {
    await save(s, kind).click(); await expect(form(s, kind).getByRole('status')).toContainText('Reload the originals'); expect(s.requests).toHaveLength(0); await reload(s, kind).click(); await expect(scope(s, kind)).toContainText('-9 dB');
  }
  await expect(field(s, 'flags', 'armed')).toBeChecked(); await expect(field(s, 'flags', 'visible')).not.toBeChecked(); await expect(field(s, 'bypass', 'bypassed')).toBeChecked();
  await form(s, 'flags').getByRole('button', { name: 'Cancel variant automation lane edit draft', exact: true }).click(); await begin(s, 'flags').click(); await expect(field(s, 'flags', 'armed')).not.toBeChecked(); await expect(field(s, 'flags', 'visible')).toBeChecked(); await expect(save(s, 'flags')).toBeDisabled(); expect(s.requests).toHaveLength(0);
});
check('a held flags save excludes bypass competition and repeated activation through the shared parent', async ({ page }, info) => {
  const s = await open(page, info); for (const kind of ['flags', 'bypass'] as const) { await draft(s, kind); await change(s, kind); }
  const held = control(s, 'commit', true); await save(s, 'flags').click(); await held.entered; await expect(save(s, 'bypass')).toBeDisabled(); await expect(field(s, 'bypass', 'bypassed')).toBeDisabled(); await save(s, 'bypass').evaluate(node => (node as HTMLButtonElement).click()); expect(s.requests).toHaveLength(1);
  held.release(); await settled(s, 1); expect(current(s).automationLanes[s.laneId].armed).toBe(true); expect(Object.hasOwn(current(s).automationLanes[s.laneId], 'bypassed')).toBe(false); await expect(save(s, 'bypass')).toBeDisabled(); expect(s.requests).toHaveLength(1);
});
check('a held bypass save excludes flags and survives observed remount of both actual forms', async ({ page }, info) => {
  const s = await open(page, info); for (const kind of ['flags', 'bypass'] as const) { await draft(s, kind); await change(s, kind); }
  const held = control(s, 'commit', true); await save(s, 'bypass').click(); await held.entered; await expect(save(s, 'flags')).toBeDisabled(); await save(s, 'flags').evaluate(node => (node as HTMLButtonElement).click());
  await page.evaluate(() => window.__variantZoneLaneStateHarness.mount(false)); for (const kind of ['flags', 'bypass'] as const) await expect(form(s, kind)).toHaveCount(0);
  await page.evaluate(() => window.__variantZoneLaneStateHarness.mount(true)); for (const kind of ['flags', 'bypass'] as const) { await expect(form(s, kind)).toHaveCount(1); await form(s, kind).locator(':scope > summary').click(); await expect(begin(s, kind)).toBeDisabled(); }
  expect(s.requests).toHaveLength(1); held.release(); await settled(s, 1); expect(current(s).automationLanes[s.laneId]).toMatchObject({ bypassed: true, armed: false, visible: true }); expect(s.requests).toHaveLength(1);
});
check('throwing flags and hidden bypass acknowledgments retire captures and reject an old-view retry', async ({ page }, info) => {
  const s = await open(page, info), before = structuredClone(current(s)); await draft(s, 'flags'); await change(s, 'flags'); control(s, 'throw'); await save(s, 'flags').click(); await settled(s, 1);
  await expect(form(s, 'flags').getByRole('status')).toContainText('was not confirmed'); await expect(scope(s, 'flags')).toHaveCount(0); expect(current(s)).toEqual(before);
  await draft(s, 'bypass'); await change(s, 'bypass'); control(s, 'hidden'); await save(s, 'bypass').click(); await settled(s, 2); expect(current(s).automationLanes[s.laneId].bypassed).toBe(true); await expect(form(s, 'bypass').getByRole('status')).toContainText('was not confirmed');
  await draft(s, 'bypass'); await change(s, 'bypass'); await save(s, 'bypass').click(); await settled(s, 3); expect(s.requests[2].status).toBe('Controlled refusal/throw'); expect(s.requests[2].error).toContain('frame changed'); expect(current(s).automationLanes[s.laneId]).toMatchObject({ bypassed: true, armed: false, visible: true });
});
check('switching projects during a held state save confines its late acknowledgment to its original entry', async ({ page }, info) => {
  const s = await open(page, info), second = structuredClone(current(s, s.secondId)); await draft(s, 'bypass'); await change(s, 'bypass'); const held = control(s, 'commit', true); await save(s, 'bypass').click(); await held.entered;
  await page.evaluate(id => window.__variantZoneLaneStateHarness.select(id), s.secondId); held.release(); await settled(s, 1);
  const state = await page.evaluate(() => window.__variantZoneLaneStateHarness.get()); expect(state.projectId).toBe(s.secondId); expect(state.entries.find(e => e.project.id === s.projectId)!.project.automationLanes[s.laneId].bypassed).toBe(true); expect(state.entries.find(e => e.project.id === s.secondId)!.project).toEqual(second); expect(current(s, s.secondId)).toEqual(second);
  for (const kind of ['flags', 'bypass'] as const) await expect(form(s, kind).getByRole('status')).toHaveCount(0);
});
check('empty scoped lanes remain authorable in both forms independently of shared automation and device bypass', async ({ page }, info) => {
  const value = fixture((p, deviceId, laneId) => { p.devices[deviceId].parameters.gain.automatable = false; p.devices[deviceId].bypassed = true; p.automationLanes[laneId].points = {}; p.automationLanes[laneId].pointOrder = []; }), s = await open(page, info, value), before = structuredClone(current(s));
  for (const [index, kind] of (['flags', 'bypass'] as const).entries()) { if (index) await publish(s, true); await draft(s, kind); await change(s, kind); await save(s, kind).click(); await settled(s, index + 1); }
  expect(current(s).automationLanes[s.laneId]).toMatchObject({ armed: true, visible: false, bypassed: true, points: {}, pointOrder: [], target: before.automationLanes[s.laneId].target }); expect(current(s).devices).toEqual(before.devices); expect(current(s).assets).toEqual(before.assets);
});
check('compact inert zone names keep both state scopes and complete saved-device binding readable', async ({ page }, info) => {
  await page.setViewportSize({ width: 640, height: 720 }); const zoneId = 'zone_<img src=x onerror=alert(1)>', zoneName = '<b>Zone</b>' + '長'.repeat(55);
  const value = fixture((p, deviceId, laneId) => { p.devices[deviceId].name = '<img src=x onerror=alert(1)>' + 'S'.repeat(150); p.devices[deviceId].sampler!.keyZones![0].name = zoneName; p.devices[deviceId].sampler!.keyZones![0].automation!.id = zoneId; const target = p.automationLanes[laneId].target; if (target.kind === 'device') target.samplerZoneId = zoneId; }), s = await open(page, info, value);
  for (const kind of ['flags', 'bypass'] as const) { await draft(s, kind); await expect(scope(s, kind)).toContainText(zoneId); await expect(scope(s, kind)).toContainText(zoneName); await expect(scope(s, kind)).toContainText('-48 to 12 dB'); await form(s, kind).getByText('Captured Sampler zone devices · 1', { exact: true }).click(); }
  await expect(form(s, 'flags').getByLabel('Captured Sampler zone lane state originals', { exact: true })).toContainText(current(s).devices[s.deviceId].name); await expect(form(s, 'bypass').getByLabel('Captured Sampler zone lane bypass originals', { exact: true })).toContainText(current(s).devices[s.deviceId].name); await expect(page.locator('img')).toHaveCount(0);
  const binding = scope(s, 'bypass').locator(':scope > div:last-child'); await binding.scrollIntoViewIfNeeded(); await expect(binding).toBeInViewport(); await original(s, info, 'compact-zone-lane-state-binding', '[aria-label="Variant automation lane bypass edit draft scope"] > div:last-child');
  const box = await binding.boundingBox(); expect(box).toBeTruthy(); expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.x + box!.width).toBeLessThanOrEqual(640); expect(s.requests).toHaveLength(0);
});
