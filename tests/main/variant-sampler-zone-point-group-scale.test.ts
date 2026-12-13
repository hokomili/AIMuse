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

const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_POINT_GROUP_SCALE_ROOT;
if (!output) throw new Error('Explicit owned Variant zone Main root required.');
const root: string = output;
type Request = Extract<common.HumanVariantRequest, { action: 'scale-automation-points' }>;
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
        qualification: 'Actual ProjectService/Core/comparison/producer/owned snapshot/history with fake audio/journal/trace. Input is a metadata-only non-WAV sentinel, never decoded or represented as PCM. Selected scoped point-group native-center scaling/exact identity-history subjects only. No actual native/IPC/MCP/playback/CU/AT/formal.' }, (_key, value) => value === undefined ? { unset: true } : typeof value === 'number' && !Number.isFinite(value) ? { nonFinite: String(value) } : value, 2) + '\n', { flag: 'wx' });
      files.push(await meta(profile)); vi.restoreAllMocks(); expect(readErrors).toEqual([]); if (s) expect(s.audio.start).not.toHaveBeenCalled();
    }
  });
}
afterAll(async () => { await writeFile(join(root, 'main-case-subjects.json'), JSON.stringify({ declared, files }, null, 2) + '\n', { flag: 'wx' }); });
async function open(title: string, sharedAutomatable = true, setup?: 'peers' | 'bypassed' | 'empty' | 'raw-global' | 'peer-max' | 'fixed' | 'selected-max' | 'rounded'): Promise<Scene> {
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
  if ((setup === 'peers' || setup === 'peer-max' || setup === 'fixed' || setup === 'selected-max' || setup === 'rounded')) {
    const first = { ...entityBase('point'), revision: 0, tick: 0, value: 0.2, curve: 'hold' as const }, last = { ...entityBase('point'), tick: 240, value: 0.9, curve: 'linear' as const };
    first.createdBy = 'fixture-source-creator'; first.updatedBy = 'fixture-source-editor'; point.createdBy = 'fixture-primary-creator'; point.updatedBy = 'fixture-primary-editor';
    if (setup === 'peer-max') first.revision = Number.MAX_SAFE_INTEGER;
    if (setup === 'selected-max') point.revision = Number.MAX_SAFE_INTEGER;
    if (setup === 'rounded') { first.revision = Number.MAX_SAFE_INTEGER; point.tick = 3; last.tick = 6; }
    lane.points[first.id] = first; lane.points[last.id] = last; lane.pointOrder = [first.id, point.id, last.id];
  }
  if (setup === 'bypassed') { device.bypassed = true; lane.bypassed = true; }
  if (setup === 'empty') { device.bypassed = true; lane.bypassed = true; lane.points = {}; lane.pointOrder = []; }
  if (setup === 'raw-global') globalPoint.value = -123.456789012345;
  project.automationLanes[lane.id] = lane; owner.automationLaneIds.push(lane.id);
  if (sharedAutomatable) { project.automationLanes[globalLane.id] = globalLane; owner.automationLaneIds.push(globalLane.id); } if ((setup === 'peers' || setup === 'peer-max' || setup === 'fixed' || setup === 'selected-max' || setup === 'rounded')) {
    const peerPoint = { ...entityBase('point'), tick: 30, value: -2.5, curve: 'hold' as const }, peer: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'track', parameter: 'gainDb' }, points: { [peerPoint.id]: peerPoint }, pointOrder: [peerPoint.id], armed: true, visible: false };
    project.automationLanes[peer.id] = peer; owner.automationLaneIds = [peer.id, lane.id, ...owner.automationLaneIds.filter(id => id !== lane.id)];
  }
  if (setup === 'fixed' || setup === 'selected-max' || setup === 'rounded') { Object.assign(device.parameters.gain, { min: 0, max: 0, value: 0, defaultValue: 0, automatable: false }); device.bypassed = true; lane.bypassed = true; }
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
const authored = (startTick = 480, timeScale = 2, valueScale = -1, valueCenter = -18) => ({ startTick, timeScale, valueScale, valueCenter });
async function observed(s: Scene, settings = authored(), pointIds = [s.pointId, branch(s).current.automationLanes[s.laneId].pointOrder[0]]): Promise<Request> {
  const comparison = await compare(s), context = comparison.variantSamplerZoneAutomationPointEditContext!;
  return { action: 'scale-automation-points', ...frame(s), expectedComparison: comparison.comparisonCapture, expectedAutomationPointGroupScale: context, expectedLane: context.lanes.find(row => row.id === s.laneId)!, pointIds, settings };
}
async function packet(s: Scene, settings = authored(), pointIds = [s.pointId, branch(s).current.automationLanes[s.laneId].pointOrder[0]]): Promise<Request> {
  const comparison = await compare(s), project = main(s), variant = project.variants[s.variantId], review: model.VariantReview = { observedProject: project, ...frame(s), comparison };
  const captured = model.captureVariantAutomationPointGroupScaleDraft(review, project, variant, s.laneId, pointIds, true), request = model.variantAutomationPointGroupScaleRequest(captured, project, variant, settings);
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

check('native inversion and stretched timing preserve identities musical fields complete originals and exact snapshot history', async () => {
  const s = await open('inversion', true, 'peers'), before = structuredClone(branch(s).current), beforeMain = structuredClone(main(s)), old = before.automationLanes[s.laneId], ids = [...old.pointOrder].reverse(), request = await packet(s, authored(), ids), applied = watchEdits(s), response = await s.projects.manageHumanVariants(request);
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!, lane = after.automationLanes[s.laneId];
  expect(Object.keys(lane.points).sort()).toEqual(Object.keys(old.points).sort()); expect(lane.pointOrder).toEqual(old.pointOrder);
  for (const id of old.pointOrder) { expect(lane.points[id]).toMatchObject({ id, tick: 480 + old.points[id].tick * 2, curve: old.points[id].curve, revision: old.points[id].revision + 1, createdAt: old.points[id].createdAt, createdBy: old.points[id].createdBy, updatedBy: HUMAN_ACTOR.id }); expect(lane.points[id].tension).toBe(old.points[id].tension); expect(Object.hasOwn(lane.points[id], 'tension')).toBe(Object.hasOwn(old.points[id], 'tension')); }
  expect(lane.points[old.pointOrder[0]].value).toBeCloseTo(0.8, 14); expect(lane.points[s.pointId].value).toBeCloseTo(0.3, 14); expect(lane.points[old.pointOrder[2]].value).toBeCloseTo(0.1, 14);
  expect(lane.revision).toBe(old.revision + 3); expect(lane.target).toEqual(old.target); expect(lane.armed).toBe(old.armed); expect(lane.visible).toBe(old.visible);
  expect(applied.mock.calls[0][1].operations.map(operation => ({ kind: operation.kind, ...('point' in operation ? { pointId: operation.point.id } : {}), ...('expectedRevision' in operation ? { expectedRevision: operation.expectedRevision } : {}), ...('expectedDeviceRevision' in operation ? { expectedDeviceRevision: operation.expectedDeviceRevision } : {}) }))).toEqual([...old.pointOrder].reverse().map((pointId, index) => ({ kind: 'automation.point.upsert', pointId, expectedRevision: old.revision + index, expectedDeviceRevision: before.devices[s.deviceId].revision })));
  expect(after.tracks).toEqual(before.tracks); expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets); expect(after.automationLanes[s.globalLaneId]).toEqual(before.automationLanes[s.globalLaneId]); expect(main(s).automationLanes).toEqual(beforeMain.automationLanes);
  expect(await s.projects.undo(s.projectId)).toMatchObject({ status: 'committed' }); expect((await s.projects.getBranch(s.variantId))!.automationLanes).toEqual(before.automationLanes);
  expect(await s.projects.redo(s.projectId)).toMatchObject({ status: 'committed' }); expect((await s.projects.getBranch(s.variantId))!.automationLanes).toEqual(after.automationLanes); expect(await readFile(s.input)).toEqual(s.inputBytes);
  s.observations.push({ before, request, response, after, operations: applied.mock.calls[0][1].operations });
});
check('zero multiplication flattens around native center and preserves an unchanged selected maximum revision', async () => {
  const s = await open('flatten', true, 'selected-max'), before = structuredClone(branch(s).current), old = before.automationLanes[s.laneId], request = await packet(s, authored(0, 1, 0, -6)), applied = watchEdits(s), response = await s.projects.manageHumanVariants(request);
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!, lane = after.automationLanes[s.laneId];
  expect(lane.points[s.pointId]).toEqual(old.points[s.pointId]); expect(lane.points[old.pointOrder[2]]).toEqual(old.points[old.pointOrder[2]]); expect(lane.points[old.pointOrder[0]]).toMatchObject({ id: old.pointOrder[0], tick: 0, value: 0.7, curve: 'hold', revision: 1 }); expect(lane.revision).toBe(old.revision + 1);
  expect(applied.mock.calls[0][1].operations).toHaveLength(1); expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets);
  expect(await s.projects.undo(s.projectId)).toMatchObject({ status: 'committed' }); expect((await s.projects.getBranch(s.variantId))!.automationLanes).toEqual(before.automationLanes);
  expect(await s.projects.redo(s.projectId)).toMatchObject({ status: 'committed' }); expect((await s.projects.getBranch(s.variantId))!.automationLanes).toEqual(after.automationLanes); s.observations.push({ before, request, response, after });
});
check('time-only scaling reaches the exact safe endpoint independently from bypassed fixed nonautomatable shared gain', async () => {
  const s = await open('endpoint', false, 'fixed'), before = structuredClone(branch(s).current), old = before.automationLanes[s.laneId], request = await packet(s, authored(Number.MAX_SAFE_INTEGER - 120, 0.5, 1, 12), [...old.pointOrder]), response = await s.projects.manageHumanVariants(request);
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!, lane = after.automationLanes[s.laneId];
  for (const id of old.pointOrder) { expect(lane.points[id].tick).toBe(Number.MAX_SAFE_INTEGER - 120 + old.points[id].tick / 2); expect(lane.points[id].value).toBe(old.points[id].value); expect(lane.points[id].curve).toBe(old.points[id].curve); expect(lane.points[id].tension).toBe(old.points[id].tension); }
  expect(lane.points[old.pointOrder[2]].tick).toBe(Number.MAX_SAFE_INTEGER); expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets); expect(after.devices[s.deviceId].parameters.gain).toMatchObject({ min: 0, max: 0, automatable: false }); s.observations.push({ before, request, response, after });
});
check('missing forged selection caller authority invalid settings no-op collapse collisions and full budgets refuse without effects', async () => {
  const s = await open('strict', true, 'peers'), request = await packet(s), c = await compare(s), original = structuredClone(branch(s).current);
  await refuse(s, { ...request, expectedAutomationPointGroupScale: c.variantAutomationPointGroupScaleContext }); const forged = structuredClone(request); forged.expectedAutomationPointGroupScale.samplerZoneDevices![0].sampler!.keyZones![0].gainDb = -9; await refuse(s, forged);
  for (const pointIds of [[], [s.pointId, s.pointId], ['absent'], Array.from({ length: 513 }, (_, i) => 'point_' + i)]) await refuse(s, { ...request, pointIds });
  for (const settings of [authored(0, 1, 1, -6), authored(120, 1, 1, -6), authored(0, 0.001, 1, -6), authored(0, 1, 10, -18), authored(0, 1, 0, 13), authored(Number.MAX_SAFE_INTEGER, 2, 1, -6), authored(0.5, 1, 1, -6), authored(0, 0, 1, -6), authored(0, Infinity, 1, -6), authored(0, 1, NaN, -6)]) await refuse(s, { ...request, settings });
  for (const key of ['actor', 'operations', 'label', 'points', 'idMap', 'levelCenterDb']) await refuse(s, { ...request, [key]: 'caller authority' });
  const pointBudget = structuredClone(original); pointBudget.automationLanes[s.laneId].points[s.pointId].revision = Number.MAX_SAFE_INTEGER; branch(s).current = pointBudget; await refuse(s, await observed(s)); branch(s).current = structuredClone(original);
  const laneBudget = structuredClone(original); laneBudget.automationLanes[s.laneId].revision = Number.MAX_SAFE_INTEGER; branch(s).current = laneBudget; await refuse(s, await observed(s));
});
check('selected peer full Sampler birth owner order and opaque drift refuse captured native scaling', async () => {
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
check('late full Sampler drift aborts prepared scaling without point publication or journal', async () => {
  const s = await open('late', true, 'peers'), request = await packet(s), before = structuredClone(branch(s).current), journal = s.journal.appendTransaction.mock.calls.length;
  s.audio.prepareProject.mockImplementationOnce(async () => { const next = structuredClone(branch(s).current); next.devices[s.deviceId].sampler!.keyZones![0].name = 'Late change'; branch(s).current = next; });
  const response = await s.projects.manageHumanVariants(request); expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(s.audio.abortPreparedProject).toHaveBeenCalledTimes(1); expect(s.journal.appendTransaction.mock.calls).toHaveLength(journal);
  expect(branch(s).current.automationLanes).toEqual(before.automationLanes); expect(branch(s).current.tracks).toEqual(before.tracks); expect(branch(s).current.devices[s.deviceId].sampler!.keyZones![0].name).toBe('Late change'); s.observations.push({ before, request, response, retained: branch(s).current });
});
check('legacy native global scaling fixed-range exact values and bounded imported-name label remain available', async () => {
  const s = await open('legacy', true, 'peers'), before = structuredClone(branch(s).current), imported = structuredClone(main(s)); imported.variants[s.variantId].name = 'V'.repeat(480); s.state.projects.set(s.projectId, imported);
  const c = await compare(s), context = c.variantAutomationPointGroupScaleContext!, lane = context.lanes.find(row => row.id === s.globalLaneId)!;
  const request: Request = { action: 'scale-automation-points', ...frame(s), expectedComparison: c.comparisonCapture, expectedAutomationPointGroupScale: context, expectedLane: lane, pointIds: [s.globalPointId], settings: authored(60, 1, 0, -1.5) }, applied = watchEdits(s), response = await s.projects.manageHumanVariants(request);
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!;
  expect(after.automationLanes[s.globalLaneId].points[s.globalPointId]).toMatchObject({ id: s.globalPointId, tick: 60, value: 0.25, curve: before.automationLanes[s.globalLaneId].points[s.globalPointId].curve });
  expect(applied.mock.calls[0][1].label).toBe('Scale variant automation points'); expect(main(s).variants[s.variantId].name).toHaveLength(480); expect(after.automationLanes[s.laneId]).toEqual(before.automationLanes[s.laneId]);
  const fixed = structuredClone(branch(s).current); Object.assign(fixed.devices[s.deviceId].parameters.gain, { min: 0, max: 0, value: 0, defaultValue: 0 }); branch(s).current = fixed;
  const currentComparison = await compare(s), currentContext = currentComparison.variantAutomationPointGroupScaleContext!, currentLane = currentContext.lanes.find(row => row.id === s.globalLaneId)!;
  const fixedRequest: Request = { action: 'scale-automation-points', ...frame(s), expectedComparison: currentComparison.comparisonCapture, expectedAutomationPointGroupScale: currentContext, expectedLane: currentLane, pointIds: [s.globalPointId], settings: authored(120, 1, -1000, 0) };
  expect(await s.projects.manageHumanVariants(fixedRequest)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const timeOnly = (await s.projects.getBranch(s.variantId))!;
  expect(timeOnly.automationLanes[s.globalLaneId].points[s.globalPointId]).toMatchObject({ tick: 120, value: 0.25 }); s.observations.push({ before, request, response, after, fixedRequest, timeOnly });
});
check('fractional timing uses existing half-up rounding and preserves unchanged selected source metadata', async () => {
  const s = await open('rounded', true, 'rounded'), before = structuredClone(branch(s).current), old = before.automationLanes[s.laneId], request = await packet(s, authored(0, 0.5, 1, -48), [...old.pointOrder]), applied = watchEdits(s), response = await s.projects.manageHumanVariants(request);
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!, lane = after.automationLanes[s.laneId];
  expect(old.pointOrder.map(id => lane.points[id].tick)).toEqual([0, 2, 3]); expect(lane.points[old.pointOrder[0]]).toEqual(old.points[old.pointOrder[0]]);
  for (const id of old.pointOrder) { expect(lane.points[id].value).toBe(old.points[id].value); expect(lane.points[id].curve).toBe(old.points[id].curve); expect(lane.points[id].tension).toBe(old.points[id].tension); }
  expect(applied.mock.calls[0][1].operations.map(operation => 'point' in operation ? operation.point.id : '')).toEqual(old.pointOrder.slice(1)); expect(lane.revision).toBe(old.revision + 2); expect(after.devices).toEqual(before.devices); s.observations.push({ before, request, response, after });
});
