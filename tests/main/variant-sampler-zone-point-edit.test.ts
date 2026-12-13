import { isFixtureChild } from '../fixtures/owned-source-root';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, expect, it, vi, type MockInstance } from 'vitest';
import { createProject, entityBase, HUMAN_ACTOR, validateProjectIntegrity, type AIMuseProject, type AutomationLane, type MediaAsset, type ProjectTransaction } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import * as common from '../../src/common/human-variants';
import * as model from '../../src/renderer/variant-dialog-model';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';

const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_POINT_ROOT;
if (!output) throw new Error('Explicit owned Variant zone Main root required.');
const root: string = output;
type Request = Extract<common.HumanVariantRequest, { action: 'edit-automation-point' }>;
type State = { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
type Scene = { path: string; projects: ProjectService; state: State; projectId: string; variantId: string; deviceId: string; laneId: string; pointId: string; globalLaneId: string; globalPointId: string; input: string; inputBytes: Buffer; audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> }; journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> }; writes: MockInstance<typeof persistence.atomicWriteFile>; observations: unknown[] };
type Meta = { path: string; bytes: number; sha256: string };
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const meta = async (path: string): Promise<Meta> => { const b = await readFile(path); return { path, bytes: b.length, sha256: hash(b) }; };
const profilePath = (title: string) => join(root, 'profiles', 'main-' + hash(title).slice(0, 24) + '.json');
const declared: { title: string; profile: string }[] = [], files: Meta[] = [];
let active: Scene | undefined, runningTitle = '', currentPath = '';
let preparationPaths: string[] = [];
function check(title: string, body: () => Promise<void>) {
  declared.push({ title, profile: profilePath(title) });
  it(title, async () => {
    active = undefined; runningTitle = title; preparationPaths = []; currentPath = join(root, 'case-' + hash(title).slice(0, 24)); let error: string | undefined;
    try { await body(); } catch (cause) { error = String(cause); throw cause; }
    finally {
      const s = active as Scene | undefined, paths = [...new Set([...preparationPaths, ...(s ? [s.input, ...s.writes.mock.calls.map(call => call[0])] : [])])];
      const outputs: Meta[] = [], absences: string[] = []; const readErrors: string[] = [];
      for (const path of paths) { if (!isFixtureChild(currentPath, path)) { readErrors.push('Fixture output escaped owned case: ' + path); continue; } try { outputs.push(await meta(path)); } catch (cause) { if ((cause as NodeJS.ErrnoException).code === 'ENOENT') absences.push(path); else readErrors.push(String(cause)); } }
      let finalBranch: AIMuseProject | undefined, branchReadError: string | undefined;
      try { finalBranch = s?.variantId ? await s.projects.getBranch(s.variantId) : undefined; } catch (cause) { branchReadError = String(cause); }
      const profile = profilePath(title); await mkdir(join(root, 'profiles'), { recursive: true });
      await writeFile(profile, JSON.stringify({ title, error, observations: s?.observations, outputs, absences, readErrors, branchReadError, main: s?.projects.getProject(s.projectId), branch: finalBranch,
        calls: s ? { nativeStart: s.audio.start.mock.calls.length, prepares: s.audio.prepareProject.mock.calls.length, aborts: s.audio.abortPreparedProject.mock.calls.length, journalTransactions: s.journal.appendTransaction.mock.calls.length, writes: s.writes.mock.calls.map(call => call[0]) } : undefined,
        qualification: 'Actual ProjectService/Core/comparison/producer/owned snapshot/history with fake audio/journal/trace. Input is a metadata-only non-WAV sentinel, never decoded or represented as PCM. No actual native/IPC/MCP/playback/CU/AT/formal.' }, (_key, value) => value === undefined ? { unset: true } : typeof value === 'number' && !Number.isFinite(value) ? { nonFinite: String(value) } : value, 2) + '\n', { flag: 'wx' });
      files.push(await meta(profile)); vi.restoreAllMocks(); expect(readErrors).toEqual([]); if (s) expect(s.audio.start).not.toHaveBeenCalled();
    }
  });
}
afterAll(async () => { await writeFile(join(root, 'main-case-subjects.json'), JSON.stringify({ declared, files }, null, 2) + '\n', { flag: 'wx' }); });
async function open(title: string, sharedAutomatable = true): Promise<Scene> {
  const path = join(root, 'case-' + hash(runningTitle).slice(0, 24)); await mkdir(path, { recursive: true });
  const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start outside fixture.'); }),
    prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) });
  const journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
  const projects = new ProjectService({ appVersion: 'scope-fixture', checkpointRoot: join(path, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]);
  const state = projects as unknown as State, project = createProject('song', 'Recorded zone proposal'), owner = project.tracks[project.trackOrder[0]], device = makeBuiltinDevice(owner.id, 'sampler');
  const input = join(path, 'metadata-only-input.bin'), inputBytes = Buffer.from('Owned metadata-only sentinel, no WAV decoding.'); preparationPaths.push(input); await writeFile(input, inputBytes, { flag: 'wx' });
  const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Metadata only', mimeType: 'audio/wav', sha256: hash(inputBytes), byteLength: inputBytes.length, storage: 'linked', externalPath: input };
  Object.assign(device.parameters.gain, { min: -3, max: 3, value: 0, defaultValue: 0, automatable: sharedAutomatable });
  device.name = 'Recorded scoped Sampler'; device.sampler = { assetId: asset.id, rootNote: 60, keyZones: [
    { assetId: asset.id, rootNote: 60, lowerKey: 60, upperKey: 60, name: 'Low', gainDb: -6, automation: { id: 'zone_first', gain: true } },
    { assetId: asset.id, rootNote: 61, lowerKey: 61, upperKey: 61, gainDb: 3, automation: { id: 'zone_second', gain: true } },
  ] };
  project.assets[asset.id] = asset; project.devices[device.id] = device; owner.deviceIds.push(device.id);
  const point = { ...entityBase('point'), tick: 120, value: 0.7, curve: 'bezier' as const, tension: 0.25 }, globalPoint = { ...entityBase('point'), tick: 0, value: 0.5, curve: 'hold' as const };
  const lane: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain', samplerZoneId: 'zone_first' }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true };
  const globalLane: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain' }, points: { [globalPoint.id]: globalPoint }, pointOrder: [globalPoint.id], armed: false, visible: true };
  project.automationLanes[lane.id] = lane; owner.automationLaneIds.push(lane.id);
  if (sharedAutomatable) { project.automationLanes[globalLane.id] = globalLane; owner.automationLaneIds.push(globalLane.id); } validateProjectIntegrity(project);
  state.projects.set(project.id, project); state.operationIds.set(project.id, new Map()); state.changes.set(project.id, []); state.activeProjectId = project.id;
  const atomic = persistence.atomicWriteFile, writes = vi.spyOn(persistence, 'atomicWriteFile').mockImplementation(async (...args) => { if (!isFixtureChild(path, args[0])) throw new Error('Write outside owned case.'); return atomic(...args); });
  const s: Scene = { path, projects, state, projectId: project.id, variantId: '', deviceId: device.id, laneId: lane.id, pointId: point.id, globalLaneId: globalLane.id, globalPointId: globalPoint.id, input, inputBytes, audio: engine, journal, writes, observations: [{ sceneTag: title, initial: structuredClone(project) }] }; active = s;
  s.variantId = (await projects.createBranch(project.id, 'Zone point proposal', HUMAN_ACTOR)).variantId; return s;
}
const main = (s: Scene) => s.projects.getProject(s.projectId)!;
function frame(s: Scene) { return { expectedProject: model.variantProjectFrame(main(s)), expectedVariant: model.activeVariantFrame(main(s).variants[s.variantId])! }; }
const branch = (s: Scene) => (s.projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(s.variantId)!;
async function compare(s: Scene) { const response = await s.projects.manageHumanVariants({ action: 'compare', ...frame(s) }); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
async function packet(s: Scene, point: common.HumanVariantAutomationPointValue = { tick: 480, value: 0.8, curve: 'hold' }): Promise<Request> {
  const comparison = await compare(s), project = main(s), variant = project.variants[s.variantId], review: model.VariantReview = { observedProject: project, ...frame(s), comparison };
  const captured = model.captureVariantAutomationPointEditDraft(review, project, variant, s.laneId, s.pointId, true);
  const value = model.variantAutomationPointEditRequest(captured, project, variant, point); s.observations.push({ comparison, captured, request: value }); return value;
}
async function bytes(s: Scene) { const paths = [...new Set([s.input, ...s.writes.mock.calls.map(call => call[0])])]; return Promise.all(paths.map(meta)); }
async function refuse(s: Scene, request: unknown) {
  const before = structuredClone(main(s)), beforeBranch = structuredClone(branch(s).current), outputs = await bytes(s), writes = s.writes.mock.calls.length, journal = s.journal.appendTransaction.mock.calls.length, prepares = s.audio.prepareProject.mock.calls.length;
  const response = await s.projects.manageHumanVariants(request); s.observations.push({ refusal: request, response });
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main(s)).toEqual(before); expect(branch(s).current).toEqual(beforeBranch);
  expect(s.writes.mock.calls).toHaveLength(writes); expect(s.journal.appendTransaction.mock.calls).toHaveLength(journal); expect(s.audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await bytes(s)).toEqual(outputs);
}

check('comparison adds a separate detached complete Sampler capture while retaining legacy context', async () => {
  const s = await open('comparison'), c = await compare(s), before = structuredClone(branch(s).current);
  expect(c.variantAutomationPointEditContext).toEqual(common.buildHumanVariantAutomationPointEditContext(before));
  expect(Object.hasOwn(c.variantAutomationPointEditContext!, 'samplerZoneDevices')).toBe(false);
  expect(c.variantSamplerZoneAutomationPointEditContext!.samplerZoneDevices).toEqual([before.devices[s.deviceId]]);
  c.variantSamplerZoneAutomationPointEditContext!.samplerZoneDevices![0].sampler!.keyZones![0].name = 'Detached';
  expect(branch(s).current).toEqual(before); s.observations.push({ c, before });
});
check('one scoped point edits through actual HUMAN history without changing device sources or canonical lane', async () => {
  const s = await open('committed', false), before = (await s.projects.getBranch(s.variantId))!, request = await packet(s), service = s.projects as unknown as { applyBranchUnlocked(id: string, edit: ProjectTransaction, actor: unknown, observation: unknown): Promise<unknown> }, applied = vi.spyOn(service, 'applyBranchUnlocked');
  expect(await s.projects.manageHumanVariants(request)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!;
  expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets); expect(after.automationLanes[s.globalLaneId]).toEqual(before.automationLanes[s.globalLaneId]); expect(after.automationLanes[s.laneId].target).toEqual(before.automationLanes[s.laneId].target);
  expect(after.automationLanes[s.laneId].points[s.pointId]).toMatchObject({ id: s.pointId, createdAt: before.automationLanes[s.laneId].points[s.pointId].createdAt, createdBy: before.automationLanes[s.laneId].points[s.pointId].createdBy, value: 0.8, tick: 480, curve: 'hold', updatedBy: HUMAN_ACTOR.id });
  const edit = applied.mock.calls[0][1]; expect(edit.operations).toHaveLength(1); expect(edit.operations[0]).toMatchObject({ kind: 'automation.point.upsert', laneId: s.laneId, expectedDeviceRevision: before.devices[s.deviceId].revision });
  expect(main(s).automationLanes).toEqual(before.automationLanes); expect(await readFile(s.input)).toEqual(s.inputBytes);
  expect(await s.projects.undo(s.projectId)).toMatchObject({ status: 'committed' }); expect((await s.projects.getBranch(s.variantId))!.automationLanes).toEqual(before.automationLanes);
  expect(await s.projects.redo(s.projectId)).toMatchObject({ status: 'committed' }); expect((await s.projects.getBranch(s.variantId))!.automationLanes).toEqual(after.automationLanes); s.observations.push({ before, after, edit });
});
check('scoped requests require the new exact capture and cannot borrow the legacy descriptor', async () => {
  const s = await open('legacy-refusal'), request = await packet(s), c = await compare(s);
  request.expectedAutomationPointEdit = c.variantAutomationPointEditContext!; await refuse(s, request);
  const fresh = await packet(s); fresh.expectedAutomationPointEdit.samplerZoneDevices![0].sampler!.keyZones![0].gainDb = -9; await refuse(s, fresh);
  const project = main(s), review: model.VariantReview = { observedProject: project, ...frame(s), comparison: c };
  expect(() => model.captureVariantAutomationPointEditDraft(review, project, project.variants[s.variantId], s.laneId, s.pointId)).toThrow();
  expect(() => model.captureVariantAutomationPointRemovalDraft(review, project, project.variants[s.variantId], s.laneId, s.pointId)).toThrow();
});
check('normalized endpoints are accepted and invalid scoped values or caller authority have no effects', async () => {
  const s = await open('bounds');
  for (const value of [0, 1]) expect(await s.projects.manageHumanVariants(await packet(s, { tick: 120, value, curve: 'linear' }))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
  for (const value of [-0.1, 1.1, NaN, Infinity]) { const request = await packet(s); request.point.value = value; await refuse(s, request); }
  for (const key of ['actor', 'operations', 'label']) { const request = await packet(s); Object.assign(request, { [key]: 'caller authority' }); await refuse(s, request); }
});
check('same-frame metadata birth owner and opaque comparison drift refuse before effects', async () => {
  const s = await open('drift'), request = await packet(s), original = structuredClone(branch(s).current);
  for (const mode of ['zone', 'birth', 'owner', 'point'] as const) {
    const changed = structuredClone(original);
    if (mode === 'zone') changed.devices[s.deviceId].sampler!.keyZones![0].name = 'Drift';
    if (mode === 'birth') changed.devices[s.deviceId].createdAt = '2000-01-01T00:00:00.000Z';
    if (mode === 'owner') changed.devices[s.deviceId].trackId = changed.trackOrder[1];
    if (mode === 'point') changed.automationLanes[s.laneId].points[s.pointId].value = 0.4;
    branch(s).current = changed; await refuse(s, request); branch(s).current = structuredClone(original);
  }
  const opaque = await packet(s); opaque.expectedComparison.stateSha256 = 'a'.repeat(64); await refuse(s, opaque);
});
check('late Sampler metadata drift aborts a prepared point candidate without journaling it', async () => {
  const s = await open('late'), request = await packet(s), before = structuredClone(branch(s).current), calls = s.journal.appendTransaction.mock.calls.length;
  s.audio.prepareProject.mockImplementationOnce(async () => { const next = structuredClone(branch(s).current); next.devices[s.deviceId].sampler!.keyZones![0].name = 'Late captured change'; branch(s).current = next; });
  expect(await s.projects.manageHumanVariants(request)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(s.audio.abortPreparedProject).toHaveBeenCalledTimes(1); expect(s.journal.appendTransaction.mock.calls).toHaveLength(calls);
  expect(branch(s).current.automationLanes).toEqual(before.automationLanes); expect(branch(s).current.devices[s.deviceId].sampler!.keyZones![0].name).toBe('Late captured change'); s.observations.push({ request, before, after: branch(s).current });
});
check('legacy scoped creation and existing lane point and state actions still require complete originals', async () => {
  const s = await open('other-actions'), c = await compare(s), legacy = c.variantAutomationPointEditContext!, legacyLane = legacy.lanes.find(row => row.id === s.laneId)!;
  await refuse(s, { action: 'delete-automation-lane', ...frame(s), expectedComparison: c.comparisonCapture, expectedAutomationLaneRemoval: legacy, expectedLane: legacyLane });
  await refuse(s, { action: 'delete-automation-point', ...frame(s), expectedComparison: c.comparisonCapture, expectedAutomationPointRemoval: legacy, expectedLane: legacyLane, expectedPoint: legacyLane.points.find(row => row.id === s.pointId)! });
  await refuse(s, { action: 'edit-automation-lane-bypass', ...frame(s), expectedComparison: c.comparisonCapture, expectedAutomationLaneBypassEdit: legacy, expectedLane: legacyLane, bypassed: true });
  await refuse(s, { action: 'edit-automation-lane', ...frame(s), expectedComparison: c.comparisonCapture, expectedAutomationLaneEdit: legacy, expectedLane: legacyLane, flags: { armed: true, visible: false } });
  await refuse(s, { action: 'add-automation-point', ...frame(s), expectedComparison: c.comparisonCapture, expectedAutomationPointCreation: legacy, expectedLane: legacyLane, point: { tick: 960, value: 0.6, curve: 'linear' } });
});

check('legacy raw global point semantics and bounded imported-name history labels remain valid', async () => {
  const s = await open('global-label'), next = structuredClone(branch(s).current); next.devices[s.deviceId].parameters.gain.automatable = true; branch(s).current = next;
  const updatedMain = structuredClone(main(s)); updatedMain.variants[s.variantId].name = 'V'.repeat(500); s.state.projects.set(s.projectId, updatedMain);
  const c = await compare(s), context = c.variantAutomationPointEditContext!, lane = context.lanes.find(row => row.id === s.globalLaneId)!, old = lane.points.find(row => row.id === s.globalPointId)!;
  const request: Request = { action: 'edit-automation-point', ...frame(s), expectedComparison: c.comparisonCapture, expectedAutomationPointEdit: context, expectedLane: lane, expectedPoint: old, point: { tick: 240, value: -123.456789012345, curve: 'linear' } };
  const service = s.projects as unknown as { applyBranchUnlocked(id: string, edit: ProjectTransaction, actor: unknown, observation: unknown): Promise<unknown> }, applied = vi.spyOn(service, 'applyBranchUnlocked');
  const main500 = structuredClone(main(s)), branch500 = structuredClone(branch(s).current), response500 = await s.projects.manageHumanVariants(request);
  s.observations.push({ c, request, response500, qualification: 'Existing shared branch snapshot label/asset metadata limit still refuses a stored name500. The owned attempted snapshot is retained; no branch or Main publication.' });
  expect(response500).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main(s)).toEqual(main500); expect(branch(s).current).toEqual(branch500);
  const main480 = structuredClone(main(s)); main480.variants[s.variantId].name = 'V'.repeat(480); s.state.projects.set(s.projectId, main480);
  const c480 = await compare(s), request480: Request = { ...request, ...frame(s), expectedComparison: c480.comparisonCapture };
  const response480 = await s.projects.manageHumanVariants(request480); s.observations.push({ c480, request480, response480 });
  expect(response480).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); expect(branch(s).current.automationLanes[s.globalLaneId].points[s.globalPointId].value).toBe(request.point.value);
  expect(applied.mock.calls.at(-1)![1].label).toBe('Edit variant automation point'); expect(main(s).variants[s.variantId].name).toHaveLength(480); s.observations.push({ edit: applied.mock.calls.at(-1)![1] });
});
