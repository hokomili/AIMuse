
import { expect, test, type Page, type TestInfo, type Locator } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createProject, entityBase, validateProjectIntegrity, type AutomationLane, type MediaAsset } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import * as model from '../../src/renderer/variant-dialog-model';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import type { GenericGroupFallbackEntry, GenericGroupFallbackSeed } from './variant-generic-automation-group-fallback-harness';
const output = process.env.AIMUSE_VARIANT_GENERIC_AUTOMATION_GROUP_FALLBACK_ROOT;
if (!output) throw new Error('Explicit owned generic group browser root required.');
const root: string = output, hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
type Meta = { path: string; bytes: number; sha256: string };
const meta = async (path: string): Promise<Meta> => { const b = await readFile(path); return { path, bytes: b.length, sha256: hash(b) }; };
type Scene = { page: Page; h: ReturnType<typeof fixture>; entry: GenericGroupFallbackEntry; requests: common.HumanVariantRequest[]; originals: Meta[] };
const scenes = new Map<string, Scene>(), declared: string[] = [], files: Meta[] = [];
const profilePath = (title: string) => join(root, 'profiles', 'browser-' + hash(title).slice(0, 24) + '.json');
function check(title: string, body: (args: { page: Page }, info: TestInfo) => Promise<void>) { declared.push(title); test(title, body); }
let server: ViteDevServer, url: string;
test.beforeAll(async () => {
  await mkdir(join(root, 'profiles'), { recursive: true });
  server = await createServer({ configFile: resolve('vite.renderer.config.ts'), logLevel: 'silent', server: { host: '127.0.0.1', port: 0, watch: null }, optimizeDeps: { entries: ['tests/renderer-browser/variant-generic-automation-group-fallback-harness.tsx'] } });
  await server.listen(); const address = server.httpServer?.address(); if (!address || typeof address === 'string') throw new Error('Generic group fixture did not bind.'); url = 'http://127.0.0.1:' + address.port;
});
test.afterEach(async ({ page }, info) => {
  const s = scenes.get(info.testId), final = await page.evaluate(() => ({ state: window.__genericGroupFallbackHarness?.get(), unexpected: window.__genericGroupFallbackUnexpected })).catch(cause => ({ unavailable: String(cause) }));
  const profile = profilePath(info.title), bytes = Buffer.from(JSON.stringify({ title: info.title, entry: s?.entry, requests: s?.requests, originals: s?.originals, final, errors: info.errors, qualification: 'Five actual group forms/model/styles/production dialog parent with Core-valid no-Sampler utility metadata and synthetic comparison frames. Controlled request-delivery adapter checks exact legacy request parity and returns no effects; actual Main/Core/owned snapshots are separate. No actual App/Main/native/IPC/MCP/audio/CU/AT/formal.' }, null, 2) + '\n');
  await writeFile(profile, bytes, { flag: 'wx' }); files.push({ path: profile, bytes: bytes.length, sha256: hash(bytes) }); await info.attach('generic-group-fallback-result', { path: profile, contentType: 'application/json' }); expect('unexpected' in final ? final.unexpected : []).toEqual([]);
});
test.afterAll(async ({ browserName }, info) => {
  if (server) await server.close(); if (declared.length !== 6 || new Set(declared).size !== 6) throw new Error('Generic group inventory mismatch.');
  const name = info.workerIndex === 0 ? 'browser-case-subjects.json' : 'browser-case-subjects-worker-' + info.workerIndex + '.json';
  await writeFile(join(root, name), JSON.stringify({ browserName, declared: declared.map(title => ({ title, profile: profilePath(title) })), files }, null, 2) + '\n', { flag: 'wx' });
});

const kinds = ['move', 'scale', 'duplicate', 'property', 'remove'] as const;
type Kind = typeof kinds[number];
type GenericSource = { project: ReturnType<typeof createProject>; variant: ReturnType<typeof createProject>['variants'][string]; lane: AutomationLane; point: AutomationLane['points'][string] };
const contextFields = { move: 'expectedAutomationPointGroupMove', scale: 'expectedAutomationPointGroupScale', duplicate: 'expectedAutomationPointGroupDuplication', property: 'expectedAutomationPointGroupProperty', remove: 'expectedAutomationPointGroupRemoval' } as const;
function contextOf(kind: Kind, request: common.HumanVariantRequest) { return (request as unknown as Record<string, unknown>)[contextFields[kind]] as NonNullable<ReturnType<typeof common.buildHumanVariantAutomationPointEditContext>>; }
function captureRequest(kind: Kind, h: GenericSource, r: model.VariantReview, scoped = true, mutate?: (captured: { review: model.VariantReview }) => void) {
  const ids = [h.point.id, h.lane.pointOrder[0]], { project, variant } = h;
  const finish = <T extends { review: model.VariantReview }>(captured: T, make: (value: T) => common.HumanVariantRequest) => { mutate?.(captured); return { captured, request: make(captured) }; };
  if (kind === 'move') return finish(model.captureVariantAutomationPointGroupMoveDraft(r, project, variant, h.lane.id, ids, scoped), c => model.variantAutomationPointGroupMoveRequest(c, project, variant, 60, 0));
  if (kind === 'scale') return finish(model.captureVariantAutomationPointGroupScaleDraft(r, project, variant, h.lane.id, ids, scoped), c => model.variantAutomationPointGroupScaleRequest(c, project, variant, { startTick: 480, timeScale: 1, valueScale: 1, valueCenter: 0 }));
  if (kind === 'duplicate') return finish(model.captureVariantAutomationPointGroupDuplicationDraft(r, project, variant, h.lane.id, ids, scoped), c => model.variantAutomationPointGroupDuplicationRequest(c, project, variant, 480));
  if (kind === 'property') return finish(model.captureVariantAutomationPointGroupPropertyDraft(r, project, variant, h.lane.id, ids, h.point.id, scoped), c => model.variantAutomationPointGroupPropertyRequest(c, project, variant, { kind: 'curve', value: 'hold' }));
  return finish(model.captureVariantAutomationPointGroupRemovalDraft(r, project, variant, h.lane.id, ids, scoped), c => model.variantAutomationPointGroupRemovalRequest(c, project, variant));
}


function fixture() {
  const project = createProject('song', 'Generic groups without Sampler'), owner = project.tracks[project.trackOrder[0]], device = makeBuiltinDevice(owner.id, 'utility');
  project.devices[device.id] = device; owner.deviceIds.push(device.id);
  const point = { ...entityBase('point'), tick: 120, value: 0.7, curve: 'bezier' as const, tension: 0.25 };
  const first = { ...entityBase('point'), tick: 0, value: 0.2, curve: 'hold' as const }, last = { ...entityBase('point'), tick: 240, value: 0.9, curve: 'linear' as const };
  const lane: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain' }, points: { [first.id]: first, [point.id]: point, [last.id]: last }, pointOrder: [first.id, point.id, last.id], armed: false, visible: true };
  project.automationLanes[lane.id] = lane; owner.automationLaneIds.push(lane.id);
  const snapshot: MediaAsset = { ...entityBase('asset'), kind: 'checkpoint', name: 'Synthetic metadata snapshot', mimeType: 'application/json', sha256: 'b'.repeat(64), byteLength: 1, storage: 'embedded', relativePath: 'synthetic.snapshot.json' };
  const checkpoint = { ...entityBase('checkpoint'), name: 'Synthetic checkpoint', projectRevision: project.revision, snapshotAssetId: snapshot.id, automatic: false };
  const variant = { ...entityBase('variant'), name: 'Generic proposal', baseCheckpointId: checkpoint.id, snapshotAssetId: snapshot.id, status: 'active' as const, projectRevision: project.revision };
  project.assets[snapshot.id] = snapshot; project.checkpoints[checkpoint.id] = checkpoint; project.variants[variant.id] = variant; validateProjectIntegrity(project);
  return { project, variant, lane, point, device };
}
function review(h: GenericSource, full = false): model.VariantReview {
  const p = h.project, expectedProject = model.variantProjectFrame(p), expectedVariant = model.activeVariantFrame(h.variant)!;
  const comparison = { projectId: p.id, variantId: h.variant.id, comparisonCapture: { version: 1 as const, projectId: p.id, projectRevision: p.revision, variantId: h.variant.id, variantRevision: h.variant.revision, stateSha256: hash(JSON.stringify(p)) },
    variantAutomationPointGroupMoveContext: common.buildHumanVariantAutomationPointGroupMoveContext(p), variantAutomationPointGroupScaleContext: common.buildHumanVariantAutomationPointGroupScaleContext(p), variantAutomationPointGroupDuplicationContext: common.buildHumanVariantAutomationPointGroupDuplicationContext(p), variantAutomationPointGroupPropertyContext: common.buildHumanVariantAutomationPointGroupPropertyContext(p), variantAutomationPointGroupRemovalContext: common.buildHumanVariantAutomationPointGroupRemovalContext(p),
    ...(full ? { variantSamplerZoneAutomationPointEditContext: common.buildHumanVariantAutomationPointEditContext(p, true) } : common.buildHumanVariantSamplerZonePointEditComparison(p)),
  } as unknown as common.HumanVariantComparison;
  return { observedProject: p, expectedProject, expectedVariant, comparison };
}

const labels = { move: 'movement', scale: 'scaling', duplicate: 'duplication', property: 'property', remove: 'removal' } as const;
const summaries = { move: 'Move variant automation points', scale: 'Scale variant automation points', duplicate: 'Duplicate variant automation points', property: 'Edit variant automation point group properties', remove: 'Remove variant automation points' } as const;
const form = (s: Scene, kind: Kind) => s.page.getByLabel('Variant automation point group ' + labels[kind] + ' proposal draft', { exact: true });
async function open(page: Page, info: TestInfo) {
  const h = fixture(), r = review(h), entry: GenericGroupFallbackEntry = { project: h.project, variantId: h.variant.id, expectedProject: r.expectedProject, expectedVariant: r.expectedVariant, comparison: r.comparison };
  const seed: GenericGroupFallbackSeed = { entries: [entry], projectId: h.project.id }, s: Scene = { page, h, entry, requests: [], originals: [] }; scenes.set(info.testId, s);
  await page.exposeFunction('__genericGroupFallbackBridge', (raw: common.HumanVariantRequest) => {
    const request = common.HumanVariantRequestSchema.parse(raw), kind = kinds.find(kind => captureRequest(kind, h, r, false).request.action === request.action); if (!kind) throw new Error('Only generic group fixture actions allowed.');
    expect(request).toEqual(captureRequest(kind, h, r, false).request); expect(Object.hasOwn(contextOf(kind, request), 'samplerZoneDevices')).toBe(false); s.requests.push(structuredClone(request)); return {};
  });
  await page.addInitScript(seed => {
    window.__genericGroupFallbackSeed = seed; window.__genericGroupFallbackUnexpected = [];
    Object.defineProperty(window, 'aimuse', { configurable: true, value: new Proxy({}, { get: (_object, key) => () => { window.__genericGroupFallbackUnexpected.push(String(key)); throw new Error('Native/IPC outside generic group fixture.'); } }) });
  }, seed);
  const html = await server.transformIndexHtml('/__variant-generic-group', '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#0e1015"><div id="root"></div><script type="module" src="/tests/renderer-browser/variant-generic-automation-group-fallback-harness.tsx"></script></body></html>');
  await page.route('**/__variant-generic-group', route => route.fulfill({ contentType: 'text/html', body: html })); await page.goto(url + '/__variant-generic-group'); await page.waitForFunction(() => Boolean(window.__genericGroupFallbackHarness)); return s;
}
async function original(s: Scene, info: TestInfo, name: string, target: Locator) { const path = info.outputPath(name + '.png'); await target.screenshot({ path, animations: 'disabled' }); s.originals.push(await meta(path)); await info.attach(name, { path, contentType: 'image/png' }); }
async function exercise(s: Scene, info: TestInfo, kind: Kind) {
  const f = form(s, kind); await f.locator(':scope > summary').click(); await expect(f.getByRole('combobox').first()).toBeEnabled(); await f.getByRole('combobox').first().selectOption(s.h.lane.id);
  for (const id of [s.h.point.id, s.h.lane.pointOrder[0]]) await f.getByRole('checkbox', { name: 'Choose recorded source automation point ' + id, exact: true }).check();
  if (kind === 'property') await f.getByLabel('Compared variant primary automation point for group property', { exact: true }).selectOption(s.h.point.id);
  const begin = f.getByRole('button', { name: /^Begin variant/ }); await expect(begin).toBeEnabled(); await begin.click();
  const scope = f.getByLabel('Variant automation point group ' + labels[kind] + ' draft scope', { exact: true }); await expect(scope).toBeVisible(); await expect(f.getByText('Captured Sampler zone devices · 0', { exact: true })).toHaveCount(0);
  if (kind === 'move') {
    await f.getByLabel('Variant automation point movement tick delta', { exact: true }).fill('60'); const value = f.getByLabel('Variant automation point movement normalized value delta', { exact: true }); await value.fill('0'); await original(s, info, 'generic-movement-normalized-delta', value.locator('..'));
  } else if (kind === 'scale') {
    await f.getByLabel('Variant automation point scaling start tick', { exact: true }).fill('480'); await f.getByLabel('Variant automation point scaling time multiplier', { exact: true }).fill('1'); await f.getByLabel('Variant automation point scaling value multiplier', { exact: true }).fill('1'); const center = f.getByLabel('Variant automation point scaling native value center', { exact: true }); await center.fill('0'); await expect(f.getByText('Native center range: -48 to 24 dB. Values are never clamped.', { exact: true })).toBeVisible(); await original(s, info, 'generic-scaling-native-center', center.locator('..'));
  } else if (kind === 'duplicate') await f.getByLabel('Variant automation point duplication destination tick', { exact: true }).fill('480');
  else if (kind === 'property') { await f.getByLabel('Variant automation point group property kind', { exact: true }).selectOption('curve'); const curve = f.getByLabel('Variant automation point group curve', { exact: true }); await curve.selectOption('hold'); await original(s, info, 'generic-group-explicit-curve', curve.locator('..')); }
  await expect(f.locator('button.primary')).toBeEnabled(); await f.locator('button.primary').click(); await expect.poll(() => s.requests.length).toBe(1); await expect.poll(() => s.page.evaluate(() => window.__genericGroupFallbackHarness.get().busy)).toBe(false); await expect(scope).toHaveCount(0);
  await expect(f.getByRole('checkbox', { checked: true })).toHaveCount(0); expect(Object.hasOwn(s.entry.comparison, 'variantSamplerZoneAutomationPointEditContext')).toBe(false);
}
check('generic movement form exposes normalized input and dispatches legacy capture without Sampler data', async ({ page }, info) => { const s = await open(page, info); await exercise(s, info, 'move'); });
check('generic scaling form exposes native center and dispatches legacy capture without Sampler data', async ({ page }, info) => { const s = await open(page, info); await exercise(s, info, 'scale'); });
check('generic duplication form dispatches explicit destination with legacy capture without Sampler data', async ({ page }, info) => { const s = await open(page, info); await exercise(s, info, 'duplicate'); });
check('generic property form dispatches explicit primary curve with legacy capture without Sampler data', async ({ page }, info) => { const s = await open(page, info); await exercise(s, info, 'property'); });
check('generic removal form dispatches explicit selected IDs with legacy capture without Sampler data', async ({ page }, info) => { const s = await open(page, info); await exercise(s, info, 'remove'); });
check('all five generic forms refuse present malformed full data and recover only when the field is absent', async ({ page }, info) => {
  const s = await open(page, info); for (const kind of kinds) { await page.getByText(summaries[kind], { exact: true }).click(); await expect(form(s, kind).getByRole('combobox').first()).toBeEnabled(); }
  for (const full of [null, {}]) {
    await page.evaluate(({ value, full }) => window.__genericGroupFallbackHarness.publish({ ...value, comparison: { ...value.comparison, variantSamplerZoneAutomationPointEditContext: full } } as unknown as GenericGroupFallbackEntry, true), { value: s.entry, full });
    for (const kind of kinds) { await expect(form(s, kind).getByRole('combobox').first()).toBeDisabled(); await expect(form(s, kind).getByRole('button', { name: /^Begin variant/ })).toBeDisabled(); }
  }
  await page.evaluate(value => window.__genericGroupFallbackHarness.publish(value, true), s.entry); for (const kind of kinds) await expect(form(s, kind).getByRole('combobox').first()).toBeEnabled(); expect(s.requests).toHaveLength(0);
});
