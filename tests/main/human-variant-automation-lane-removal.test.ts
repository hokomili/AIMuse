import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject, type ProjectTransaction } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantRequest, HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type RemovalRequest = Extract<HumanVariantRequest, { action: 'delete-automation-lane' }>;
describe('trusted captured variant automation lane removal', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, ownerId: string, laneId: string, deviceLaneId: string, deviceId: string, targetId: string, devicePointId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-10T08:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_AUTOMATION_LANE_REMOVAL_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-automation-lane-removal-')); await mkdir(root, { recursive: true });
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }),
      prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]); state = projects as unknown as typeof state;
    const project = createProject('song'); project.name = 'Main originals stay'; project.lyrics = 'Literal lyrics &🙂 stay.\n';
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!, owner = Object.values(project.tracks).find(track => track.kind === 'instrument')!;
    masterId = master.id; ownerId = owner.id; master.name = ' Master <img src=x> &🙂 \n'; owner.name = ' Owner original &🙂 \n';
    const folder = createTrack('folder', 'Nested folder', ''), child = createTrack('audio', 'Nested audio', '');
    child.parentId = folder.id; child.routing.outputTrackId = master.id; folder.childTrackIds = [child.id]; project.tracks[folder.id] = folder; project.tracks[child.id] = child; project.trackOrder.push(folder.id);
    deviceId = createId('device'); project.devices[deviceId] = { ...entity(deviceId), trackId: owner.id, format: 'builtin', builtinKind: 'utility', name: 'Stored target <img src=x> &🙂', bypassed: false, degraded: false, latencySamples: 0,
      parameters: { gain: { id: 'gain', name: 'Recorded gain &🙂', value: -2, defaultValue: 0, min: -120, max: 24, unit: 'dB', automatable: true },
        revision: { id: 'revision', name: 'Recorded dictionary key', value: 2, defaultValue: 1, min: 0, max: 4, automatable: true } } }; owner.deviceIds.push(deviceId);
    targetId = createId('point'); const firstId = createId('point'), lastId = createId('point');
    const original = { ...entity(targetId), revision: 2, createdBy: 'original-point-creator', updatedBy: 'original-point-editor', tick: 360, value: -2.123456789012345, curve: 'bezier' as const, tension: 0.25 };
    laneId = createId('lane'); project.automationLanes[laneId] = { ...entity(laneId), revision: 4, trackId: owner.id, target: { kind: 'track', parameter: 'gainDb' }, armed: true, visible: false,
      points: { [firstId]: { ...original, id: firstId, tick: 120, createdBy: 'peer-before', revision: 1 }, [targetId]: original, [lastId]: { ...original, id: lastId, tick: 720, createdBy: 'peer-after', revision: 3 } }, pointOrder: [firstId, targetId, lastId] };
    deviceLaneId = createId('lane'); devicePointId = createId('point'); project.automationLanes[deviceLaneId] = { ...entity(deviceLaneId), trackId: owner.id, target: { kind: 'device', deviceId, parameterId: 'gain' }, armed: false, visible: true, bypassed: false,
      points: { [devicePointId]: { ...original, id: devicePointId } }, pointOrder: [devicePointId] };
    owner.automationLaneIds = [deviceLaneId, laneId];
    const nestedLaneId = createId('lane'), nestedPointId = createId('point'); project.automationLanes[nestedLaneId] = { ...entity(nestedLaneId), trackId: child.id, target: { kind: 'track', parameter: 'pan' }, armed: false, visible: true,
      points: { [nestedPointId]: { ...entity(nestedPointId), tick: 0, value: 0.1234567890123456, curve: 'hold' } }, pointOrder: [nestedPointId] }; child.automationLaneIds = [nestedLaneId];
    sourceFile = join(root, 'retained-input.bin'); await writeFile(sourceFile, Buffer.from('Retained input bytes remain exact.'));
    projectId = project.id; state.projects.set(projectId, project); state.operationIds.set(projectId, new Map()); state.changes.set(projectId, []); state.activeProjectId = projectId; writes = vi.spyOn(persistence, 'atomicWriteFile');
  });
  afterEach(async () => {
    try {
      expect(audio.start).not.toHaveBeenCalled();
      await recordVariantSubjects(root, [sourceFile, ...writes.mock.calls.map(call => call[0])],
        expect.getState().currentTestName!, evidenceRoot, labels);
    } finally { vi.restoreAllMocks(); vi.useRealTimers(); }
  });
  const main = () => projects.getProject(projectId)!;
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(state.projects.get(projectId)!); change(project); state.projects.set(projectId, project); }
  function frame(id: string) { const project = main(), variant = project.variants[id]; return { expectedProject: model.variantProjectFrame(project), expectedVariant: model.activeVariantFrame(variant)! }; }
  const prepared = async () => (await projects.createBranch(projectId, 'Automation proposal', HUMAN_ACTOR)).variantId;
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  async function request(id: string, targetLaneId = laneId): Promise<RemovalRequest> {
    const comparison = await compare(id), context = comparison.variantAutomationPointEditContext!;
    return { action: 'delete-automation-lane', ...frame(id), expectedComparison: comparison.comparisonCapture,
      expectedAutomationLaneRemoval: context ?? {} as RemovalRequest['expectedAutomationLaneRemoval'],
      expectedLane: structuredClone(context.lanes.find(lane => lane.id === targetLaneId)!) };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantAutomationLaneRemovalDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantAutomationLaneRemovalDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantAutomationLaneRemovalRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantAutomationLaneRemovalRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }



  function preserved(before: AIMuseProject, after: AIMuseProject, targetLaneId: string) {
    for (const key of ['name', 'lyrics', 'settings', 'trackOrder', 'devices', 'clips', 'takeLanes', 'compSegments', 'sends', 'sidechains', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'assets', 'provenance', 'sfxDeliverables'] as const) expect(after[key], key).toEqual(before[key]);
    const lanes = structuredClone(before.automationLanes), tracks = structuredClone(before.tracks), original = lanes[targetLaneId];
    tracks[original.trackId].automationLaneIds = tracks[original.trackId].automationLaneIds.filter(id => id !== targetLaneId); delete lanes[targetLaneId];
    expect(after.automationLanes).toEqual(lanes); expect(after.tracks).toEqual(tracks); expect(after.automationLanes[targetLaneId]).toBeUndefined();
  }
  it('[393 baseline] admits only strict captured lane removal originals without value authority', async () => {
    const id = await prepared(), value = await request(id); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action', 'expectedProject', 'expectedVariant', 'expectedComparison', 'expectedAutomationLaneRemoval', 'expectedLane'].sort());
  });
  it('[393 baseline] captures detached complete lane originals and returns fresh removal packets', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, laneId), before = structuredClone(captured);
    const first = producerFunction()(captured, project, variant), second = producerFunction()(captured, project, variant);
    expect(first).not.toBe(second); expect(first.expectedLane).not.toBe(second.expectedLane); expect(first.expectedAutomationLaneRemoval).not.toBe(second.expectedAutomationLaneRemoval);
    expect(first.expectedProject).not.toBe(second.expectedProject); expect(first.expectedVariant).not.toBe(second.expectedVariant); expect(first.expectedComparison).not.toBe(second.expectedComparison);
    first.expectedLane.points[0].value = 99; first.expectedAutomationLaneRemoval.devices[0].parameters[0].parameter.name = 'Caller copy';
    expect(captured).toEqual(before); expect(second.expectedLane).toEqual(before.lane); expect(review.comparison.variantAutomationPointEditContext).toEqual(before.context);
  });
  it('removes one whole selected lane and its points through one HUMAN canonical operation with exact Undo/Redo', async () => {
    const id = await prepared(), beforeMain = structuredClone(main()), before = (await projects.getBranch(id))!, bytes = await snapshotBytes(), value = await request(id);
    const dispatcher = projects as unknown as { applyBranchUnlocked: (variantId: string, transaction: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: RemovalRequest) => Promise<unknown> }, applied = vi.spyOn(dispatcher, 'applyBranchUnlocked');
    vi.advanceTimersByTime(1000); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, laneId);
    expect(applied).toHaveBeenCalledTimes(1); const [appliedId, transaction, actor, observation] = applied.mock.calls[0];
    expect(appliedId).toBe(id); expect(actor).toEqual(HUMAN_ACTOR); expect(transaction.actor).toEqual(HUMAN_ACTOR); expect(transaction.clientOperationId).toMatch(/^human-variant-automation-lane-removal_/);
    expect(transaction.operations).toEqual([{ kind: 'automation.lane.delete', laneId, expectedRevision: before.automationLanes[laneId].revision }]); expect(observation).toEqual(value);
    for (const field of ['tracks', 'devices', 'automationLanes', 'lyrics', 'settings'] as const) expect(main()[field]).toEqual(beforeMain[field]); for (const [path, sha] of Object.entries(bytes)) expect((await snapshotBytes())[path]).toBe(sha);
    const comparison = await compare(id); expect(comparison.changes.automationLanes).toEqual({ added: 0, removed: 1, changed: 0 }); expect(comparison.changes.tracks).toEqual({ added: 0, removed: 0, changed: 1 });
    await projects.undo(projectId); expect((await projects.getBranch(id))!.automationLanes).toEqual(before.automationLanes); expect((await projects.getBranch(id))!.tracks).toEqual(before.tracks);
    await projects.redo(projectId); expect((await projects.getBranch(id))!.automationLanes).toEqual(after.automationLanes); expect((await projects.getBranch(id))!.tracks).toEqual(after.tracks);
  });
  it.each([undefined, false, true])('removes a device lane with bypass %j while retaining its recorded device and peers', async bypassed => {
    changeStoredMain(project => { if (bypassed === undefined) delete project.automationLanes[deviceLaneId].bypassed; else project.automationLanes[deviceLaneId].bypassed = bypassed; });
    const id = await prepared(), before = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id, deviceLaneId))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, deviceLaneId);
    await projects.undo(projectId); expect((await projects.getBranch(id))!.automationLanes).toEqual(before.automationLanes); expect((await projects.getBranch(id))!.devices).toEqual(before.devices);
  });
  it.each(['nested', 'master'] as const)('removes an existing %s owner lane while preserving its track and ordering', async mode => {
    let targetLaneId: string;
    if (mode === 'master') { targetLaneId = createId('lane'); changeStoredMain(project => { project.automationLanes[targetLaneId] = { ...entity(targetLaneId), trackId: masterId, target: { kind: 'track', parameter: 'pan' }, armed: true, visible: false, points: {}, pointOrder: [] }; project.tracks[masterId].automationLaneIds.push(targetLaneId); }); }
    else targetLaneId = Object.values(main().automationLanes).find(lane => lane.trackId !== ownerId)!.id;
    const id = await prepared(), before = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id, targetLaneId))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, targetLaneId);
  });
  it.each([0, 1, 137])('removes the last owner lane with %i points and restores exact whole-lane history', async count => {
    changeStoredMain(project => { const lane = project.automationLanes[laneId], original = lane.points[targetId]; lane.points = {}; lane.pointOrder = [];
      for (let index = 0; index < count; index++) { const id = createId('point'); lane.points[id] = { ...original, id, tick: index * 120 }; lane.pointOrder.push(id); }
      delete project.automationLanes[deviceLaneId]; project.tracks[ownerId].automationLaneIds = [laneId]; });
    const id = await prepared(), before = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, laneId); expect(after.tracks[ownerId].automationLaneIds).toEqual([]);
    await projects.undo(projectId); expect((await projects.getBranch(id))!.automationLanes).toEqual(before.automationLanes); expect((await projects.getBranch(id))!.tracks).toEqual(before.tracks);
    await projects.redo(projectId); expect((await projects.getBranch(id))!.automationLanes).toEqual(after.automationLanes); expect((await projects.getBranch(id))!.tracks).toEqual(after.tracks);
  });
  it('refuses caller authority', async () => {
    const id = await prepared();
    const keys = ['actor', 'operations', 'projectId', 'label', 'target', 'points', 'bypassed', 'armed', 'visible', 'flags'] as const;
    const extras = Object.fromEntries(keys.map(key => [key, key === 'operations' ? [] : 'caller-authority']));
    await refuse(withRejectedAuthority(await request(id), extras), id);
  });
  it.each(['point value', 'point creator', 'point order', 'lane target', 'owner name', 'owner membership', 'device descriptor', 'parameter key', 'base', 'Main'] as const)('refuses same-frame %s drift without writes or preparation', async mode => {
    const id = await prepared(), value = await request(id), branch = privateBranch(id);
    if (mode === 'Main') changeStoredMain(project => { project.lyrics += ' same-frame drift'; });
    else if (mode === 'base') branch.base.lyrics += ' same-frame drift';
    else if (mode === 'point value') branch.current.automationLanes[laneId].points[targetId].value = 12.75;
    else if (mode === 'point creator') branch.current.automationLanes[laneId].points[targetId].createdBy = 'different creator';
    else if (mode === 'point order') branch.current.automationLanes[laneId].pointOrder.reverse();
    else if (mode === 'lane target') branch.current.automationLanes[laneId].target = { kind: 'track', parameter: 'pan' };
    else if (mode === 'owner name') branch.current.tracks[ownerId].name += ' changed';
    else if (mode === 'owner membership') branch.current.tracks[ownerId].automationLaneIds.reverse();
    else if (mode === 'device descriptor') branch.current.devices[deviceId].parameters.gain.name += ' changed';
    else { const parameters = branch.current.devices[deviceId].parameters; parameters.alias = parameters.revision; delete parameters.revision; }
    await refuse(value, id);
  });

  it.each(['not automatable', 'undeclared parameter', 'different owner'] as const)('refuses captured device target with %s', async mode => {
    const id = await prepared(), value = await request(id, deviceLaneId), branch = privateBranch(id);
    if (mode === 'not automatable') branch.current.devices[deviceId].parameters.gain.automatable = false; else if (mode === 'undeclared parameter') delete branch.current.devices[deviceId].parameters.gain; else branch.current.devices[deviceId].trackId = masterId;
    await refuse(value, id);
  });
  it.each(['context', 'lane', 'project name', 'variant name'] as const)('producer refuses altered captured %s', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, laneId);
    if (mode === 'context') captured.context.lanes[0].points[0].value = 99; else if (mode === 'lane') captured.lane.armed = !captured.lane.armed; else if (mode === 'project name') captured.projectName += ' changed'; else captured.variantName += ' changed';
    expect(() => producerFunction()(captured, project, variant)).toThrow();
  });
  it.each(['missing point order', 'missing creator', 'duplicate track', 'incomplete membership'] as const)('refuses incomplete %s captured originals', async mode => {
    const id = await prepared(), value = await request(id); if (mode === 'missing point order') value.expectedAutomationLaneRemoval.lanes[0].pointOrder.pop();
    else if (mode === 'missing creator') delete (value.expectedLane as Partial<RemovalRequest['expectedLane']>).createdBy;
    else if (mode === 'duplicate track') value.expectedAutomationLaneRemoval.tracks.push(structuredClone(value.expectedAutomationLaneRemoval.tracks[0]));
    else value.expectedAutomationLaneRemoval.tracks.find(track => track.id === ownerId)!.automationLaneIds.pop();
    await refuse(value, id);
  });
  it.each(['branch point', 'Main'] as const)('aborts prepared candidate after late %s drift', async mode => {
    const id = await prepared(), value = await request(id), writesBefore = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, beforeMain = structuredClone(main()), beforeBranch = (await projects.getBranch(id))!, bytesBefore = await snapshotBytes();
    audio.prepareProject.mockImplementationOnce(async () => { if (mode === 'Main') changeStoredMain(project => { project.lyrics += ' late drift'; }); else { const entry = privateBranch(id), next = structuredClone(entry.current); next.automationLanes[laneId].points[targetId].value = 99; entry.current = next; } });
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(writes.mock.calls).toHaveLength(writesBefore + 1); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);
    expect(writes.mock.calls[writesBefore][0]).toContain(join(root, 'checkpoints')); const bytesAfter = await snapshotBytes(); for (const [path, sha] of Object.entries(bytesBefore)) expect(bytesAfter[path]).toBe(sha);
    expect(main().variants).toEqual(beforeMain.variants); expect(main().assets).toEqual(beforeMain.assets); expect(main().tracks).toEqual(beforeMain.tracks); expect(main().automationLanes).toEqual(beforeMain.automationLanes);
    const afterBranch = (await projects.getBranch(id))!; expect(afterBranch.tracks).toEqual(beforeBranch.tracks); if (mode === 'Main') expect(afterBranch.automationLanes).toEqual(beforeBranch.automationLanes); else expect(afterBranch.automationLanes[laneId].points[targetId].value).toBe(99);
    expect(Object.keys((await projects.getBranch(id))!.automationLanes)).toEqual(Object.keys(value.expectedAutomationLaneRemoval.lanes.reduce<Record<string, true>>((map, lane) => { map[lane.id] = true; return map; }, {})));
  });

  it('refuses a missing lane original without changing membership', async () => { const id = await prepared(), value = await request(id); value.expectedLane.id = 'absent'; await refuse(value, id); });
  it.each(['project', 'variant'] as const)('producer refuses active %s identity changes', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, laneId), next = structuredClone(project);
    if (mode === 'project') next.createdAt = '2030-01-01T00:00:00.000Z'; else next.variants[id].createdAt = '2030-01-01T00:00:00.000Z'; expect(() => producerFunction()(captured, next, next.variants[id])).toThrow();
  });
  it('refuses replay of the committed capture before another snapshot or preparation', async () => {
    const id = await prepared(), value = await request(id); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); await refuse(value, id);
  });

});
