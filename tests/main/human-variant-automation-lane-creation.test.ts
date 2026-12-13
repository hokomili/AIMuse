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

type CreationRequest = Extract<HumanVariantRequest, { action: 'add-automation-lane' }>;
describe('trusted captured variant automation lane creation', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, ownerId: string, laneId: string, deviceLaneId: string, deviceId: string, targetId: string, devicePointId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  const defaultTarget: CreationRequest['target'] = { kind: 'track', parameter: 'pan' };
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-10T04:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_AUTOMATION_LANE_CREATION_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-automation-lane-creation-')); await mkdir(root, { recursive: true });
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
  async function request(id: string, trackId = ownerId, target: CreationRequest['target'] = defaultTarget): Promise<CreationRequest> {
    const comparison = await compare(id), context = comparison.variantAutomationPointEditContext!;
    return { action: 'add-automation-lane', ...frame(id), expectedComparison: comparison.comparisonCapture,
      expectedAutomationLaneCreation: context ?? {} as CreationRequest['expectedAutomationLaneCreation'],
      expectedTrack: structuredClone(context.tracks.find(track => track.id === trackId)!), target: structuredClone(target) };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantAutomationLaneCreationDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantAutomationLaneCreationDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantAutomationLaneCreationRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantAutomationLaneCreationRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }

  function preserved(before: AIMuseProject, after: AIMuseProject, trackId: string, target: CreationRequest['target']): string {
    for (const key of ['name', 'lyrics', 'settings', 'trackOrder', 'devices', 'clips', 'takeLanes', 'compSegments', 'sends', 'sidechains', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'assets', 'provenance', 'sfxDeliverables'] as const) expect(after[key], key).toEqual(before[key]);
    const ids = Object.keys(after.automationLanes).filter(id => !Object.hasOwn(before.automationLanes, id)); expect(ids).toHaveLength(1); const laneId = ids[0], lane = after.automationLanes[laneId];
    expect(lane).toMatchObject({ id: laneId, trackId, target, armed: false, visible: true, points: {}, pointOrder: [], revision: 0, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
    expect(after.automationLanes).toEqual({ ...before.automationLanes, [laneId]: lane }); const tracks = structuredClone(before.tracks); tracks[trackId].automationLaneIds.push(laneId); expect(after.tracks).toEqual(tracks); return laneId;
  }
  it('[389 baseline] admits one strict captured empty automation lane without caller identity or flags', async () => {
    const id = await prepared(), value = await request(id); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action', 'expectedProject', 'expectedVariant', 'expectedComparison', 'expectedAutomationLaneCreation', 'expectedTrack', 'target'].sort());
  });
  it('[389 baseline] captures detached owner and target originals and returns fresh creation packets', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, ownerId, defaultTarget), before = structuredClone(captured);
    const first = producerFunction()(captured, project, variant), second = producerFunction()(captured, project, variant);
    expect(first).not.toBe(second); expect(first.expectedTrack).not.toBe(second.expectedTrack); expect(first.expectedAutomationLaneCreation).not.toBe(second.expectedAutomationLaneCreation); expect(first.target).not.toBe(second.target);
    first.expectedTrack.name = 'Changed caller copy'; first.expectedAutomationLaneCreation.lanes[0].points[0].value = 99; first.target.kind = 'device';
    expect(captured).toEqual(before); expect(second.expectedTrack).toEqual(before.track); expect(second.target).toEqual(before.target); expect(review.comparison.variantAutomationPointEditContext).toEqual(before.context);
  });
  it.each(['track pan', 'track gain', 'device', 'nested track', 'master'] as const)('creates one %s lane with HUMAN server identity and exact owner membership/history', async kind => {
    const id = await prepared(), before = (await projects.getBranch(id))!, trackId = kind === 'track gain' || kind === 'master' ? masterId : kind === 'nested track' ? Object.values(before.tracks).find(row => row.kind === 'audio')!.id : ownerId;
    const target: CreationRequest['target'] = kind === 'device' ? { kind: 'device', deviceId, parameterId: 'revision' } : { kind: 'track', parameter: kind === 'track gain' || kind === 'nested track' ? 'gainDb' : 'pan' }, value = await request(id, trackId, target);
    const service = projects as unknown as { applyBranchUnlocked: (variantId: string, transaction: ProjectTransaction, actor: unknown, observation: unknown) => Promise<unknown> }, applied = vi.spyOn(service, 'applyBranchUnlocked');
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!, newId = preserved(before, after, trackId, target);
    const transaction = applied.mock.calls[0][1]; expect(transaction.actor).toEqual(HUMAN_ACTOR); expect(transaction.operations).toHaveLength(1); expect(transaction.operations[0]).toMatchObject({ kind: 'automation.lane.add', lane: { id: newId, trackId, target, armed: false, visible: true, points: {}, pointOrder: [], createdBy: HUMAN_ACTOR.id, revision: 0 } });
    if (kind === 'device') expect(transaction.operations[0]).toHaveProperty('expectedDeviceRevision', value.expectedAutomationLaneCreation.devices.find(row => row.id === deviceId)!.revision); else expect(transaction.operations[0]).not.toHaveProperty('expectedDeviceRevision');
    expect(main().automationLanes).toEqual(before.automationLanes); expect(main().tracks).toEqual(before.tracks); expect(await readFile(sourceFile, 'utf8')).toBe('Retained input bytes remain exact.');
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.automationLanes).toEqual(before.automationLanes); expect((await projects.getBranch(id))!.tracks).toEqual(before.tracks);
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect((await projects.getBranch(id))!.automationLanes).toEqual(after.automationLanes); expect((await projects.getBranch(id))!.tracks).toEqual(after.tracks);
  });
  it.each(['audio', 'midi', 'aux'] as const)('creates a lane on an eligible %s owner', async kind => {
    const track = createTrack(kind, 'Explicit owner', ''); track.routing.outputTrackId = masterId; changeStoredMain(project => { project.tracks[track.id] = track; project.trackOrder.push(track.id); });
    const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(id, track.id); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, track.id, value.target);
  });
  it('creates the first empty lane without synthesizing points or a target value', async () => {
    changeStoredMain(project => { project.automationLanes = {}; for (const track of Object.values(project.tracks)) track.automationLaneIds = []; });
    const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(id); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, ownerId, value.target);
  });
  it.each(['track', 'device', 'reordered track'] as const)('refuses an already declared %s owner/target pair', async kind => {
    const id = await prepared(), value = await request(id), target = kind === 'device' ? { kind: 'device', deviceId, parameterId: 'gain' } : kind === 'reordered track' ? { parameter: 'gainDb', kind: 'track' } : { kind: 'track', parameter: 'gainDb' }; await refuse({ ...value, target }, id);
  });
  it('refuses a folder owner without dispatching a canonical transaction', async () => {
    const id = await prepared(), folder = Object.values((await projects.getBranch(id))!.tracks).find(track => track.kind === 'folder')!; await refuse(await request(id, folder.id), id);
  });
  it.each([false, true])('model refuses a duplicate target irrespective of property order %s', async reversed => {
    const id = await prepared(), { project, variant, review } = await local(id), target = reversed ? { parameter: 'gainDb' as const, kind: 'track' as const } : { kind: 'track' as const, parameter: 'gainDb' as const };
    expect(() => captureFunction()(review, project, variant, ownerId, target)).toThrow(/without an existing lane/);
  });
  const invalidTargets: unknown[] = [
    { kind: 'track', parameter: 'mute' }, { kind: 'device', deviceId: 'absent', parameterId: 'gain' }, { kind: 'device', deviceId: '', parameterId: 'gain' },
    { kind: 'device', deviceId: 'placeholder', parameterId: '' }, { kind: 'track', parameter: 'pan', armed: true }, { kind: 'device', deviceId: 'placeholder', parameterId: 'gain', value: .5 },
    { kind: 'send', parameter: 'pan' }, { kind: 'track', parameter: 'pan', id: 'caller-target' },
  ];
  it.each(invalidTargets)('refuses unsupported or extra target authority %j', async target => { const id = await prepared(); await refuse({ ...await request(id), target }, id); });
  it('refuses caller authority', async () => {
    const id = await prepared();
    const keys = ['actor', 'operations', 'projectId', 'label', 'lane'] as const;
    const extras = Object.fromEntries(keys.map(key => [key, key === 'operations' ? [] : key === 'lane' ? { id: 'caller-lane', armed: true, visible: false, points: {} } : 'caller-authority']));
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
  it.each(['not automatable', 'undeclared parameter', 'different owner', 'unlisted device'] as const)('refuses recorded target with %s', async mode => {
    const id = await prepared(), value = await request(id, ownerId, { kind: 'device', deviceId, parameterId: 'revision' }), branch = privateBranch(id);
    if (mode === 'not automatable') branch.current.devices[deviceId].parameters.revision.automatable = false;
    else if (mode === 'undeclared parameter') delete branch.current.devices[deviceId].parameters.revision;
    else if (mode === 'different owner') branch.current.devices[deviceId].trackId = masterId;
    else branch.current.tracks[ownerId].deviceIds = [];
    await refuse(value, id);
  });
  it.each(['context', 'owner', 'unavailable target', 'project name', 'variant name'] as const)('producer refuses altered captured %s', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, ownerId, defaultTarget);
    if (mode === 'context') captured.context.lanes[0].points[0].value = 99;
    else if (mode === 'owner') captured.track.name += ' changed';
    else if (mode === 'unavailable target') captured.target = { kind: 'device', deviceId: 'absent', parameterId: 'gain' };
    else if (mode === 'project name') captured.projectName += ' changed'; else captured.variantName += ' changed';
    expect(() => producerFunction()(captured, project, variant)).toThrow();
  });
  it.each(['missing point order', 'missing creator', 'duplicate track', 'incomplete membership'] as const)('refuses incomplete %s captured originals', async mode => {
    const id = await prepared(), value = await request(id); if (mode === 'missing point order') value.expectedAutomationLaneCreation.lanes[0].pointOrder.pop();
    else if (mode === 'missing creator') delete (value.expectedTrack as Partial<CreationRequest['expectedTrack']>).createdBy;
    else if (mode === 'duplicate track') value.expectedAutomationLaneCreation.tracks.push(structuredClone(value.expectedTrack));
    else value.expectedAutomationLaneCreation.tracks.find(track => track.id === ownerId)!.automationLaneIds.pop();
    await refuse(value, id);
  });
  it.each(['branch point', 'Main'] as const)('aborts prepared candidate after late %s drift', async mode => {
    const id = await prepared(), value = await request(id), writesBefore = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, beforeMain = structuredClone(main()), beforeBranch = (await projects.getBranch(id))!, bytesBefore = await snapshotBytes();
    audio.prepareProject.mockImplementationOnce(async () => { if (mode === 'Main') changeStoredMain(project => { project.lyrics += ' late drift'; }); else { const entry = privateBranch(id), next = structuredClone(entry.current); next.automationLanes[laneId].points[targetId].value = 99; entry.current = next; } });
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(writes.mock.calls).toHaveLength(writesBefore + 1); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);
    expect(writes.mock.calls[writesBefore][0]).toContain(join(root, 'checkpoints')); const bytesAfter = await snapshotBytes(); for (const [path, sha] of Object.entries(bytesBefore)) expect(bytesAfter[path]).toBe(sha);
    expect(main().variants).toEqual(beforeMain.variants); expect(main().assets).toEqual(beforeMain.assets); expect(main().tracks).toEqual(beforeMain.tracks); expect(main().automationLanes).toEqual(beforeMain.automationLanes);
    const afterBranch = (await projects.getBranch(id))!; expect(afterBranch.tracks).toEqual(beforeBranch.tracks); if (mode === 'Main') expect(afterBranch.automationLanes).toEqual(beforeBranch.automationLanes); else expect(afterBranch.automationLanes[laneId].points[targetId].value).toBe(99);
    expect(Object.keys((await projects.getBranch(id))!.automationLanes)).toEqual(Object.keys(value.expectedAutomationLaneCreation.lanes.reduce<Record<string, true>>((map, lane) => { map[lane.id] = true; return map; }, {})));
  });
  it.each(['owner identity', 'device identity'] as const)('refuses missing %s binding', async mode => {
    const id = await prepared(), value = await request(id); if (mode === 'owner identity') value.expectedTrack.id = 'absent'; else value.target = { kind: 'device', deviceId: 'absent', parameterId: 'revision' }; await refuse(value, id);
  });
  it('a successful creation cannot create a duplicate target on the next fresh comparison', async () => {
    const id = await prepared(), value = await request(id); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); await refuse(await request(id), id);
    const { project, variant, review } = await local(id); expect(() => captureFunction()(review, project, variant, ownerId, defaultTarget)).toThrow(/without an existing lane/);
  });
});
