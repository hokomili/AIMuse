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

const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_POINT_GROUP_REMOVAL_ROOT;
if (!output) throw new Error('Explicit owned Variant zone Main root required.');
const root: string = output;
type Request = Extract<common.HumanVariantRequest, { action: 'delete-automation-points' }>;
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
        qualification: 'Actual ProjectService/Core/comparison/producer/owned snapshot/history with fake audio/journal/trace. Input is a metadata-only non-WAV sentinel, never decoded or represented as PCM. Selected point-group removal and exact lane/peer/history subjects only. No actual native/IPC/MCP/playback/CU/AT/formal.' }, (_key, value) => value === undefined ? { unset: true } : typeof value === 'number' && !Number.isFinite(value) ? { nonFinite: String(value) } : value, 2) + '\n', { flag: 'wx' });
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
    const first = { ...entityBase('point'), revision: Number.MAX_SAFE_INTEGER, tick: 0, value: 0.2, curve: 'hold' as const }, last = { ...entityBase('point'), tick: 240, value: 0.9, curve: 'linear' as const };
    lane.points[first.id] = first; lane.points[last.id] = last; lane.pointOrder = [first.id, point.id, last.id];
  }
  if (setup === 'bypassed') { device.bypassed = true; lane.bypassed = true; }
  if (setup === 'empty') { device.bypassed = true; lane.bypassed = true; lane.points = {}; lane.pointOrder = []; }
  if (setup === 'raw-global') globalPoint.value = -123.456789012345;
  project.automationLanes[lane.id] = lane; owner.automationLaneIds.push(lane.id);
  if (sharedAutomatable) { project.automationLanes[globalLane.id] = globalLane; owner.automationLaneIds.push(globalLane.id); } if (setup === 'peers') {
    const peerPoint = { ...entityBase('point'), tick: 30, value: -2.5, curve: 'hold' as const }, peer: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'track', parameter: 'gainDb' }, points: { [peerPoint.id]: peerPoint }, pointOrder: [peerPoint.id], armed: true, visible: false };
    project.automationLanes[peer.id] = peer; owner.automationLaneIds = [peer.id, lane.id, ...owner.automationLaneIds.filter(id => id !== lane.id)];
  }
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
async function packet(s: Scene, pointIds = [branch(s).current.automationLanes[s.laneId].pointOrder.at(-1)!, branch(s).current.automationLanes[s.laneId].pointOrder[0]]): Promise<Request> {
  const comparison = await compare(s), project = main(s), variant = project.variants[s.variantId], review: model.VariantReview = { observedProject: project, ...frame(s), comparison };
  const captured = model.captureVariantAutomationPointGroupRemovalDraft(review, project, variant, s.laneId, pointIds, true), request = model.variantAutomationPointGroupRemovalRequest(captured, project, variant);
  s.observations.push({ comparison, captured, request }); return request;
}
async function bytes(s: Scene) { const paths = [...new Set([s.input, ...s.writes.mock.calls.map(call => call[0])])]; return Promise.all(paths.map(meta)); }
async function refuse(s: Scene, request: unknown) {
  const before = structuredClone(main(s)), beforeBranch = structuredClone(branch(s).current), outputs = await bytes(s), writes = s.writes.mock.calls.length, journal = s.journal.appendTransaction.mock.calls.length, prepares = s.audio.prepareProject.mock.calls.length;
  const response = await s.projects.manageHumanVariants(request); s.observations.push({ refusal: request, response });
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main(s)).toEqual(before); expect(branch(s).current).toEqual(beforeBranch);
  expect(s.writes.mock.calls).toHaveLength(writes); expect(s.journal.appendTransaction.mock.calls).toHaveLength(journal); expect(s.audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await bytes(s)).toEqual(outputs);
}

check('selected scoped points remove in recorded order with progressive guards and exact history while peers remain', async () => {
  const s = await open('subset', true, 'peers'), before = structuredClone(branch(s).current), beforeMain = structuredClone(main(s)), lane = before.automationLanes[s.laneId], ids = [lane.pointOrder[2], lane.pointOrder[0]], request = await packet(s, ids);
  const service = s.projects as unknown as { applyBranchUnlocked(id: string, edit: ProjectTransaction, actor: unknown, observation: unknown): Promise<unknown> }, applied = vi.spyOn(service, 'applyBranchUnlocked'), response = await s.projects.manageHumanVariants(request);
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!, saved = after.automationLanes[s.laneId];
  expect(saved.pointOrder).toEqual([s.pointId]); expect(saved.points).toEqual({ [s.pointId]: lane.points[s.pointId] }); expect(saved.revision).toBe(lane.revision + 2); expect(saved.target).toEqual(lane.target); expect(saved.armed).toBe(lane.armed); expect(saved.visible).toBe(lane.visible);
  expect(after.tracks).toEqual(before.tracks); expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets); expect(main(s).automationLanes).toEqual(beforeMain.automationLanes);
  for (const [id, value] of Object.entries(before.automationLanes)) if (id !== s.laneId) expect(after.automationLanes[id]).toEqual(value);
  expect(applied.mock.calls[0][1].operations).toEqual([lane.pointOrder[0], lane.pointOrder[2]].map((pointId, index) => ({ kind: 'automation.point.delete', laneId: lane.id, pointId, expectedRevision: lane.revision + index, expectedDeviceRevision: before.devices[s.deviceId].revision })));
  expect(await readFile(s.input)).toEqual(s.inputBytes); expect(await s.projects.undo(s.projectId)).toMatchObject({ status: 'committed' }); const undone = (await s.projects.getBranch(s.variantId))!; expect(undone.automationLanes).toEqual(before.automationLanes);
  expect(await s.projects.redo(s.projectId)).toMatchObject({ status: 'committed' }); const redone = (await s.projects.getBranch(s.variantId))!; expect(redone.automationLanes).toEqual(after.automationLanes);
  s.observations.push({ before, request, response, after, edit: applied.mock.calls[0][1] });
});
check('all scoped points may be removed from bypassed nonautomatable-shared Sampler while the empty lane remains', async () => {
  const s = await open('all', false, 'bypassed'), before = structuredClone(branch(s).current), lane = before.automationLanes[s.laneId], request = await packet(s, [...lane.pointOrder].reverse()), response = await s.projects.manageHumanVariants(request);
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!;
  expect(after.automationLanes[s.laneId]).toMatchObject({ points: {}, pointOrder: [], target: lane.target, armed: lane.armed, visible: lane.visible, bypassed: true });
  expect(after.tracks).toEqual(before.tracks); expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets); expect(after.devices[s.deviceId].sampler!.keyZones![0].gainDb).toBe(-6);
  expect(await s.projects.undo(s.projectId)).toMatchObject({ status: 'committed' }); const undone = (await s.projects.getBranch(s.variantId))!; expect(undone.automationLanes).toEqual(before.automationLanes); s.observations.push({ before, request, response, after });
});
check('legacy missing forged caller selections and unsafe full lane budget refuse without effects', async () => {
  const s = await open('strict', true, 'peers'), request = await packet(s), comparison = await compare(s);
  await refuse(s, { ...request, expectedAutomationPointGroupRemoval: comparison.variantAutomationPointGroupRemovalContext });
  const forged = structuredClone(request); forged.expectedAutomationPointGroupRemoval.samplerZoneDevices![0].sampler!.keyZones![0].gainDb = -9; await refuse(s, forged);
  for (const pointIds of [[], [s.pointId, s.pointId], ['absent'], Array.from({ length: 513 }, (_, i) => 'point_' + i)]) await refuse(s, { ...request, pointIds });
  for (const key of ['actor', 'operations', 'label', 'points', 'laneId']) await refuse(s, { ...request, [key]: 'caller authority' });
  const changed = structuredClone(branch(s).current); changed.automationLanes[s.laneId].revision = Number.MAX_SAFE_INTEGER - 1; branch(s).current = changed;
  const c = await compare(s), context = c.variantSamplerZoneAutomationPointEditContext!, lane = context.lanes.find(row => row.id === s.laneId)!;
  await refuse(s, { action: 'delete-automation-points', ...frame(s), expectedComparison: c.comparisonCapture, expectedAutomationPointGroupRemoval: context, expectedLane: lane, pointIds: [...lane.pointOrder] });
});
check('selected and surviving point metadata scope birth owner order and opaque drift refuse group removal', async () => {
  const s = await open('drift', true, 'peers'), request = await packet(s), original = structuredClone(branch(s).current);
  for (const fault of ['selected', 'survivor', 'zone', 'birth', 'owner', 'order'] as const) {
    const changed = structuredClone(original), lane = changed.automationLanes[s.laneId];
    if (fault === 'selected') lane.points[request.pointIds[0]].curve = 'hold';
    if (fault === 'survivor') lane.points[s.pointId].createdBy = 'Different unselected original';
    if (fault === 'zone') changed.devices[s.deviceId].sampler!.keyZones![0].name = 'Changed same ID';
    if (fault === 'birth') changed.devices[s.deviceId].createdAt = '2000-01-01T00:00:00.000Z';
    if (fault === 'owner') changed.devices[s.deviceId].trackId = changed.trackOrder.find(id => id !== lane.trackId)!;
    if (fault === 'order') lane.pointOrder.reverse();
    branch(s).current = changed; await refuse(s, request); branch(s).current = structuredClone(original);
  }
  await refuse(s, { ...request, expectedComparison: { ...request.expectedComparison, stateSha256: 'a'.repeat(64) } });
});
check('late Sampler drift aborts prepared group deletion without journal or point loss', async () => {
  const s = await open('late', true, 'peers'), request = await packet(s), before = structuredClone(branch(s).current), journal = s.journal.appendTransaction.mock.calls.length;
  s.audio.prepareProject.mockImplementationOnce(async () => { const next = structuredClone(branch(s).current); next.devices[s.deviceId].sampler!.keyZones![0].name = 'Late change'; branch(s).current = next; });
  const response = await s.projects.manageHumanVariants(request); expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(s.audio.abortPreparedProject).toHaveBeenCalledTimes(1); expect(s.journal.appendTransaction.mock.calls).toHaveLength(journal);
  expect(branch(s).current.automationLanes).toEqual(before.automationLanes); expect(branch(s).current.tracks).toEqual(before.tracks); expect(branch(s).current.devices[s.deviceId].sampler!.keyZones![0].name).toBe('Late change'); s.observations.push({ before, request, response, after: branch(s).current });
});
check('raw global group removal and bounded imported-name label preserve scoped peers and stored name', async () => {
  const s = await open('legacy', true, 'raw-global'), before = structuredClone(branch(s).current), imported = structuredClone(main(s)); imported.variants[s.variantId].name = 'V'.repeat(480); s.state.projects.set(s.projectId, imported);
  const c = await compare(s), context = c.variantAutomationPointGroupRemovalContext!, lane = context.lanes.find(row => row.id === s.globalLaneId)!;
  const request: Request = { action: 'delete-automation-points', ...frame(s), expectedComparison: c.comparisonCapture, expectedAutomationPointGroupRemoval: context, expectedLane: lane, pointIds: [s.globalPointId] };
  expect(lane.points[0].value).toBe(-123.456789012345);
  const service = s.projects as unknown as { applyBranchUnlocked(id: string, edit: ProjectTransaction, actor: unknown, observation: unknown): Promise<unknown> }, applied = vi.spyOn(service, 'applyBranchUnlocked'), response = await s.projects.manageHumanVariants(request);
  expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!;
  expect(after.automationLanes[s.globalLaneId].pointOrder).toEqual([]); expect(after.automationLanes[s.laneId]).toEqual(before.automationLanes[s.laneId]); expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets);
  expect(applied.mock.calls[0][1].label).toBe('Remove variant automation points'); expect(main(s).variants[s.variantId].name).toHaveLength(480); s.observations.push({ before, request, response, after, edit: applied.mock.calls[0][1] });
});
