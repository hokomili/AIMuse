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

const output = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_CREATION_ROOT;
if (!output) throw new Error('Explicit owned Variant zone Main root required.');
const root: string = output;
type LaneRequest = Extract<common.HumanVariantRequest, { action: 'add-automation-lane' }>;
type PointRequest = Extract<common.HumanVariantRequest, { action: 'add-automation-point' }>;
type Request = LaneRequest | PointRequest;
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
        qualification: 'Actual ProjectService/Core/comparison/producer/owned snapshot/history with fake audio/journal/trace. Input is a metadata-only non-WAV sentinel, never decoded or represented as PCM. Lane and point creation with server IDs and exact ordinary history subjects only. No actual native/IPC/MCP/playback/CU/AT/formal.' }, (_key, value) => value === undefined ? { unset: true } : typeof value === 'number' && !Number.isFinite(value) ? { nonFinite: String(value) } : value, 2) + '\n', { flag: 'wx' });
      files.push(await meta(profile)); vi.restoreAllMocks(); expect(readErrors).toEqual([]); if (s) expect(s.audio.start).not.toHaveBeenCalled();
    }
  });
}
afterAll(async () => { await writeFile(join(root, 'main-case-subjects.json'), JSON.stringify({ declared, files }, null, 2) + '\n', { flag: 'wx' }); });
async function open(title: string, sharedAutomatable = true, setup?: 'peers' | 'bypassed' | 'empty' | 'raw-global' | 'other-device'): Promise<Scene> {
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
  if (setup === 'empty') { device.bypassed = true; lane.bypassed = true; lane.points = {}; lane.pointOrder = []; }
  if (setup === 'raw-global') globalPoint.value = -123.456789012345;
  project.automationLanes[lane.id] = lane; owner.automationLaneIds.push(lane.id);
  if (sharedAutomatable) { project.automationLanes[globalLane.id] = globalLane; owner.automationLaneIds.push(globalLane.id); } if (setup === 'peers') {
    const peerPoint = { ...entityBase('point'), tick: 30, value: -2.5, curve: 'hold' as const }, peer: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'track', parameter: 'gainDb' }, points: { [peerPoint.id]: peerPoint }, pointOrder: [peerPoint.id], armed: true, visible: false };
    project.automationLanes[peer.id] = peer; owner.automationLaneIds = [peer.id, lane.id, ...owner.automationLaneIds.filter(id => id !== lane.id)];
  }
  if (setup === 'other-device') {
    const other = makeBuiltinDevice(owner.id, 'sampler'); other.sampler = structuredClone(device.sampler); project.devices[other.id] = other; owner.deviceIds.push(other.id);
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
function scopedTarget(s: Scene): LaneRequest['target'] { return { kind: 'device', deviceId: s.deviceId, parameterId: 'gain', samplerZoneId: 'zone_second' }; }
async function packetLane(s: Scene, target = scopedTarget(s)): Promise<LaneRequest> {
  const comparison = await compare(s), project = main(s), variant = project.variants[s.variantId], review: model.VariantReview = { observedProject: project, ...frame(s), comparison };
  const owner = branch(s).current.automationLanes[s.laneId].trackId;
  const captured = model.captureVariantAutomationLaneCreationDraft(review, project, variant, owner, target, true), request = model.variantAutomationLaneCreationRequest(captured, project, variant);
  s.observations.push({ comparison, captured, request }); return request;
}
async function packetPoint(s: Scene, laneId = s.laneId, point: PointRequest['point'] = { tick: 180, value: 0.6, curve: 'bezier', tension: -0.25 }): Promise<PointRequest> {
  const comparison = await compare(s), project = main(s), variant = project.variants[s.variantId], review: model.VariantReview = { observedProject: project, ...frame(s), comparison };
  const captured = model.captureVariantAutomationPointCreationDraft(review, project, variant, laneId, true), request = model.variantAutomationPointCreationRequest(captured, project, variant, point);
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

check('new scoped lane uses server identity and exact history while retaining peers sources and opt-ins', async () => {
  const s = await open('lane', true, 'peers'), before = structuredClone(branch(s).current), beforeMain = structuredClone(main(s)), request = await packetLane(s), applied = watchEdits(s);
  const response = await s.projects.manageHumanVariants(request); expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
  const after = (await s.projects.getBranch(s.variantId))!, ids = Object.keys(after.automationLanes).filter(id => !before.automationLanes[id]); expect(ids).toHaveLength(1);
  const id = ids[0], lane = after.automationLanes[id], owner = lane.trackId;
  expect(lane).toMatchObject({ target: request.target, armed: false, visible: true, points: {}, pointOrder: [], revision: 0, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  expect(lane.id).not.toBe(s.laneId); expect(after.tracks[owner].automationLaneIds).toEqual([...before.tracks[owner].automationLaneIds, id]);
  for (const [key, value] of Object.entries(before.automationLanes)) expect(after.automationLanes[key]).toEqual(value);
  expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets); expect(main(s).automationLanes).toEqual(beforeMain.automationLanes); expect(await readFile(s.input)).toEqual(s.inputBytes);
  expect(applied.mock.calls[0][1].operations).toEqual([{ kind: 'automation.lane.add', lane: expect.objectContaining({ id, trackId: owner, target: request.target, points: {}, pointOrder: [], armed: false, visible: true, revision: 0, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id, createdAt: expect.any(String), updatedAt: expect.any(String) }), expectedDeviceRevision: before.devices[s.deviceId].revision }]);
  expect(await s.projects.undo(s.projectId)).toMatchObject({ status: 'committed' }); const undone = (await s.projects.getBranch(s.variantId))!; expect(undone.automationLanes).toEqual(before.automationLanes); expect(undone.tracks).toEqual(before.tracks);
  expect(await s.projects.redo(s.projectId)).toMatchObject({ status: 'committed' }); const redone = (await s.projects.getBranch(s.variantId))!; expect(redone.automationLanes).toEqual(after.automationLanes); expect(redone.tracks).toEqual(after.tracks);
  s.observations.push({ before, request, response, after, edit: applied.mock.calls[0][1] });
});
check('new scoped point keeps peer values order and attribution through exact Undo and Redo', async () => {
  const s = await open('point', true, 'peers'), before = structuredClone(branch(s).current), request = await packetPoint(s), applied = watchEdits(s);
  const response = await s.projects.manageHumanVariants(request); expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
  const after = (await s.projects.getBranch(s.variantId))!, oldLane = before.automationLanes[s.laneId], lane = after.automationLanes[s.laneId], ids = Object.keys(lane.points).filter(id => !oldLane.points[id]); expect(ids).toHaveLength(1);
  const id = ids[0], point = lane.points[id];
  expect(point).toMatchObject({ ...request.point, revision: 0, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id }); expect(id).not.toBe(s.pointId);
  expect(lane.pointOrder).toEqual([oldLane.pointOrder[0], s.pointId, id, oldLane.pointOrder[2]]);
  for (const [key, value] of Object.entries(oldLane.points)) expect(lane.points[key]).toEqual(value);
  expect(lane.target).toEqual(oldLane.target); expect(lane.armed).toBe(oldLane.armed); expect(lane.visible).toBe(oldLane.visible);
  expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets); expect(after.automationLanes[s.globalLaneId]).toEqual(before.automationLanes[s.globalLaneId]);
  expect(applied.mock.calls[0][1].operations).toEqual([{ kind: 'automation.point.upsert', laneId: lane.id, point: expect.objectContaining({ id, ...request.point, revision: 0, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id, createdAt: expect.any(String), updatedAt: expect.any(String) }), expectedRevision: oldLane.revision, expectedDeviceRevision: before.devices[s.deviceId].revision }]);
  expect(await s.projects.undo(s.projectId)).toMatchObject({ status: 'committed' }); const undone = (await s.projects.getBranch(s.variantId))!; expect(undone.automationLanes).toEqual(before.automationLanes);
  expect(await s.projects.redo(s.projectId)).toMatchObject({ status: 'committed' }); const redone = (await s.projects.getBranch(s.variantId))!; expect(redone.automationLanes).toEqual(after.automationLanes);
  s.observations.push({ before, request, response, after, edit: applied.mock.calls[0][1] });
});
check('empty lane then explicitly compared point works for bypassed Sampler with nonautomatable shared gain', async () => {
  const s = await open('linked', false, 'bypassed'), before = structuredClone(branch(s).current), lr = await packetLane(s), oldPoint = await packetPoint(s);
  expect(await s.projects.manageHumanVariants(lr)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const empty = (await s.projects.getBranch(s.variantId))!;
  const id = Object.keys(empty.automationLanes).find(key => !before.automationLanes[key])!; expect(empty.automationLanes[id]).toMatchObject({ points: {}, pointOrder: [], armed: false, visible: true });
  await refuse(s, oldPoint); const pr = await packetPoint(s, id, { tick: 0, value: 0.85, curve: 'linear' });
  expect(await s.projects.manageHumanVariants(pr)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!;
  expect(after.automationLanes[id].pointOrder).toHaveLength(1); expect(Object.values(after.automationLanes[id].points)[0].value).toBe(0.85);
  expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets); expect(after.automationLanes[s.laneId]).toEqual(before.automationLanes[s.laneId]); expect(after.devices[s.deviceId].parameters.gain.automatable).toBe(false);
  s.observations.push({ before, lr, empty, pr, after });
});
check('global gain separate zones and separate devices remain distinct while duplicate target refuses', async () => {
  const s = await open('distinct', true, 'other-device'), before = structuredClone(branch(s).current), lr = await packetLane(s);
  expect(await s.projects.manageHumanVariants(lr)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!;
  expect(after.automationLanes[s.globalLaneId]).toEqual(before.automationLanes[s.globalLaneId]); expect(after.automationLanes[s.laneId]).toEqual(before.automationLanes[s.laneId]);
  const c = await compare(s), context = c.variantSamplerZoneAutomationPointEditContext!, owner = context.tracks.find(row => row.id === before.automationLanes[s.laneId].trackId)!;
  await refuse(s, { action: 'add-automation-lane', ...frame(s), expectedComparison: c.comparisonCapture, expectedAutomationLaneCreation: context, expectedTrack: owner, target: lr.target });
  const other = Object.values(before.devices).find(device => device.id !== s.deviceId)!;
  const next = await packetLane(s, { kind: 'device', deviceId: other.id, parameterId: 'gain', samplerZoneId: 'zone_first' });
  expect(await s.projects.manageHumanVariants(next)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
  expect(Object.values((await s.projects.getBranch(s.variantId))!.automationLanes).filter(lane => lane.target.kind === 'device' && lane.target.deviceId === other.id)).toHaveLength(1); s.observations.push({ before, lr, after, next });
});

check('missing forged authority and out-of-range scoped creation requests refuse before effects', async () => {
  const s = await open('strict'), lr = await packetLane(s), pr = await packetPoint(s), c = await compare(s);
  await refuse(s, { ...lr, expectedAutomationLaneCreation: c.variantAutomationPointEditContext });
  await refuse(s, { ...pr, expectedAutomationPointCreation: c.variantAutomationPointEditContext });
  const forged = structuredClone(lr); forged.expectedAutomationLaneCreation.samplerZoneDevices![0].sampler!.keyZones![0].gainDb = -9; await refuse(s, forged);
  const missing = structuredClone(pr); delete missing.expectedAutomationPointCreation.samplerZoneDevices; await refuse(s, missing);
  for (const request of [lr, pr]) for (const key of ['actor', 'operations', 'label', 'id', 'flags']) await refuse(s, { ...request, [key]: 'caller authority' });
  for (const value of [-0.0001, 1.0001, Infinity, NaN]) await refuse(s, { ...pr, point: { ...pr.point, value } });
  for (const key of ['id', 'createdBy', 'revision']) await refuse(s, { ...pr, point: { ...pr.point, [key]: 'caller identity' } });
  await refuse(s, { ...lr, target: { ...lr.target, parameterId: 'pan' } });
});
check('same-frame full metadata owner membership point and opaque drift refuse both creation actions', async () => {
  const s = await open('drift'), requests: Request[] = [await packetLane(s), await packetPoint(s)], original = structuredClone(branch(s).current);
  for (const fault of ['zone', 'birth', 'owner', 'order', 'point', 'opaque-state'] as const) {
    const changed = structuredClone(original);
    if (fault === 'zone') changed.devices[s.deviceId].sampler!.keyZones![1].name = 'Changed same ID';
    if (fault === 'birth') changed.devices[s.deviceId].createdAt = '2000-01-01T00:00:00.000Z';
    if (fault === 'owner') changed.devices[s.deviceId].trackId = changed.trackOrder.find(id => id !== changed.automationLanes[s.laneId].trackId)!;
    if (fault === 'order') changed.tracks[changed.automationLanes[s.laneId].trackId].automationLaneIds.reverse();
    if (fault === 'point') changed.automationLanes[s.laneId].points[s.pointId].tension = -0.5;
    if (fault === 'opaque-state') changed.devices[s.deviceId].stateAssetId = Object.keys(changed.assets)[0];
    branch(s).current = changed; for (const request of requests) await refuse(s, request); branch(s).current = structuredClone(original);
  }
  for (const request of requests) await refuse(s, { ...request, expectedComparison: { ...request.expectedComparison, stateSha256: 'a'.repeat(64) } });
});
check('late duplicate target and Sampler drift abort prepared candidates without publication or journal', async () => {
  const s = await open('late'), before = structuredClone(branch(s).current), lr = await packetLane(s), journal = s.journal.appendTransaction.mock.calls.length;
  s.audio.prepareProject.mockImplementationOnce(async () => {
    const changed = structuredClone(branch(s).current), lane: AutomationLane = { ...entityBase('lane'), trackId: lr.expectedTrack.id, target: lr.target, points: {}, pointOrder: [], armed: false, visible: true };
    changed.automationLanes[lane.id] = lane; changed.tracks[lane.trackId].automationLaneIds.push(lane.id); branch(s).current = changed;
  });
  const first = await s.projects.manageHumanVariants(lr); expect(first).toMatchObject({ kind: 'edit', result: { status: 'conflict' } });
  expect(Object.keys(branch(s).current.automationLanes).filter(id => !before.automationLanes[id])).toHaveLength(1);
  expect(s.audio.abortPreparedProject).toHaveBeenCalledTimes(1); expect(s.journal.appendTransaction.mock.calls).toHaveLength(journal);
  branch(s).current = structuredClone(before); const pr = await packetPoint(s);
  s.audio.prepareProject.mockImplementationOnce(async () => { const changed = structuredClone(branch(s).current); changed.devices[s.deviceId].sampler!.keyZones![0].name = 'Late change'; branch(s).current = changed; });
  const second = await s.projects.manageHumanVariants(pr); expect(second).toMatchObject({ kind: 'edit', result: { status: 'conflict' } });
  expect(s.audio.abortPreparedProject).toHaveBeenCalledTimes(2); expect(s.journal.appendTransaction.mock.calls).toHaveLength(journal);
  expect(branch(s).current.automationLanes).toEqual(before.automationLanes); expect(branch(s).current.devices[s.deviceId].sampler!.keyZones![0].name).toBe('Late change');
  s.observations.push({ before, lr, first, pr, second, retainedCurrent: branch(s).current });
});
check('legacy raw global creation and bounded imported-name labels retain stored names and scoped peers', async () => {
  const s = await open('legacy', true, 'raw-global'), before = structuredClone(branch(s).current), imported = structuredClone(main(s)); imported.variants[s.variantId].name = 'V'.repeat(480); s.state.projects.set(s.projectId, imported);
  const c = await compare(s), context = c.variantAutomationPointEditContext!, owner = context.tracks.find(row => row.id === before.automationLanes[s.laneId].trackId)!, applied = watchEdits(s);
  const lr: LaneRequest = { action: 'add-automation-lane', ...frame(s), expectedComparison: c.comparisonCapture, expectedAutomationLaneCreation: context, expectedTrack: owner, target: { kind: 'track', parameter: 'pan' } };
  expect(await s.projects.manageHumanVariants(lr)).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
  const next = await compare(s), currentContext = next.variantAutomationPointEditContext!, lane = currentContext.lanes.find(row => row.id === s.globalLaneId)!;
  const pr: PointRequest = { action: 'add-automation-point', ...frame(s), expectedComparison: next.comparisonCapture, expectedAutomationPointCreation: currentContext, expectedLane: lane, point: { tick: 180, value: -234.56789012345, curve: 'hold' } };
  expect(await s.projects.manageHumanVariants(pr)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await s.projects.getBranch(s.variantId))!;
  expect(applied.mock.calls.map(call => call[1].label)).toEqual(['Add variant automation lane', 'Add variant automation point']);
  expect(main(s).variants[s.variantId].name).toHaveLength(480); expect(after.automationLanes[s.laneId]).toEqual(before.automationLanes[s.laneId]);
  expect(after.automationLanes[s.globalLaneId].points[s.globalPointId]).toEqual(before.automationLanes[s.globalLaneId].points[s.globalPointId]);
  expect(Object.values(after.automationLanes[s.globalLaneId].points).some(point => point.value === pr.point.value)).toBe(true); expect(after.devices).toEqual(before.devices); expect(after.assets).toEqual(before.assets);
  s.observations.push({ before, lr, pr, after, edits: applied.mock.calls.map(call => call[1]) });
});
