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

const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_POINT_GROUP_MOVE_ROOT;
if (!output) throw new Error('Explicit owned Variant zone Main root required.');
const root: string = output;
type Request = Extract<common.HumanVariantRequest, { action: 'move-automation-points' }>;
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
        qualification: 'Actual ProjectService/Core/comparison/producer/owned snapshot/history with fake audio/journal/trace. Input is a metadata-only non-WAV sentinel, never decoded or represented as PCM. Selected scoped point-group common movement/native display mapping/exact identity-history subjects only. No actual native/IPC/MCP/playback/CU/AT/formal.' }, (_key, value) => value === undefined ? { unset: true } : typeof value === 'number' && !Number.isFinite(value) ? { nonFinite: String(value) } : value, 2) + '\n', { flag: 'wx' });
      files.push(await meta(profile)); vi.restoreAllMocks(); expect(readErrors).toEqual([]); if (s) expect(s.audio.start).not.toHaveBeenCalled();
    }
  });
}
afterAll(async () => { await writeFile(join(root, 'main-case-subjects.json'), JSON.stringify({ declared, files }, null, 2) + '\n', { flag: 'wx' }); });
async function open(title: string, sharedAutomatable = true, setup?: 'peers' | 'bypassed' | 'empty' | 'raw-global' | 'peer-max' | 'fixed'): Promise<Scene> {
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
  if ((setup === 'peers' || setup === 'peer-max' || setup === 'fixed')) {
    const first = { ...entityBase('point'), revision: 0, tick: 0, value: 0.2, curve: 'hold' as const }, last = { ...entityBase('point'), tick: 240, value: 0.9, curve: 'linear' as const };
    first.createdBy = 'fixture-source-creator'; first.updatedBy = 'fixture-source-editor'; point.createdBy = 'fixture-primary-creator'; point.updatedBy = 'fixture-primary-editor';
    if (setup === 'peer-max') first.revision = Number.MAX_SAFE_INTEGER;
    lane.points[first.id] = first; lane.points[last.id] = last; lane.pointOrder = [first.id, point.id, last.id];
  }
  if (setup === 'bypassed') { device.bypassed = true; lane.bypassed = true; }
  if (setup === 'empty') { device.bypassed = true; lane.bypassed = true; lane.points = {}; lane.pointOrder = []; }
  if (setup === 'raw-global') globalPoint.value = -123.456789012345;
  project.automationLanes[lane.id] = lane; owner.automationLaneIds.push(lane.id);
  if (sharedAutomatable) { project.automationLanes[globalLane.id] = globalLane; owner.automationLaneIds.push(globalLane.id); } if ((setup === 'peers' || setup === 'peer-max' || setup === 'fixed')) {
    const peerPoint = { ...entityBase('point'), tick: 30, value: -2.5, curve: 'hold' as const }, peer: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'track', parameter: 'gainDb' }, points: { [peerPoint.id]: peerPoint }, pointOrder: [peerPoint.id], armed: true, visible: false };
    project.automationLanes[peer.id] = peer; owner.automationLaneIds = [peer.id, lane.id, ...owner.automationLaneIds.filter(id => id !== lane.id)];
  }
  if (setup === 'fixed') { Object.assign(device.parameters.gain, { min: 0, max: 0, value: 0, defaultValue: 0, automatable: false }); device.bypassed = true; lane.bypassed = true; }
  validateProjectIntegrity(project);
  state.projects.set(project.id, project); state.operationIds.set(project.id, new Map()); state.changes.set(project.id, []); state.activeProjectId = project.id;
  const atomic = persistence.atomicWriteFile, writes = vi.spyOn(persistence, 'atomicWriteFile').mockImplementation(async (...args) => { if (!isFixtureChild(path, args[0])) throw new Error('Write outside owned case.'); return atomic(...args); });
  const s: Scene = { path, projects, state, projectId: project.id, variantId: '', deviceId: device.id, laneId: lane.id, pointId: point.id, globalLaneId: globalLane.id, globalPointId: globalPoint.id, input, inputBytes, audio: engine, journal, writes, observations: [{ sceneTag: title, initial: structuredClone(project) }] }; active = s;
  s.variantId = (await projects.createBranch(project.id, 'Zone point proposal', HUMAN_ACTOR)).variantId; return s;
}
const main = (s: Scene) => s.projects.getProject(s.projectId)!;
function frame(s: Scene) { return { expectedProject: model.variantProjectFrame(main(s)), expectedVariant: model.activeVariantFrame(main(s).variants[s.variantId])! }; }
const branch = (s: Scene) => (s.projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(s.variantId)!;
async function compare(s: Scene) { const response = await s.projects.manageHumanVariants({ action: 'compare', ...frame(s) }); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
async function observed(s: Scene, deltaTicks = 60, deltaValue = 0, pointIds = [s.pointId, branch(s).current.automationLanes[s.laneId].pointOrder[0]]): Promise<Request> {
  const comparison = await compare(s), context = comparison.variantSamplerZoneAutomationPointEditContext!;
  return { action: 'move-automation-points', ...frame(s), expectedComparison: comparison.comparisonCapture, expectedAutomationPointGroupMove: context, expectedLane: context.lanes.find(row => row.id === s.laneId)!, pointIds, deltaTicks, deltaValue };
}
async function packet(s: Scene, deltaTicks = 60, deltaValue = 0, pointIds = [s.pointId, branch(s).current.automationLanes[s.laneId].pointOrder[0]]): Promise<Request> {
  const comparison = await compare(s), project = main(s), variant = project.variants[s.variantId], review: model.VariantReview = { observedProject: project, ...frame(s), comparison };
  const captured = model.captureVariantAutomationPointGroupMoveDraft(review, project, variant, s.laneId, pointIds, true), request = model.variantAutomationPointGroupMoveRequest(captured, project, variant, deltaTicks, deltaValue);
  s.observations.push({ comparison, captured, request }); return request;
}
function watchEdits(s: Scene) {
  const service = s.projects as unknown as { applyBranchUnlocked(id: string, edit: ProjectTransaction, actor: unknown, observation: unknown): Promise<unknown> };
  return vi.spyOn(service, 'applyBranchUnlocked');
}
async function bytes(s: Scene) { const paths = [...new Set([s.input, ...s.writes.mock.calls.map(call => call[0])])]; return Promise.all(paths.map(meta)); }
async function refuse(s: Scene, request: unknown) {
  const before = structuredClone(main(s)), beforeBranch = structuredClone(branch(s).current), outputs = await bytes(s), writes = s.writes.mock.calls.length, journal = s.journal.appendTransaction.mock.calls.length, prepares = s.audio.prepareProject.mock.calls.length;
  const response = await s.projects.manageHumanVariants(request); s.observations.push({ refusal: request, response });
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main(s)).toEqual(before); expect(branch(s).current).toEqual(beforeBranch);
  expect(s.writes.mock.calls).toHaveLength(writes); expect(s.journal.appendTransaction.mock.calls).toHaveLength(journal); expect(s.audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await bytes(s)).toEqual(outputs);
}

check('forward time-only movement preserves exact point values identities fields and history with descending guarded updates', async () => {
  const s = await open('forward', true, 'peers'), before = structuredClone(branch(s).current), beforeMain = structuredClone(main(s)), old = before.automationLanes[s.laneId], ids = [...old.pointOrder].reverse(), request = await packet(s, 120, 0, ids), applied = watchEdits(s), response = await s.projects.manageHumanVariants(request);
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!, lane = after.automationLanes[s.laneId];
  expect(Object.keys(lane.points).sort()).toEqual(Object.keys(old.points).sort()); expect(lane.pointOrder).toEqual(old.pointOrder);
  for (const id of old.pointOrder) expect(lane.points[id]).toMatchObject({ id, tick: old.points[id].tick + 120, value: old.points[id].value, curve: old.points[id].curve, revision: old.points[id].revision + 1, createdAt: old.points[id].createdAt, createdBy: old.points[id].createdBy, updatedBy: HUMAN_ACTOR.id });
  for (const id of old.pointOrder) { expect(lane.points[id].tension).toBe(old.points[id].tension); expect(Object.hasOwn(lane.points[id], 'tension')).toBe(Object.hasOwn(old.points[id], 'tension')); }
  expect(lane.revision).toBe(old.revision + 3); expect(lane.target).toEqual(old.target); expect(lane.armed).toBe(old.armed); expect(lane.visible).toBe(old.visible);
  expect(applied.mock.calls[0][1].operations.map(operation => ({ kind: operation.kind, ...('point' in operation ? { pointId: operation.point.id } : {}), ...('expectedRevision' in operation ? { expectedRevision: operation.expectedRevision } : {}), ...('expectedDeviceRevision' in operation ? { expectedDeviceRevision: operation.expectedDeviceRevision } : {}) }))).toEqual([...old.pointOrder].reverse().map((pointId, index) => ({ kind: 'automation.point.upsert', pointId, expectedRevision: old.revision + index, expectedDeviceRevision: before.devices[s.deviceId].revision })));
  expect(after.tracks).toEqual(before.tracks); expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets); expect(after.automationLanes[s.globalLaneId]).toEqual(before.automationLanes[s.globalLaneId]); expect(main(s).automationLanes).toEqual(beforeMain.automationLanes);
  expect(await s.projects.undo(s.projectId)).toMatchObject({ status: 'committed' }); expect((await s.projects.getBranch(s.variantId))!.automationLanes).toEqual(before.automationLanes);
  expect(await s.projects.redo(s.projectId)).toMatchObject({ status: 'committed' }); expect((await s.projects.getBranch(s.variantId))!.automationLanes).toEqual(after.automationLanes); s.observations.push({ before, request, response, after, edit: applied.mock.calls[0][1] });
});
check('backward time and level movement preserves curves tension and a maximum-revision unselected peer', async () => {
  const s = await open('backward', true, 'peer-max'), before = structuredClone(branch(s).current), old = before.automationLanes[s.laneId], ids = [old.pointOrder[2], s.pointId], request = await packet(s, -60, 0.1, ids), applied = watchEdits(s), response = await s.projects.manageHumanVariants(request);
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!, lane = after.automationLanes[s.laneId], appliedValue = 1 - old.points[old.pointOrder[2]].value;
  for (const id of ids) { expect(lane.points[id]).toMatchObject({ id, tick: old.points[id].tick - 60, value: Math.min(1, old.points[id].value + appliedValue), curve: old.points[id].curve, revision: old.points[id].revision + 1, createdBy: old.points[id].createdBy }); expect(lane.points[id].tension).toBe(old.points[id].tension); }
  expect(lane.points[old.pointOrder[0]]).toEqual(old.points[old.pointOrder[0]]); expect(lane.points[old.pointOrder[0]].revision).toBe(Number.MAX_SAFE_INTEGER); expect(lane.pointOrder).toEqual(old.pointOrder);
  expect(applied.mock.calls[0][1].operations.map(operation => 'point' in operation ? operation.point.id : undefined)).toEqual([s.pointId, old.pointOrder[2]]);
  expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets); expect(await s.projects.undo(s.projectId)).toMatchObject({ status: 'committed' }); expect((await s.projects.getBranch(s.variantId))!.automationLanes).toEqual(before.automationLanes);
  s.observations.push({ before, request, response, after, edit: applied.mock.calls[0][1] });
});
check('common endpoint bounds allow scoped level movement independently from a valid fixed nonautomatable shared descriptor', async () => {
  const s = await open('fixed-native', false, 'fixed'), before = structuredClone(branch(s).current), old = before.automationLanes[s.laneId], request = await packet(s, -1000, 1000, [...old.pointOrder]), response = await s.projects.manageHumanVariants(request);
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!, lane = after.automationLanes[s.laneId], appliedValue = 1 - old.points[old.pointOrder[2]].value;
  for (const id of old.pointOrder) { expect(lane.points[id].tick).toBe(old.points[id].tick); expect(lane.points[id].value).toBe(Math.min(1, old.points[id].value + appliedValue)); expect(lane.points[id].curve).toBe(old.points[id].curve); expect(lane.points[id].tension).toBe(old.points[id].tension); }
  expect(after.devices).toEqual(before.devices); expect(after.devices[s.deviceId].parameters.gain).toMatchObject({ min: 0, max: 0, automatable: false }); expect(after.assets).toEqual(before.assets);
  s.observations.push({ before, request, response, after, appliedValue });
});
check('missing forged collision no-op invalid shifts caller authority and point or lane budgets refuse before effects', async () => {
  const s = await open('strict', true, 'peers'), request = await packet(s), c = await compare(s), original = structuredClone(branch(s).current);
  await refuse(s, { ...request, expectedAutomationPointGroupMove: c.variantAutomationPointGroupMoveContext }); const forged = structuredClone(request); forged.expectedAutomationPointGroupMove.samplerZoneDevices![0].sampler!.keyZones![0].gainDb = -9; await refuse(s, forged);
  for (const pointIds of [[], [s.pointId, s.pointId], ['absent'], Array.from({ length: 513 }, (_, i) => 'point_' + i)]) await refuse(s, { ...request, pointIds });
  for (const deltaTicks of [0.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) await refuse(s, { ...request, deltaTicks }); for (const deltaValue of [Infinity, NaN]) await refuse(s, { ...request, deltaValue });
  await refuse(s, { ...request, deltaTicks: 0, deltaValue: 0 }); await refuse(s, { ...request, deltaTicks: -1000, deltaValue: 0 }); await refuse(s, { ...request, deltaTicks: 120, deltaValue: 0 });
  for (const key of ['actor', 'operations', 'label', 'points', 'idMap', 'levelDeltaDb']) await refuse(s, { ...request, [key]: 'caller authority' });
  const pointBudget = structuredClone(original); pointBudget.automationLanes[s.laneId].points[s.pointId].revision = Number.MAX_SAFE_INTEGER; branch(s).current = pointBudget; await refuse(s, await observed(s)); branch(s).current = structuredClone(original);
  const laneBudget = structuredClone(original); laneBudget.automationLanes[s.laneId].revision = Number.MAX_SAFE_INTEGER; branch(s).current = laneBudget; await refuse(s, await observed(s));
});

check('selected peer full Sampler birth owner order and opaque drift refuse a captured movement', async () => {
  const s = await open('drift', true, 'peers'), request = await packet(s), original = structuredClone(branch(s).current);
  for (const fault of ['selected', 'peer', 'zone', 'birth', 'owner', 'order'] as const) {
    const changed = structuredClone(original), lane = changed.automationLanes[s.laneId];
    if (fault === 'selected') lane.points[s.pointId].tension = -0.5;
    if (fault === 'peer') lane.points[lane.pointOrder[2]].createdBy = 'Different peer';
    if (fault === 'zone') changed.devices[s.deviceId].sampler!.keyZones![0].name = 'Changed same ID';
    if (fault === 'birth') changed.devices[s.deviceId].createdAt = '2000-01-01T00:00:00.000Z';
    if (fault === 'owner') changed.devices[s.deviceId].trackId = changed.trackOrder.find(id => id !== lane.trackId)!;
    if (fault === 'order') lane.pointOrder.reverse();
    branch(s).current = changed; await refuse(s, request); branch(s).current = structuredClone(original);
  }
  await refuse(s, { ...request, expectedComparison: { ...request.expectedComparison, stateSha256: 'a'.repeat(64) } });
});
check('late full Sampler drift aborts prepared movement without publishing changed points or journal', async () => {
  const s = await open('late', true, 'peers'), request = await packet(s), before = structuredClone(branch(s).current), journal = s.journal.appendTransaction.mock.calls.length;
  s.audio.prepareProject.mockImplementationOnce(async () => { const next = structuredClone(branch(s).current); next.devices[s.deviceId].sampler!.keyZones![0].name = 'Late change'; branch(s).current = next; });
  const response = await s.projects.manageHumanVariants(request); expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(s.audio.abortPreparedProject).toHaveBeenCalledTimes(1); expect(s.journal.appendTransaction.mock.calls).toHaveLength(journal);
  expect(branch(s).current.automationLanes).toEqual(before.automationLanes); expect(branch(s).current.tracks).toEqual(before.tracks); expect(branch(s).current.devices[s.deviceId].sampler!.keyZones![0].name).toBe('Late change'); s.observations.push({ before, request, response, retained: branch(s).current });
});
check('legacy normalized movement fixed-range zero rule and bounded imported-name label remain exact', async () => {
  const s = await open('legacy', true, 'peers'), before = structuredClone(branch(s).current), imported = structuredClone(main(s)); imported.variants[s.variantId].name = 'V'.repeat(480); s.state.projects.set(s.projectId, imported);
  const c = await compare(s), context = c.variantAutomationPointGroupMoveContext!, lane = context.lanes.find(row => row.id === s.globalLaneId)!;
  const request: Request = { action: 'move-automation-points', ...frame(s), expectedComparison: c.comparisonCapture, expectedAutomationPointGroupMove: context, expectedLane: lane, pointIds: [s.globalPointId], deltaTicks: 60, deltaValue: 0.1 }, applied = watchEdits(s), response = await s.projects.manageHumanVariants(request);
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!;
  expect(after.automationLanes[s.globalLaneId].points[s.globalPointId]).toMatchObject({ id: s.globalPointId, tick: 60, value: 0.6, curve: before.automationLanes[s.globalLaneId].points[s.globalPointId].curve });
  expect(applied.mock.calls[0][1].label).toBe('Move variant automation points'); expect(main(s).variants[s.variantId].name).toHaveLength(480); expect(after.automationLanes[s.laneId]).toEqual(before.automationLanes[s.laneId]);
  const fixed = structuredClone(branch(s).current); Object.assign(fixed.devices[s.deviceId].parameters.gain, { min: 0, max: 0, value: 0, defaultValue: 0 }); branch(s).current = fixed;
  const currentComparison = await compare(s), currentContext = currentComparison.variantAutomationPointGroupMoveContext!, currentLane = currentContext.lanes.find(row => row.id === s.globalLaneId)!;
  const fixedRequest: Request = { action: 'move-automation-points', ...frame(s), expectedComparison: currentComparison.comparisonCapture, expectedAutomationPointGroupMove: currentContext, expectedLane: currentLane, pointIds: [s.globalPointId], deltaTicks: 60, deltaValue: 0.1 };
  await refuse(s, fixedRequest); expect(await s.projects.manageHumanVariants({ ...fixedRequest, deltaValue: 0 })).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
  const timeOnly = (await s.projects.getBranch(s.variantId))!; expect(timeOnly.automationLanes[s.globalLaneId].points[s.globalPointId]).toMatchObject({ tick: 120, value: 0.6 }); s.observations.push({ before, request, response, after, fixedRequest, timeOnly });
});
check('safe upper tick clamping moves all identities to the complete endpoint without any value roundtrip', async () => {
  const s = await open('upper', true, 'peers'), before = structuredClone(branch(s).current), old = before.automationLanes[s.laneId], request = await packet(s, Number.MAX_SAFE_INTEGER, 0, [...old.pointOrder]), response = await s.projects.manageHumanVariants(request);
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!, lane = after.automationLanes[s.laneId], appliedTicks = Number.MAX_SAFE_INTEGER - 240;
  expect(lane.pointOrder).toEqual(old.pointOrder); for (const id of old.pointOrder) { expect(lane.points[id].tick).toBe(old.points[id].tick + appliedTicks); expect(lane.points[id].value).toBe(old.points[id].value); expect(lane.points[id].curve).toBe(old.points[id].curve); expect(lane.points[id].tension).toBe(old.points[id].tension); }
  expect(lane.points[old.pointOrder[2]].tick).toBe(Number.MAX_SAFE_INTEGER); expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets); s.observations.push({ before, request, response, after, appliedTicks });
});
