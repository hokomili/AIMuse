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

const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_LANE_STATE_ROOT;
if (!output) throw new Error('Explicit owned Variant zone Main root required.');
const root: string = output;
type Request = Extract<common.HumanVariantRequest, { action: 'edit-automation-lane' | 'edit-automation-lane-bypass' }>;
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
        qualification: 'Actual ProjectService/Core/comparison/producer/owned snapshot/history with fake audio/journal/trace. Input is a metadata-only non-WAV sentinel, never decoded or represented as PCM. Lane Armed/Visible and bypass state subjects only. No actual native/IPC/MCP/playback/CU/AT/formal.' }, (_key, value) => value === undefined ? { unset: true } : typeof value === 'number' && !Number.isFinite(value) ? { nonFinite: String(value) } : value, 2) + '\n', { flag: 'wx' });
      files.push(await meta(profile)); vi.restoreAllMocks(); expect(readErrors).toEqual([]); if (s) expect(s.audio.start).not.toHaveBeenCalled();
    }
  });
}
afterAll(async () => { await writeFile(join(root, 'main-case-subjects.json'), JSON.stringify({ declared, files }, null, 2) + '\n', { flag: 'wx' }); });
async function open(title: string, sharedAutomatable = true, setup?: 'peers' | 'bypassed' | 'empty' | 'raw-global'): Promise<Scene> {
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
  if (setup === 'peers') {
    const first = { ...entityBase('point'), tick: 0, value: 0.2, curve: 'hold' as const }, last = { ...entityBase('point'), tick: 240, value: 0.9, curve: 'linear' as const };
    lane.points[first.id] = first; lane.points[last.id] = last; lane.pointOrder = [first.id, point.id, last.id];
  }
  if (setup === 'bypassed') { device.bypassed = true; lane.bypassed = true; }
  if (setup === 'empty') { device.bypassed = true; lane.points = {}; lane.pointOrder = []; }
  if (setup === 'raw-global') globalPoint.value = -123.456789012345;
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
function contextOf(request: Request) { return request.action === 'edit-automation-lane' ? request.expectedAutomationLaneEdit : request.expectedAutomationLaneBypassEdit; }
async function packet(s: Scene, kind: 'flags' | 'bypass', change?: common.HumanVariantAutomationLaneFlags | boolean, laneId = s.laneId, scoped = true): Promise<Request> {
  const comparison = await compare(s), project = main(s), variant = project.variants[s.variantId], review: model.VariantReview = { observedProject: project, ...frame(s), comparison };
  const captured = kind === 'flags' ? model.captureVariantAutomationLaneEditDraft(review, project, variant, laneId, scoped) : model.captureVariantAutomationLaneBypassEditDraft(review, project, variant, laneId, scoped);
  const request = kind === 'flags' ? model.variantAutomationLaneEditRequest(captured, project, variant, typeof change === 'object' ? change : { armed: !captured.lane.armed, visible: captured.lane.visible }) : model.variantAutomationLaneBypassEditRequest(captured, project, variant, typeof change === 'boolean' ? change : captured.lane.bypassed !== true);
  s.observations.push({ kind, comparison, captured, request }); return request;
}
async function bytes(s: Scene) { const paths = [...new Set([s.input, ...s.writes.mock.calls.map(call => call[0])])]; return Promise.all(paths.map(meta)); }
async function refuse(s: Scene, request: unknown) {
  const before = structuredClone(main(s)), beforeBranch = structuredClone(branch(s).current), outputs = await bytes(s), writes = s.writes.mock.calls.length, journal = s.journal.appendTransaction.mock.calls.length, prepares = s.audio.prepareProject.mock.calls.length;
  const response = await s.projects.manageHumanVariants(request); s.observations.push({ refusal: request, response });
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main(s)).toEqual(before); expect(branch(s).current).toEqual(beforeBranch);
  expect(s.writes.mock.calls).toHaveLength(writes); expect(s.journal.appendTransaction.mock.calls).toHaveLength(journal); expect(s.audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await bytes(s)).toEqual(outputs);
}

check('scoped Armed and Visible commit only lane state while preserving points targets sources and actual history', async () => {
  const s = await open('flags', true, 'peers'), beforeMain = structuredClone(main(s)), before = structuredClone(branch(s).current), lane = before.automationLanes[s.laneId], request = await packet(s, 'flags', { armed: true, visible: false });
  const service = s.projects as unknown as { applyBranchUnlocked(id: string, edit: ProjectTransaction, actor: unknown, observation: unknown): Promise<unknown> }, applied = vi.spyOn(service, 'applyBranchUnlocked'), response = await s.projects.manageHumanVariants(request);
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!, changed = after.automationLanes[s.laneId];
  expect(changed).toMatchObject({ id: lane.id, createdAt: lane.createdAt, createdBy: lane.createdBy, trackId: lane.trackId, target: lane.target, points: lane.points, pointOrder: lane.pointOrder, armed: true, visible: false, updatedBy: HUMAN_ACTOR.id });
  expect(Object.hasOwn(changed, 'bypassed')).toBe(false); expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets); expect(after.tracks).toEqual(before.tracks); expect(after.automationLanes[s.globalLaneId]).toEqual(before.automationLanes[s.globalLaneId]); expect(main(s).automationLanes).toEqual(beforeMain.automationLanes); expect(await readFile(s.input)).toEqual(s.inputBytes);
  expect(applied.mock.calls[0][1].operations).toEqual([{ kind: 'automation.lane.update', laneId: lane.id, changes: { armed: true, visible: false }, expectedRevision: lane.revision }]);
  expect(await s.projects.undo(s.projectId)).toMatchObject({ status: 'committed' }); expect((await s.projects.getBranch(s.variantId))!.automationLanes).toEqual(before.automationLanes);
  expect(await s.projects.redo(s.projectId)).toMatchObject({ status: 'committed' }); expect((await s.projects.getBranch(s.variantId))!.automationLanes).toEqual(after.automationLanes); s.observations.push({ before, request, response, after, edit: applied.mock.calls[0][1] });
});
check('scoped bypass toggles with complete point preservation and Undo restores the original unset state', async () => {
  const s = await open('bypass', true, 'peers'), before = structuredClone(branch(s).current), response = await s.projects.manageHumanVariants(await packet(s, 'bypass', true));
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!, lane = after.automationLanes[s.laneId];
  expect(lane.bypassed).toBe(true); expect(lane.armed).toBe(before.automationLanes[s.laneId].armed); expect(lane.visible).toBe(before.automationLanes[s.laneId].visible); expect(lane.points).toEqual(before.automationLanes[s.laneId].points); expect(lane.pointOrder).toEqual(before.automationLanes[s.laneId].pointOrder); expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets);
  expect(await s.projects.undo(s.projectId)).toMatchObject({ status: 'committed' }); expect((await s.projects.getBranch(s.variantId))!.automationLanes).toEqual(before.automationLanes); expect(Object.hasOwn(branch(s).current.automationLanes[s.laneId], 'bypassed')).toBe(false);
  expect(await s.projects.redo(s.projectId)).toMatchObject({ status: 'committed' }); expect((await s.projects.getBranch(s.variantId))!.automationLanes).toEqual(after.automationLanes);
  expect(await s.projects.manageHumanVariants(await packet(s, 'bypass', false))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); expect(branch(s).current.automationLanes[s.laneId].bypassed).toBe(false); expect(branch(s).current.automationLanes[s.laneId].points).toEqual(lane.points); s.observations.push({ before, response, after, final: branch(s).current });
});
check('empty scoped lanes on a bypassed nonautomatable shared Sampler keep all opt-in and static originals', async () => {
  const s = await open('empty', false, 'empty'), before = structuredClone(branch(s).current);
  for (const kind of ['flags', 'bypass'] as const) expect(await s.projects.manageHumanVariants(await packet(s, kind))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
  const after = (await s.projects.getBranch(s.variantId))!, lane = after.automationLanes[s.laneId]; expect(lane.points).toEqual({}); expect(lane.pointOrder).toEqual([]); expect(lane.target).toEqual(before.automationLanes[s.laneId].target); expect(lane.armed).toBe(true); expect(lane.visible).toBe(true); expect(lane.bypassed).toBe(true); expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets); validateProjectIntegrity(after); s.observations.push({ before, after });
});
check('both lane actions refuse legacy forged authority and no-op packets before effects or unset backfill', async () => {
  const s = await open('strict');
  for (const kind of ['flags', 'bypass'] as const) {
    const request = await packet(s, kind), legacy = (await compare(s)).variantAutomationPointEditContext!, missing = structuredClone(request);
    if (missing.action === 'edit-automation-lane') missing.expectedAutomationLaneEdit = legacy; else missing.expectedAutomationLaneBypassEdit = legacy;
    await refuse(s, missing);
    const forged = structuredClone(request); contextOf(forged).samplerZoneDevices![0].sampler!.keyZones![0].gainDb = -9; await refuse(s, forged);
    for (const key of ['actor', 'operations', 'label']) await refuse(s, { ...request, [key]: 'caller authority' });
    const noop = structuredClone(request); if (noop.action === 'edit-automation-lane') noop.flags = { armed: false, visible: true }; else noop.bypassed = false; await refuse(s, noop);
    const invalid = structuredClone(request) as unknown as Record<string, unknown>; if (kind === 'flags') invalid.flags = { armed: true, visible: false, points: [] }; else invalid.bypassed = 'true'; await refuse(s, invalid);
    expect(Object.hasOwn(branch(s).current.automationLanes[s.laneId], 'bypassed')).toBe(false);
  }
});
check('full zone device birth owner lane point and opaque drift refuse either state action without publication', async () => {
  const s = await open('drift'), original = structuredClone(branch(s).current);
  for (const kind of ['flags', 'bypass'] as const) {
    const request = await packet(s, kind);
    for (const fault of ['zone', 'birth', 'owner', 'point'] as const) {
      const changed = structuredClone(original);
      if (fault === 'zone') changed.devices[s.deviceId].sampler!.keyZones![0].name = 'Drift';
      if (fault === 'birth') changed.devices[s.deviceId].createdAt = '2000-01-01T00:00:00.000Z';
      if (fault === 'owner') changed.devices[s.deviceId].trackId = changed.trackOrder[1];
      if (fault === 'point') changed.automationLanes[s.laneId].points[s.pointId].value = 0.4;
      branch(s).current = changed; await refuse(s, request); branch(s).current = structuredClone(original);
    }
    const opaque = await packet(s, kind); opaque.expectedComparison.stateSha256 = 'a'.repeat(64); await refuse(s, opaque);
  }
});
check('late Sampler metadata drift aborts both prepared lane-state candidates without publishing their flags', async () => {
  const s = await open('late'); let aborts = s.audio.abortPreparedProject.mock.calls.length;
  for (const kind of ['flags', 'bypass'] as const) {
    const before = structuredClone(branch(s).current), request = await packet(s, kind), journal = s.journal.appendTransaction.mock.calls.length;
    s.audio.prepareProject.mockImplementationOnce(async () => { const next = structuredClone(branch(s).current); next.devices[s.deviceId].sampler!.keyZones![0].name = 'Late ' + kind; branch(s).current = next; });
    const response = await s.projects.manageHumanVariants(request); expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(s.audio.abortPreparedProject).toHaveBeenCalledTimes(++aborts); expect(s.journal.appendTransaction.mock.calls).toHaveLength(journal); expect(branch(s).current.automationLanes).toEqual(before.automationLanes); expect(branch(s).current.devices[s.deviceId].sampler!.keyZones![0].name).toBe('Late ' + kind); s.observations.push({ kind, before, request, response, after: branch(s).current });
  }
});
check('legacy raw global lanes retain default capture semantics through both ordinary state actions', async () => {
  const s = await open('legacy-global', true, 'raw-global'), before = structuredClone(branch(s).current);
  for (const kind of ['flags', 'bypass'] as const) {
    const request = await packet(s, kind, undefined, s.globalLaneId, false); expect(Object.hasOwn(contextOf(request), 'samplerZoneDevices')).toBe(false); expect(request.expectedLane.points[0].value).toBe(-123.456789012345);
    expect(await s.projects.manageHumanVariants(request)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
  }
  const after = (await s.projects.getBranch(s.variantId))!; expect(after.automationLanes[s.globalLaneId].points).toEqual(before.automationLanes[s.globalLaneId].points); expect(after.automationLanes[s.laneId]).toEqual(before.automationLanes[s.laneId]); expect(after.devices).toEqual(before.devices); s.observations.push({ before, after });
});
check('both overlong imported-name state labels use bounded text without changing stored variant names', async () => {
  const s = await open('labels'), main480 = structuredClone(main(s)); main480.variants[s.variantId].name = 'V'.repeat(480); s.state.projects.set(s.projectId, main480);
  const service = s.projects as unknown as { applyBranchUnlocked(id: string, edit: ProjectTransaction, actor: unknown, observation: unknown): Promise<unknown> }, applied = vi.spyOn(service, 'applyBranchUnlocked');
  for (const kind of ['flags', 'bypass'] as const) {
    const c = await compare(s), context = c.variantSamplerZoneAutomationPointEditContext!, lane = context.lanes.find(row => row.id === s.laneId)!;
    const request: Request = kind === 'flags' ? { action: 'edit-automation-lane', ...frame(s), expectedComparison: c.comparisonCapture, expectedAutomationLaneEdit: context, expectedLane: lane, flags: { armed: true, visible: false } } : { action: 'edit-automation-lane-bypass', ...frame(s), expectedComparison: c.comparisonCapture, expectedAutomationLaneBypassEdit: context, expectedLane: lane, bypassed: true };
    const response = await s.projects.manageHumanVariants(request); expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); expect(applied.mock.calls.at(-1)![1].label).toBe(kind === 'flags' ? 'Edit variant automation lane' : 'Edit variant automation lane bypass'); expect(main(s).variants[s.variantId].name).toHaveLength(480); s.observations.push({ kind, c, request, response, edit: applied.mock.calls.at(-1)![1] });
  }
});
