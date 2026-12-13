import { isFixtureChild } from '../fixtures/owned-source-root';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, expect, it, vi, type MockInstance } from 'vitest';
import { createProject, entityBase, HUMAN_ACTOR, validateProjectIntegrity, type AIMuseProject, type AutomationLane, type MediaAsset } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import * as common from '../../src/common/human-variants';
import * as model from '../../src/renderer/variant-dialog-model';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';

const output = process.env.AIMUSE_VARIANT_GENERIC_AUTOMATION_GROUP_FALLBACK_ROOT;
if (!output) throw new Error('Explicit owned Variant zone Main root required.');
const root: string = output;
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
        qualification: 'Actual ProjectService/Core/comparison/producer/owned snapshot/history with fake audio/journal/trace. Input is a metadata-only non-WAV sentinel, never decoded or represented as PCM. Five generic form-style true-mode fallback requests/actual effects/exact history without Sampler data only. No actual native/IPC/MCP/playback/CU/AT/formal.' }, (_key, value) => value === undefined ? { unset: true } : typeof value === 'number' && !Number.isFinite(value) ? { nonFinite: String(value) } : value, 2) + '\n', { flag: 'wx' });
      files.push(await meta(profile)); vi.restoreAllMocks(); expect(readErrors).toEqual([]); if (s) expect(s.audio.start).not.toHaveBeenCalled();
    }
  });
}
afterAll(async () => { await writeFile(join(root, 'main-case-subjects.json'), JSON.stringify({ declared, files }, null, 2) + '\n', { flag: 'wx' }); });
async function open(title: string): Promise<Scene> {
  const path = join(root, 'case-' + hash(runningTitle).slice(0, 24)); await mkdir(path, { recursive: true });
  const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start outside fixture.'); }),
    prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) });
  const journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
  const projects = new ProjectService({ appVersion: 'scope-fixture', checkpointRoot: join(path, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]);
  const state = projects as unknown as State, project = createProject('song', 'Recorded zone proposal'), owner = project.tracks[project.trackOrder[0]], device = makeBuiltinDevice(owner.id, 'utility');
  const input = join(path, 'metadata-only-input.bin'), inputBytes = Buffer.from('Owned metadata-only sentinel, no WAV decoding.'); preparationPaths.push(input); await writeFile(input, inputBytes, { flag: 'wx' });
  const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Metadata only', mimeType: 'audio/wav', sha256: hash(inputBytes), byteLength: inputBytes.length, storage: 'linked', externalPath: input };
  project.assets[asset.id] = asset; project.devices[device.id] = device; owner.deviceIds.push(device.id);
  const point = { ...entityBase('point'), tick: 120, value: 0.7, curve: 'bezier' as const, tension: 0.25 }, globalPoint = { ...entityBase('point'), tick: 0, value: 0.5, curve: 'hold' as const };
  const lane: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain', samplerZoneId: 'zone_first' }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true };
  const globalLane: AutomationLane = { ...entityBase('lane'), trackId: owner.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain' }, points: { [globalPoint.id]: globalPoint }, pointOrder: [globalPoint.id], armed: false, visible: true };
  const first = { ...entityBase('point'), tick: 0, value: 0.2, curve: 'hold' as const }, last = { ...entityBase('point'), tick: 240, value: 0.9, curve: 'linear' as const };
  lane.points[first.id] = first; lane.points[last.id] = last; lane.pointOrder = [first.id, point.id, last.id];
  lane.target = { kind: 'device', deviceId: device.id, parameterId: 'gain' };
  project.automationLanes[lane.id] = lane; owner.automationLaneIds.push(lane.id);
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

type Kind = 'move' | 'scale' | 'duplicate' | 'property' | 'remove';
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

async function exercise(kind: Kind) {
  const s = await open(kind), before = structuredClone(branch(s).current), beforeMain = structuredClone(main(s)), comparison = await compare(s);
  expect(Object.hasOwn(comparison, 'variantSamplerZoneAutomationPointEditContext')).toBe(false);
  const project = main(s), variant = project.variants[s.variantId], lane = branch(s).current.automationLanes[s.laneId], h = { project, variant, lane, point: lane.points[s.pointId] }, r: model.VariantReview = { observedProject: project, ...frame(s), comparison }, value = captureRequest(kind, h, r);
  expect(Object.hasOwn(contextOf(kind, value.request), 'samplerZoneDevices')).toBe(false);
  const response = await s.projects.manageHumanVariants(value.request); expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
  const after = (await s.projects.getBranch(s.variantId))!, old = before.automationLanes[s.laneId], next = after.automationLanes[s.laneId], first = old.pointOrder[0], last = old.pointOrder[2];
  expect(next.points[last]).toEqual(old.points[last]); expect(after.devices).toEqual(before.devices); expect(after.tracks).toEqual(before.tracks); expect(after.assets).toEqual(before.assets); expect(main(s).automationLanes).toEqual(beforeMain.automationLanes);
  expect(next.target).toEqual(old.target); expect(next.armed).toBe(old.armed); expect(next.visible).toBe(old.visible);
  if (kind === 'move' || kind === 'scale') {
    for (const id of [first, s.pointId]) { expect(next.points[id].id).toBe(id); expect(next.points[id].tick).toBe(kind === 'move' ? old.points[id].tick + 60 : old.points[id].tick + 480); expect(next.points[id].value).toBe(old.points[id].value); expect(next.points[id].curve).toBe(old.points[id].curve); expect(next.points[id].tension).toBe(old.points[id].tension); }
  } else if (kind === 'duplicate') {
    for (const id of old.pointOrder) expect(next.points[id]).toEqual(old.points[id]);
    const added = next.pointOrder.filter(id => !old.points[id]); expect(added).toHaveLength(2);
    for (const [index,id] of added.entries()) expect(next.points[id]).toMatchObject({ revision: 0, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id, tick: 480 + index * 120, value: old.points[[first,s.pointId][index]].value, curve: old.points[[first,s.pointId][index]].curve });
  } else if (kind === 'property') {
    expect(next.points[first]).toEqual(old.points[first]); expect(next.points[s.pointId]).toMatchObject({ id: s.pointId, tick: 120, value: 0.7, curve: 'hold', tension: 0.25, revision: old.points[s.pointId].revision + 1 });
  } else { expect(next.pointOrder).toEqual([last]); expect(next.points).toEqual({ [last]: old.points[last] }); }
  expect(await s.projects.undo(s.projectId)).toMatchObject({ status: 'committed' }); expect((await s.projects.getBranch(s.variantId))!.automationLanes).toEqual(before.automationLanes);
  expect(await s.projects.redo(s.projectId)).toMatchObject({ status: 'committed' }); expect((await s.projects.getBranch(s.variantId))!.automationLanes).toEqual(after.automationLanes); expect(await readFile(s.input)).toEqual(s.inputBytes);
  s.observations.push({ kind, before, comparison, value, response, after });
}
check('form-style generic movement fallback commits exact values and ordinary snapshot history without Sampler data', async () => { await exercise('move'); });
check('form-style generic scaling fallback commits exact values and ordinary snapshot history without Sampler data', async () => { await exercise('scale'); });
check('form-style generic duplication fallback creates HUMAN copies and ordinary snapshot history without Sampler data', async () => { await exercise('duplicate'); });
check('form-style generic property fallback changes only intended curves and ordinary history without Sampler data', async () => { await exercise('property'); });
check('form-style generic removal fallback preserves survivors and ordinary snapshot history without Sampler data', async () => { await exercise('remove'); });
