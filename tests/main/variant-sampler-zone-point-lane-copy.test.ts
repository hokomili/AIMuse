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
import { automationClipboardTarget } from '../../src/renderer/automation-duplication';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';

const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_POINT_LANE_COPY_ROOT;
if (!output) throw new Error('Explicit owned Variant zone Main root required.');
const root: string = output;
type Request = Extract<common.HumanVariantRequest, { action: 'copy-automation-points-to-lane' }>;
type State = { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
type Scene = { path: string; projects: ProjectService; state: State; projectId: string; variantId: string; deviceId: string; laneId: string; pointId: string; globalLaneId: string; globalPointId: string; destinationLaneId: string; destinationDeviceId: string; input: string; inputBytes: Buffer; audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> }; journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> }; writes: MockInstance<typeof persistence.atomicWriteFile>; observations: unknown[] };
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
        qualification: 'Actual ProjectService/Core/comparison/producer/owned snapshot/history with fake audio/journal/trace. Input is a metadata-only non-WAV sentinel, never decoded or represented as PCM. Paired full scoped/native-converting lane copy and exact original/history subjects only. No actual native/IPC/MCP/playback/CU/AT/formal.' }, (_key, value) => value === undefined ? { unset: true } : typeof value === 'number' && !Number.isFinite(value) ? { nonFinite: String(value) } : value, 2) + '\n', { flag: 'wx' });
      files.push(await meta(profile)); vi.restoreAllMocks(); expect(readErrors).toEqual([]); if (s) expect(s.audio.start).not.toHaveBeenCalled();
    }
  });
}
afterAll(async () => { await writeFile(join(root, 'main-case-subjects.json'), JSON.stringify({ declared, files }, null, 2) + '\n', { flag: 'wx' }); });

type Setup = 'scoped' | 'cross' | 'source-global' | 'destination-global' | 'generic';
async function open(title: string, setup: Setup = 'scoped'): Promise<Scene> {
  const path = join(root, 'case-' + hash(runningTitle).slice(0, 24)); await mkdir(path, { recursive: true });
  const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start outside fixture.'); }),
    prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) });
  const journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
  const projects = new ProjectService({ appVersion: 'scope-fixture', checkpointRoot: join(path, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]);
  const state = projects as unknown as State, input = join(path, 'metadata-only-input.bin'), inputBytes = Buffer.from('Owned metadata-only sentinel, no WAV decoding.'); preparationPaths.push(input); await writeFile(input, inputBytes, { flag: 'wx' });
  const project = createProject('song', 'Captured lane transfer'), owner = project.tracks[project.trackOrder[0]], device = makeBuiltinDevice(owner.id, 'sampler'), utility = makeBuiltinDevice(owner.id, 'utility');
  const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Metadata only', mimeType: 'audio/wav', sha256: hash(inputBytes), byteLength: inputBytes.length, storage: 'linked', externalPath: input };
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

  let source = lane, target = destination, primary = point;
  if (setup === 'cross') {
    const destinationOwner = { ...structuredClone(owner), ...entityBase('track'), name: 'Destination instrument', deviceIds: [] as string[], automationLaneIds: [] as string[], clipIds: [] as string[], childTrackIds: [] as string[] };
    project.tracks[destinationOwner.id] = destinationOwner; project.trackOrder.push(destinationOwner.id);
    const second = makeBuiltinDevice(destinationOwner.id, 'sampler'); second.name = 'Destination Sampler'; second.sampler = structuredClone(device.sampler); second.sampler!.keyZones![0].automation!.id = 'zone_destination';
    project.devices[second.id] = second; destinationOwner.deviceIds.push(second.id); destinationOwner.automationLaneIds.push(destination.id); owner.automationLaneIds = owner.automationLaneIds.filter(id => id !== destination.id);
    destination.trackId = destinationOwner.id; destination.target = { kind: 'device', deviceId: second.id, parameterId: 'gain', samplerZoneId: 'zone_destination' };
    for (const sampler of [device, second]) { Object.assign(sampler.parameters.gain, { min: 0, max: 0, value: 0, defaultValue: 0, automatable: false }); sampler.bypassed = true; } lane.bypassed = true; destination.bypassed = true;
  }
  if (setup === 'source-global') { source = globalLane; primary = globalPoint; }
  if (setup === 'destination-global') target = globalLane;
  if (setup === 'generic') {
    delete project.devices[device.id]; owner.deviceIds = owner.deviceIds.filter(id => id !== device.id);
    for (const row of [lane, destination]) { delete project.automationLanes[row.id]; owner.automationLaneIds = owner.automationLaneIds.filter(id => id !== row.id); }
    const other = makeBuiltinDevice(owner.id, 'utility'); project.devices[other.id] = other; owner.deviceIds.push(other.id); destination.target = { kind: 'device', deviceId: other.id, parameterId: 'gain' }; project.automationLanes[destination.id] = destination; owner.automationLaneIds.push(destination.id); source = globalLane; primary = globalPoint;
  }
  validateProjectIntegrity(project); state.projects.set(project.id, project); state.operationIds.set(project.id, new Map()); state.changes.set(project.id, []); state.activeProjectId = project.id;
  const atomic = persistence.atomicWriteFile, writes = vi.spyOn(persistence, 'atomicWriteFile').mockImplementation(async (...args) => { if (!isFixtureChild(path, args[0])) throw new Error('Write outside owned case.'); return atomic(...args); });
  const s: Scene = { path, projects, state, projectId: project.id, variantId: '', deviceId: setup === 'generic' ? utility.id : device.id, laneId: source.id, pointId: primary.id, destinationLaneId: target.id, destinationDeviceId: target.target.kind === 'device' ? target.target.deviceId : '', globalLaneId: globalLane.id, globalPointId: globalPoint.id, input, inputBytes, audio: engine, journal, writes, observations: [{ sceneTag: title, setup, initial: structuredClone(project) }] }; active = s;
  s.variantId = (await projects.createBranch(project.id, 'Lane transfer proposal', HUMAN_ACTOR)).variantId; return s;
}
const main = (s: Scene) => s.projects.getProject(s.projectId)!;
function frame(s: Scene) { return { expectedProject: model.variantProjectFrame(main(s)), expectedVariant: model.activeVariantFrame(main(s).variants[s.variantId])! }; }
const branch = (s: Scene) => (s.projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(s.variantId)!;
async function compare(s: Scene) { const response = await s.projects.manageHumanVariants({ action: 'compare', ...frame(s) }); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
async function observed(s: Scene, destinationTick = 480, pointIds = [s.pointId, branch(s).current.automationLanes[s.laneId].pointOrder[0]]): Promise<Request> {
  const comparison = await compare(s), context = common.buildHumanVariantAutomationPointLaneCopyContext(branch(s).current, lane => automationClipboardTarget(branch(s).current, lane), true)!;
  return { action: 'copy-automation-points-to-lane', ...frame(s), expectedComparison: comparison.comparisonCapture, expectedAutomationPointLaneCopy: context, expectedSourceLane: context.automation.lanes.find(row => row.id === s.laneId)!, expectedDestinationLane: context.automation.lanes.find(row => row.id === s.destinationLaneId)!, pointIds, destinationTick };
}
async function packet(s: Scene, destinationTick = 480, pointIds = [s.pointId, branch(s).current.automationLanes[s.laneId].pointOrder[0]]): Promise<Request> {
  const comparison = await compare(s), project = main(s), variant = project.variants[s.variantId], review: model.VariantReview = { observedProject: project, ...frame(s), comparison };
  const captured = model.captureVariantAutomationPointLaneCopyDraft(review, project, variant, s.laneId, s.destinationLaneId, pointIds, true), request = model.variantAutomationPointLaneCopyRequest(captured, project, variant, destinationTick);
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
function added(before: AutomationLane, after: AutomationLane) { return after.pointOrder.filter(id => !before.points[id]).map(id => after.points[id]); }

check('scoped pairs allocate new HUMAN points in canonical source order while original maximum revisions and history stay exact', async () => {
  const s = await open('pair'), before = structuredClone(branch(s).current), beforeMain = structuredClone(main(s)), source = before.automationLanes[s.laneId], target = before.automationLanes[s.destinationLaneId], request = await packet(s), applied = watchEdits(s), response = await s.projects.manageHumanVariants(request);
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!, copies = added(target, after.automationLanes[target.id]);
  expect(copies).toHaveLength(2); expect(copies.map(point => point.tick)).toEqual([480, 600]);
  for (const [index, copy] of copies.entries()) { const old = source.points[source.pointOrder[index]]; expect(source.points[copy.id]).toBeUndefined(); expect(copy).toMatchObject({ revision: 0, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id, value: old.value, curve: old.curve }); expect(copy.tension).toBe(old.tension); expect(typeof copy.createdAt).toBe('string'); expect(typeof copy.updatedAt).toBe('string'); }
  expect(after.automationLanes[source.id]).toEqual(source); for (const id of target.pointOrder) expect(after.automationLanes[target.id].points[id]).toEqual(target.points[id]);
  expect(after.automationLanes[target.id]).toMatchObject({ target: target.target, armed: target.armed, visible: target.visible, bypassed: target.bypassed, revision: target.revision + 2 });
  expect(applied.mock.calls[0][1].operations.map(operation => ({ kind: operation.kind, ...('point' in operation ? { id: operation.point.id } : {}), ...('expectedRevision' in operation ? { expectedRevision: operation.expectedRevision } : {}), ...('expectedDeviceRevision' in operation ? { expectedDeviceRevision: operation.expectedDeviceRevision } : {}) }))).toEqual(copies.map((copy, index) => ({ kind: 'automation.point.upsert', id: copy.id, expectedRevision: target.revision + index, expectedDeviceRevision: before.devices[s.destinationDeviceId].revision })));
  expect(after.devices).toEqual(before.devices); expect(after.tracks).toEqual(before.tracks); expect(after.assets).toEqual(before.assets); expect(main(s).automationLanes).toEqual(beforeMain.automationLanes);
  expect(await s.projects.undo(s.projectId)).toMatchObject({ status: 'committed' }); expect((await s.projects.getBranch(s.variantId))!.automationLanes).toEqual(before.automationLanes);
  expect(await s.projects.redo(s.projectId)).toMatchObject({ status: 'committed' }); expect((await s.projects.getBranch(s.variantId))!.automationLanes).toEqual(after.automationLanes); expect(await readFile(s.input)).toEqual(s.inputBytes); s.observations.push({ before, request, response, after, operations: applied.mock.calls[0][1].operations });
});
check('different scoped owners reach the exact safe span with independent fixed bypassed nonautomatable shared descriptors', async () => {
  const s = await open('cross', 'cross'), before = structuredClone(branch(s).current), source = before.automationLanes[s.laneId], target = before.automationLanes[s.destinationLaneId], request = await packet(s, Number.MAX_SAFE_INTEGER - 120), applied = watchEdits(s), response = await s.projects.manageHumanVariants(request);
  expect(source.trackId).not.toBe(target.trackId); expect(s.deviceId).not.toBe(s.destinationDeviceId); expect(request.expectedAutomationPointLaneCopy.automation.samplerZoneDevices).toHaveLength(2); expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
  const after = (await s.projects.getBranch(s.variantId))!, copies = added(target, after.automationLanes[target.id]); expect(copies.map(point => point.tick)).toEqual([Number.MAX_SAFE_INTEGER - 120, Number.MAX_SAFE_INTEGER]);
  for (const [index, copy] of copies.entries()) expect(copy.value).toBe(source.points[source.pointOrder[index]].value);
  expect(applied.mock.calls[0][1].operations.every(operation => 'expectedDeviceRevision' in operation && operation.expectedDeviceRevision === before.devices[s.destinationDeviceId].revision)).toBe(true); expect(after.automationLanes[source.id]).toEqual(source); expect(after.devices).toEqual(before.devices); expect(after.tracks).toEqual(before.tracks); expect(after.assets).toEqual(before.assets); s.observations.push({ before, request, response, after });
});
check('scoped to ordinary compatible device copy preserves native values through existing wider-range conversion', async () => {
  const s = await open('scope-global', 'destination-global'), before = structuredClone(branch(s).current), source = before.automationLanes[s.laneId], target = before.automationLanes[s.destinationLaneId], request = await packet(s), response = await s.projects.manageHumanVariants(request);
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!, copies = added(target, after.automationLanes[target.id]);
  expect(copies).toHaveLength(2); expect(copies[0].value).toBe(1 / 6); expect(-48 + copies[0].value * 72).toBeCloseTo(-36, 12); expect(-48 + copies[1].value * 72).toBeCloseTo(-6, 12); expect(copies[1]).toMatchObject({ curve: 'bezier', tension: 0.25 });
  expect(after.automationLanes[source.id]).toEqual(source); for (const id of target.pointOrder) expect(after.automationLanes[target.id].points[id]).toEqual(target.points[id]); expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets); s.observations.push({ before, request, response, after });
});
check('ordinary compatible device to scoped copy refuses out-of-range selection atomically then converts a fitting explicit subset', async () => {
  const s = await open('global-scope', 'source-global'), before = structuredClone(branch(s).current), source = before.automationLanes[s.laneId], target = before.automationLanes[s.destinationLaneId], invalid = await observed(s, 480, [...source.pointOrder]); await refuse(s, invalid);
  const request = await packet(s), response = await s.projects.manageHumanVariants(request); expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!, copies = added(target, after.automationLanes[target.id]);
  expect(copies).toHaveLength(2); for (const [index, copy] of copies.entries()) expect(-48 + copy.value * 60).toBeCloseTo(-48 + source.points[source.pointOrder[index]].value * 72, 12);
  expect(after.automationLanes[source.id]).toEqual(source); for (const id of target.pointOrder) expect(after.automationLanes[target.id].points[id]).toEqual(target.points[id]); expect(after.devices).toEqual(before.devices); s.observations.push({ before, invalid, request, response, after });
});
check('missing forged pair capability caller selection occupied unsafe and full target budget requests refuse before effects', async () => {
  const s = await open('strict'), request = await packet(s), comparison = await compare(s), original = structuredClone(branch(s).current);
  await refuse(s, { ...request, expectedAutomationPointLaneCopy: comparison.variantAutomationPointLaneCopyContext });
  const forged = structuredClone(request), parameter = forged.expectedAutomationPointLaneCopy.transferTargets.find(row => row.laneId === s.destinationLaneId)!.parameter; if (!parameter || typeof parameter === 'string') throw new Error('Expected device capability.'); parameter.min = -24; await refuse(s, forged);
  const full = structuredClone(request); full.expectedAutomationPointLaneCopy.automation.samplerZoneDevices![0].sampler!.keyZones![1].gainDb = -9; await refuse(s, full);
  for (const pointIds of [[], [s.pointId, s.pointId], ['absent'], Array.from({ length: 513 }, (_, i) => 'point_' + i)]) await refuse(s, { ...request, pointIds });
  await refuse(s, { ...request, expectedDestinationLane: request.expectedSourceLane }); for (const destinationTick of [300, -1, 0.5, Infinity, Number.MAX_SAFE_INTEGER]) await refuse(s, { ...request, destinationTick });
  for (const key of ['actor', 'operations', 'label', 'points', 'idMap']) await refuse(s, { ...request, [key]: 'caller authority' });
  const exhausted = structuredClone(original); exhausted.automationLanes[s.destinationLaneId].revision = Number.MAX_SAFE_INTEGER - 1; branch(s).current = exhausted; await refuse(s, await observed(s));
});
check('paired selected peers full zone birth owner order capability and opaque changes refuse captured transfer', async () => {
  const s = await open('drift', 'cross'), request = await packet(s), original = structuredClone(branch(s).current);
  for (const fault of ['selected', 'sourcePeer', 'destinationPeer', 'sourceZone', 'destinationZone', 'sourceBirth', 'destinationBirth', 'owner', 'sourceOrder', 'destinationOrder'] as const) {
    const changed = structuredClone(original), source = changed.automationLanes[s.laneId], destination = changed.automationLanes[s.destinationLaneId];
    if (fault === 'selected') source.points[s.pointId].tension = -0.5;
    if (fault === 'sourcePeer') source.points[source.pointOrder[2]].createdBy = 'Other source';
    if (fault === 'destinationPeer') destination.points[destination.pointOrder[0]].createdBy = 'Other destination';
    if (fault === 'sourceZone') changed.devices[s.deviceId].sampler!.keyZones![0].name = 'Other source zone';
    if (fault === 'destinationZone') changed.devices[s.destinationDeviceId].sampler!.keyZones![0].name = 'Other destination zone';
    if (fault === 'sourceBirth') changed.devices[s.deviceId].createdAt = '2000-01-01T00:00:00.000Z';
    if (fault === 'destinationBirth') changed.devices[s.destinationDeviceId].createdAt = '2000-01-01T00:00:00.000Z';
    if (fault === 'owner') changed.devices[s.destinationDeviceId].trackId = source.trackId;
    if (fault === 'sourceOrder') source.pointOrder.reverse();
    if (fault === 'destinationOrder') destination.pointOrder = [];
    branch(s).current = changed; await refuse(s, request); branch(s).current = structuredClone(original);
  }
  await refuse(s, { ...request, expectedComparison: { ...request.expectedComparison, stateSha256: 'a'.repeat(64) } });
});
check('late full destination Sampler drift aborts allocated copy identities without journal or publication', async () => {
  const s = await open('late-sampler', 'cross'), request = await packet(s), before = structuredClone(branch(s).current), journal = s.journal.appendTransaction.mock.calls.length, applied = watchEdits(s);
  s.audio.prepareProject.mockImplementationOnce(async () => { const next = structuredClone(branch(s).current); next.devices[s.destinationDeviceId].sampler!.keyZones![0].name = 'Late destination'; branch(s).current = next; });
  const response = await s.projects.manageHumanVariants(request); expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(s.audio.abortPreparedProject).toHaveBeenCalledTimes(1); expect(s.journal.appendTransaction.mock.calls).toHaveLength(journal); expect(branch(s).current.automationLanes).toEqual(before.automationLanes); expect(branch(s).current.devices[s.destinationDeviceId].sampler!.keyZones![0].name).toBe('Late destination');
  s.observations.push({ before, request, response, candidate: applied.mock.calls[0][1], retained: branch(s).current });
});
check('late occupied destination retains the controlled competing point and aborts prepared copied identities', async () => {
  const s = await open('late-collision'), request = await packet(s), before = structuredClone(branch(s).current), journal = s.journal.appendTransaction.mock.calls.length, applied = watchEdits(s), competing = { ...entityBase('point'), tick: 480, value: 0.4, curve: 'linear' as const };
  s.audio.prepareProject.mockImplementationOnce(async () => { const next = structuredClone(branch(s).current), lane = next.automationLanes[s.destinationLaneId]; lane.points[competing.id] = competing; lane.pointOrder.push(competing.id); validateProjectIntegrity(next); branch(s).current = next; });
  const response = await s.projects.manageHumanVariants(request); expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(s.audio.abortPreparedProject).toHaveBeenCalledTimes(1); expect(s.journal.appendTransaction.mock.calls).toHaveLength(journal); expect(branch(s).current.automationLanes[s.laneId]).toEqual(before.automationLanes[s.laneId]); expect(branch(s).current.automationLanes[s.destinationLaneId].points[competing.id]).toEqual(competing);
  const candidates = applied.mock.calls[0][1].operations.flatMap(operation => 'point' in operation ? [operation.point.id] : []); for (const id of candidates) expect(branch(s).current.automationLanes[s.destinationLaneId].points[id]).toBeUndefined(); s.observations.push({ before, request, response, competing, candidates, retained: branch(s).current });
});
check('ordinary no-Sampler form fallback and imported-name label preserve existing normalized lane transfer', async () => {
  const s = await open('generic', 'generic'), before = structuredClone(branch(s).current), ordinary = await packet(s), imported = structuredClone(main(s)); imported.variants[s.variantId].name = 'V'.repeat(480); s.state.projects.set(s.projectId, imported);
  expect(Object.hasOwn(ordinary.expectedAutomationPointLaneCopy.automation, 'samplerZoneDevices')).toBe(false); expect(model.validVariantName(imported.variants[s.variantId].name)).toBe(false);
  const comparison = await compare(s), context = comparison.variantAutomationPointLaneCopyContext!;
  const request: Request = { action: 'copy-automation-points-to-lane', ...frame(s), expectedComparison: comparison.comparisonCapture, expectedAutomationPointLaneCopy: context, expectedSourceLane: context.automation.lanes.find(row => row.id === s.laneId)!, expectedDestinationLane: context.automation.lanes.find(row => row.id === s.destinationLaneId)!, pointIds: ordinary.pointIds, destinationTick: ordinary.destinationTick }, applied = watchEdits(s);
  const response = await s.projects.manageHumanVariants(request); expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!, source = before.automationLanes[s.laneId], destination = before.automationLanes[s.destinationLaneId], copies = added(destination, after.automationLanes[destination.id]);
  expect(copies.map(point => point.value)).toEqual(source.pointOrder.slice(0, 2).map(id => source.points[id].value)); expect(applied.mock.calls[0][1].label).toBe('Copy variant automation points to lane'); expect(after.automationLanes[source.id]).toEqual(source); expect(after.devices).toEqual(before.devices); expect(main(s).variants[s.variantId].name).toHaveLength(480); s.observations.push({ before, ordinary, request, response, after, qualification: 'Ordinary true-mode form fallback captured under valid UI name; imported480 label uses direct trusted Main request because existing form name limit200 remains.' });
});
