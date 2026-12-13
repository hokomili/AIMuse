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
import type { HumanVariantRequest, HumanVariantComparison, HumanVariantAutomationPointValue } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type CreationRequest = Extract<HumanVariantRequest, { action: 'add-automation-point' }>;
describe('trusted captured variant automation point creation', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, ownerId: string, laneId: string, deviceLaneId: string, deviceId: string, targetId: string, devicePointId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  const pointValue: HumanVariantAutomationPointValue = { tick: 480, value: Number('-3.2345678901234567'), curve: 'linear' };
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-10T04:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_AUTOMATION_POINT_CREATION_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-automation-point-creation-')); await mkdir(root, { recursive: true });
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
  async function request(id: string, chosenLane = laneId, point = pointValue): Promise<CreationRequest> {
    const comparison = await compare(id), branch = (await projects.getBranch(id))!, lane = branch.automationLanes[chosenLane];
    return { action: 'add-automation-point', ...frame(id), expectedComparison: comparison.comparisonCapture,
      expectedAutomationPointCreation: comparison.variantAutomationPointEditContext ?? {} as CreationRequest['expectedAutomationPointCreation'],
      expectedLane: { ...structuredClone(lane), points: Object.values(lane.points).map(row => ({ ...row })) }, point: { ...point } };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantAutomationPointCreationDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantAutomationPointCreationDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantAutomationPointCreationRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantAutomationPointCreationRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }
  function preserved(before: AIMuseProject, after: AIMuseProject, chosenLane: string, point: HumanVariantAutomationPointValue): string {
    for (const key of ['name', 'lyrics', 'settings', 'tracks', 'trackOrder', 'devices', 'clips', 'takeLanes', 'compSegments', 'sends', 'sidechains', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'assets', 'provenance', 'sfxDeliverables'] as const) expect(after[key], key).toEqual(before[key]);
    const expected = structuredClone(before.automationLanes), lane = expected[chosenLane], saved = after.automationLanes[chosenLane], added = Object.keys(saved.points).filter(id => !Object.hasOwn(lane.points, id)); expect(added).toHaveLength(1);
    const newId = added[0], created = saved.points[newId]; expect(created).toMatchObject({ ...point, id: newId, revision: 0, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id }); expect(Object.hasOwn(created, 'tension')).toBe(point.tension !== undefined);
    lane.points[newId] = created; lane.pointOrder.push(newId); lane.pointOrder.sort((a, b) => lane.points[a].tick - lane.points[b].tick); lane.revision++; lane.updatedAt = saved.updatedAt; lane.updatedBy = HUMAN_ACTOR.id;
    expect(after.automationLanes).toEqual(expected); return newId;
  }
  it('[387 baseline] admits one strict captured automation point creation without identity or actor authority', async () => {
    const id = await prepared(), value = await request(id); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action', 'expectedProject', 'expectedVariant', 'expectedComparison', 'expectedAutomationPointCreation', 'expectedLane', 'point'].sort());
  });
  it('[387 baseline] captures exact detached lane originals and returns fresh creation packets', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, laneId);
    const before = structuredClone(captured), first = producerFunction()(captured, project, variant, pointValue), second = producerFunction()(captured, project, variant, pointValue);
    expect(first).not.toBe(second); expect(first.expectedLane).not.toBe(second.expectedLane); expect(first.expectedAutomationPointCreation).not.toBe(second.expectedAutomationPointCreation); expect(first.point).not.toBe(second.point);
    first.expectedLane.points[0].value = 99; first.expectedAutomationPointCreation.lanes[0].points[0].value = 99; first.point.value = 99; expect(captured).toEqual(before); expect(second.expectedLane).toEqual(before.lane); expect(review.comparison.variantAutomationPointEditContext).toEqual(before.context);
  });
  it.each(['track', 'device', 'nested track'] as const)('creates one %s point with HUMAN server identity and exact canonical history', async kind => {
    const id = await prepared(), before = (await projects.getBranch(id))!, lane = kind === 'device' ? deviceLaneId : kind === 'nested track' ? Object.values(before.automationLanes).find(row => row.trackId !== ownerId)!.id : laneId, value = await request(id, lane);
    const service = projects as unknown as { applyBranchUnlocked: (variantId: string, transaction: ProjectTransaction, actor: unknown, observation: unknown) => Promise<unknown> }, applied = vi.spyOn(service, 'applyBranchUnlocked');
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!, pointId = preserved(before, after, lane, value.point);
    const transaction = applied.mock.calls[0][1]; expect(transaction.actor).toEqual(HUMAN_ACTOR); expect(transaction.operations).toHaveLength(1); expect(transaction.operations[0]).toMatchObject({ kind: 'automation.point.upsert', laneId: lane, expectedRevision: value.expectedLane.revision, point: { id: pointId, createdBy: HUMAN_ACTOR.id, revision: 0, ...value.point } });
    if (kind === 'device') expect(transaction.operations[0]).toHaveProperty('expectedDeviceRevision', value.expectedAutomationPointCreation.devices.find(row => row.id === deviceId)!.revision); else expect(transaction.operations[0]).not.toHaveProperty('expectedDeviceRevision');
    expect(main().automationLanes).toEqual(before.automationLanes); expect(await readFile(sourceFile, 'utf8')).toBe('Retained input bytes remain exact.');
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.automationLanes).toEqual(before.automationLanes); expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.automationLanes).toEqual(after.automationLanes);
  });
  it.each(['track', 'device'] as const)('creates a first point in an empty %s lane while keeping its target and membership', async kind => {
    const lane = kind === 'device' ? deviceLaneId : laneId; changeStoredMain(project => { project.automationLanes[lane].points = {}; project.automationLanes[lane].pointOrder = []; });
    const id = await prepared(), before = (await projects.getBranch(id))!, packet = await request(id, lane); expect(await projects.manageHumanVariants(packet)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, lane, packet.point);
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.automationLanes).toEqual(before.automationLanes); expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.automationLanes).toEqual(after.automationLanes);
  });
  it.each([-Number.MAX_VALUE, -Number.MIN_VALUE, 0, Number.MIN_VALUE, Number.MAX_VALUE])('keeps raw finite new value %s without target-range clamping', async value => {
    const id = await prepared(), before = (await projects.getBranch(id))!, packet = await request(id, deviceLaneId, { ...pointValue, value }); expect(await projects.manageHumanVariants(packet)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, deviceLaneId, packet.point);
  });
  it.each([0, 120, Number.MAX_SAFE_INTEGER])('inserts at tick %s with canonical stable order and unchanged peers', async tick => {
    const id = await prepared(), before = (await projects.getBranch(id))!, packet = await request(id, laneId, { ...pointValue, tick }); expect(await projects.manageHumanVariants(packet)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, laneId, packet.point);
  });
  it.each(['hold', 'linear', 'bezier'] as const)('creates curve %s with unset tension preserved', async curve => {
    const id = await prepared(), before = (await projects.getBranch(id))!, packet = await request(id, laneId, { ...pointValue, curve }); expect(await projects.manageHumanVariants(packet)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, laneId, packet.point);
  });
  it.each([-1, 0, 1])('keeps exact explicit new tension %s separately from omission', async tension => {
    const id = await prepared(), before = (await projects.getBranch(id))!, packet = await request(id, laneId, { ...pointValue, tension }); expect(await projects.manageHumanVariants(packet)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, laneId, packet.point);
  });
  it('creates a distinct identity even when all new values equal an existing point', async () => {
    const id = await prepared(), before = (await projects.getBranch(id))!, original = before.automationLanes[laneId].points[targetId], point = { tick: original.tick, value: original.value, curve: original.curve, tension: original.tension }, packet = await request(id, laneId, point);
    expect(await projects.manageHumanVariants(packet)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!, added = preserved(before, after, laneId, point); expect(added).not.toBe(targetId); expect(after.automationLanes[laneId].points[targetId]).toEqual(original);
  });
  it.each([
    ['negative tick', { tick: -1 }], ['fractional tick', { tick: 0.5 }], ['unsafe tick', { tick: Number.MAX_SAFE_INTEGER + 1 }], ['infinite value', { value: Infinity }], ['NaN value', { value: NaN }],
    ['undeclared curve', { curve: 'smooth' }], ['low tension', { tension: -1.01 }], ['high tension', { tension: 1.01 }], ['infinite tension', { tension: Infinity }], ['point identity authority', { id: 'caller' }],
  ] as const)('refuses %s before snapshot, engine or journal effects', async (_label, invalid) => {
    const id = await prepared(), packet = await request(id); Object.assign(packet.point, invalid); await refuse(packet, id);
  });
  it('refuses caller authority in a strict creation packet', async () => {
    const id = await prepared();
    const packet = await request(id);
    const keys = ['actor', 'operations', 'projectId', 'label', 'expectedPoint'] as const;
    const extras = Object.fromEntries(keys.map(key => [key, key === 'operations' ? [{ kind: 'automation.lane.delete', laneId }] : key === 'expectedPoint' ? packet.expectedLane.points[0] : 'caller']));
    await refuse(withRejectedAuthority(packet, extras), id);
  });
  it.each(['point value', 'point creator', 'point order', 'lane target', 'owner', 'device descriptor', 'parameter map key', 'cached base', 'Main content'] as const)('refuses same-frame %s drift before effects', async mode => {
    const id = await prepared(), packet = await request(id), entry = privateBranch(id), changed = structuredClone(mode === 'cached base' ? entry.base : entry.current);
    if (mode === 'point value') changed.automationLanes[laneId].points[targetId].value = 99; else if (mode === 'point creator') changed.automationLanes[laneId].points[targetId].createdBy = 'drift';
    else if (mode === 'point order') changed.automationLanes[laneId].pointOrder.reverse(); else if (mode === 'lane target') changed.automationLanes[laneId].target = { kind: 'track', parameter: 'pan' };
    else if (mode === 'owner') changed.tracks[ownerId].name += ' drift'; else if (mode === 'device descriptor') changed.devices[deviceId].name += ' drift'; else if (mode === 'parameter map key') changed.devices[deviceId].parameters.revision.value = 3;
    else if (mode === 'cached base') changed.lyrics += ' base drift';
    if (mode === 'Main content') changeStoredMain(project => { project.lyrics += ' Main drift'; }); else if (mode === 'cached base') entry.base = changed; else entry.current = changed; await refuse(packet, id);
  });
  it.each(['wrong device owner', 'missing parameter', 'unautomatable parameter', 'parameter identity'] as const)('refuses an ineligible %s without loading a device', async mode => {
    const id = await prepared(), entry = privateBranch(id), changed = structuredClone(entry.current); if (mode === 'wrong device owner') changed.devices[deviceId].trackId = masterId; else if (mode === 'missing parameter') delete changed.devices[deviceId].parameters.gain; else if (mode === 'unautomatable parameter') changed.devices[deviceId].parameters.gain.automatable = false; else changed.devices[deviceId].parameters.gain.id = 'other'; entry.current = changed;
    const packet = await request(id, deviceLaneId); await refuse(packet, id); const { project, variant, review } = await local(id); expect(() => captureFunction()(review, project, variant, deviceLaneId)).toThrow(/Compare|original automation/);
  });
  it.each(['context', 'lane', 'project name', 'variant name'] as const)('refuses an altered captured %s before producing a packet', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, laneId);
    if (mode === 'context') captured.context.lanes[0].points[0].value = 99; else if (mode === 'lane') captured.lane.points[0].value = 99; else if (mode === 'project name') captured.projectName += ' changed'; else captured.variantName += ' changed';
    expect(() => producerFunction()(captured, project, variant, pointValue)).toThrow(/Compare|reload/);
  });
  it.each(['project', 'variant', 'comparison', 'discarded'] as const)('refuses stale %s observation frames', async mode => {
    const id = await prepared(), packet = await request(id); if (mode === 'project') packet.expectedProject.revision++; else if (mode === 'variant') packet.expectedVariant.revision++; else if (mode === 'comparison') packet.expectedComparison.stateSha256 = 'a'.repeat(64); else changeStoredMain(project => { project.variants[id].status = 'discarded'; }); await refuse(packet, id);
  });
  it.each(['missing context', 'point order', 'owner membership'] as const)('refuses incomplete %s originals before effects', async mode => {
    const id = await prepared(), packet = await request(id); if (mode === 'missing context') delete (packet as Partial<CreationRequest>).expectedAutomationPointCreation; else if (mode === 'point order') packet.expectedAutomationPointCreation.lanes[0].pointOrder = []; else packet.expectedAutomationPointCreation.tracks.find(track => track.id === ownerId)!.automationLaneIds = []; await refuse(packet, id);
  });
  it.each(['point', 'Main'] as const)('refuses %s drift during queue admission', async mode => {
    const id = await prepared(), packet = await request(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length;
    const service = projects as unknown as { mutateProject: (key: string, action: () => Promise<unknown>) => Promise<unknown> }, original = service.mutateProject.bind(service); let changed = false;
    vi.spyOn(service, 'mutateProject').mockImplementation((key, action) => { if (!changed && key === 'branch:' + id) { changed = true; if (mode === 'Main') changeStoredMain(project => { project.lyrics += ' queued'; }); else { const entry = privateBranch(id), next = structuredClone(entry.current); next.automationLanes[laneId].points[targetId].value = 99; entry.current = next; } } return original(key, action); });
    expect(await projects.manageHumanVariants(packet)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(changed).toBe(true); expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares);
  });
  it.each(['point', 'Main'] as const)('aborts a prepared candidate after late %s changes', async mode => {
    const id = await prepared(), packet = await request(id), branch = (await projects.getBranch(id))!, calls = journal.appendTransaction.mock.calls.length;
    audio.prepareProject.mockImplementationOnce(async () => { if (mode === 'Main') changeStoredMain(project => { project.lyrics += ' late'; }); else { const entry = privateBranch(id), next = structuredClone(entry.current); next.automationLanes[laneId].points[targetId].value = 99; entry.current = next; } });
    expect(await projects.manageHumanVariants(packet)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);
    if (mode === 'Main') expect((await projects.getBranch(id))!.automationLanes).toEqual(branch.automationLanes); else { const lane = (await projects.getBranch(id))!.automationLanes[laneId]; expect(Object.keys(lane.points)).toEqual(Object.keys(branch.automationLanes[laneId].points)); expect(lane.points[targetId].value).toBe(99); }
  });
  it.each(['missing lane', 'device identity'] as const)('refuses an uncaptured %s while retaining complete originals', async mode => {
    const id = await prepared(), packet = await request(id), { project, variant, review } = await local(id); packet.expectedLane.id = mode === 'missing lane' ? 'missing-lane' : deviceId; await refuse(packet, id); expect(() => captureFunction()(review, project, variant, packet.expectedLane.id)).toThrow(/original automation/);
  });
});
