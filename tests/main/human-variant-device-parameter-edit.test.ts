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

type ParameterEditRequest = Extract<HumanVariantRequest, { action: 'edit-device-parameter' }>;
describe('trusted captured variant recorded device parameter editing', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, ownerId: string, laneId: string, deviceLaneId: string, deviceId: string, targetId: string, devicePointId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  const defaultValue = -3.123456789012345;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-10T12:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_DEVICE_PARAMETER_EDIT_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-device-parameter-edit-')); await mkdir(root, { recursive: true });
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
    const peerDeviceId = createId('device'); project.devices[peerDeviceId] = { ...structuredClone(project.devices[deviceId]), id: peerDeviceId, name: 'Retained peer device' }; owner.deviceIds.unshift(peerDeviceId);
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
    const stateBytes = await readFile(sourceFile), stateAssetId = createId('asset'); project.assets[stateAssetId] = { ...entity(stateAssetId), kind: 'plugin-state', name: 'Recorded state bytes', mimeType: 'application/octet-stream', sha256: createHash('sha256').update(stateBytes).digest('hex'), byteLength: stateBytes.length, storage: 'linked', externalPath: sourceFile };
    project.devices[deviceId].stateAssetId = stateAssetId; project.devices[deviceId].presetName = 'Literal saved preset <img src=x>'; project.devices[deviceId].vendor = 'Recorded vendor'; project.devices[deviceId].latencySamples = 32;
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
  const prepared = async () => (await projects.createBranch(projectId, 'Recorded device proposal', HUMAN_ACTOR)).variantId;
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  async function request(id: string, targetDeviceId = deviceId, value: number = defaultValue, parameterId = 'gain'): Promise<ParameterEditRequest> {
    const comparison = await compare(id), context = comparison.variantDeviceBypassEditContext!, device = context.devices.find(row => row.id === targetDeviceId)!;
    return { action: 'edit-device-parameter', ...frame(id), expectedComparison: comparison.comparisonCapture,
      expectedDeviceParameterEdit: context, expectedDevice: structuredClone(device), expectedParameter: Object.hasOwn(device.parameters, parameterId) ? structuredClone(device.parameters[parameterId]) : undefined as unknown as ParameterEditRequest['expectedParameter'], value };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantDeviceParameterEditDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantDeviceParameterEditDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantDeviceParameterEditRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantDeviceParameterEditRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }



  function preserved(before: AIMuseProject, after: AIMuseProject, targetDeviceId: string, value: number, parameterId = 'gain') {
    for (const key of ['name', 'lyrics', 'settings', 'tracks', 'trackOrder', 'automationLanes', 'clips', 'takeLanes', 'compSegments', 'sends', 'sidechains', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'assets', 'provenance', 'sfxDeliverables'] as const) expect(after[key], key).toEqual(before[key]);
    const original = before.devices[targetDeviceId], device = after.devices[targetDeviceId]; expect(device).toEqual({ ...original, parameters: { ...original.parameters, [parameterId]: { ...original.parameters[parameterId], value } }, revision: original.revision + 1, updatedAt: nowIso(), updatedBy: HUMAN_ACTOR.id });
    expect(after.devices).toEqual({ ...before.devices, [targetDeviceId]: device });
  }
  it('[399 baseline] admits only complete recorded originals, exact own parameter and finite scalar', async () => {
    const id = await prepared(), value = await request(id); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action', 'expectedProject', 'expectedVariant', 'expectedComparison', 'expectedDeviceParameterEdit', 'expectedDevice', 'expectedParameter', 'value'].sort());
  });
  it('[399 baseline] detaches full records and exact own parameter in fresh strict value packets', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, deviceId, 'gain'), before = structuredClone(captured), first = producerFunction()(captured, project, variant, defaultValue), second = producerFunction()(captured, project, variant, defaultValue);
    expect(first).not.toBe(second); expect(first.expectedDevice).not.toBe(second.expectedDevice); expect(first.expectedDeviceParameterEdit).not.toBe(second.expectedDeviceParameterEdit); expect(first.expectedProject).not.toBe(second.expectedProject); expect(first.expectedVariant).not.toBe(second.expectedVariant); expect(first.expectedComparison).not.toBe(second.expectedComparison); expect(first.expectedParameter).not.toBe(second.expectedParameter);
    first.expectedDevice.parameters.revision.value = 3; first.expectedDeviceParameterEdit.devices.find(device => device.id === deviceId)!.presetName = 'Caller copy'; first.expectedParameter.name = 'Caller parameter copy'; first.value = 0;
    expect(captured).toEqual(before); expect(second.expectedDevice).toEqual(before.device); expect(second.expectedParameter).toEqual(before.parameter); expect(second.value).toBe(defaultValue); expect(review.comparison.variantDeviceBypassEditContext).toEqual(before.context);
    review.comparison.variantDeviceBypassEditContext!.devices.find(device => device.id === deviceId)!.vendor = 'Changed review copy'; expect(captured).toEqual(before);
  });
  it.each([-120, 24, -3.123456789012345])('changes a bounded value %j through one HUMAN parameter operation and exact whole-device Undo/Redo', async value => {
    const id = await prepared(), beforeMain = structuredClone(main()), before = (await projects.getBranch(id))!, bytes = await snapshotBytes(), packet = await request(id, deviceId, value);
    const dispatcher = projects as unknown as { applyBranchUnlocked: (variantId: string, transaction: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: ParameterEditRequest) => Promise<unknown> }, applied = vi.spyOn(dispatcher, 'applyBranchUnlocked');
    vi.advanceTimersByTime(1000); expect(await projects.manageHumanVariants(packet)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, deviceId, value);
    expect(applied).toHaveBeenCalledTimes(1); const [appliedId, transaction, actor, observation] = applied.mock.calls[0]; expect(appliedId).toBe(id); expect(actor).toEqual(HUMAN_ACTOR); expect(transaction.actor).toEqual(HUMAN_ACTOR); expect(transaction.clientOperationId).toMatch(/^human-variant-device-parameter-edit_/);
    expect(transaction.operations).toEqual([{ kind: 'device.parameter.set', deviceId, parameterId: 'gain', value, expectedRevision: before.devices[deviceId].revision }]); expect(observation).toEqual(packet);
    for (const field of ['tracks', 'devices', 'automationLanes', 'lyrics', 'settings'] as const) expect(main()[field]).toEqual(beforeMain[field]); for (const [path, sha] of Object.entries(bytes)) expect((await snapshotBytes())[path]).toBe(sha);
    await projects.undo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(before.devices); expect((await projects.getBranch(id))!.tracks).toEqual(before.tracks); expect((await projects.getBranch(id))!.automationLanes).toEqual(before.automationLanes);
    await projects.redo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(after.devices); expect((await projects.getBranch(id))!.tracks).toEqual(after.tracks); expect((await projects.getBranch(id))!.automationLanes).toEqual(after.automationLanes);
  });
  it.each(['vst3', 'clap', 'missing'] as const)('changes a recorded %s device parameter while retaining plugin, state and descriptors', async format => {
    changeStoredMain(project => { const device = project.devices[deviceId]; device.format = format; delete device.builtinKind; device.pluginId = 'recorded-plugin-id'; device.pluginVersion = '2.7'; device.pluginHash = 'recorded-hash'; device.degraded = true; });
    const id = await prepared(), before = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, deviceId, defaultValue);
  });
  it.each(['nested', 'master', 'aux'] as const)('changes one existing %s owner device without changing chain or unrelated content', async mode => {
    const targetDeviceId = createId('device'); changeStoredMain(project => { let track = mode === 'master' ? project.tracks[masterId] : Object.values(project.tracks).find(row => row.kind === 'audio' && row.parentId)!;
      if (mode === 'aux') { track = createTrack('aux', 'Literal aux owner', ''); track.routing.outputTrackId = masterId; project.tracks[track.id] = track; project.trackOrder.push(track.id); }
      project.devices[targetDeviceId] = { ...structuredClone(project.devices[deviceId]), id: targetDeviceId, trackId: track.id }; track.deviceIds.push(targetDeviceId);
    });
    const id = await prepared(), before = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id, targetDeviceId))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, targetDeviceId, defaultValue);
  });
  it('refuses an empty-parameter recorded device without synthesizing descriptors', async () => {
    changeStoredMain(project => { project.devices[deviceId].format = 'missing'; delete project.devices[deviceId].builtinKind; project.devices[deviceId].parameters = {}; });
    const id = await prepared(), { project, variant, review } = await local(id); expect(() => captureFunction()(review, project, variant, deviceId, 'gain')).toThrow(); await refuse(await request(id), id);
  });
  it('captures every device and parameter beyond one hundred without truncation', async () => {
    changeStoredMain(project => { const device = project.devices[deviceId]; device.format = 'missing'; delete device.builtinKind; device.parameters = Object.fromEntries(Array.from({ length: 137 }, (_, n) => ['parameter_' + n, { id: 'parameter_' + n, name: 'Recorded parameter ' + n, value: 0, defaultValue: 0, min: -1, max: 1, automatable: n % 2 === 0 }]));
      for (let n = 0; n < 101; n++) { const id = createId('device'); project.devices[id] = { ...structuredClone(device), id, name: 'Retained recorded device ' + n }; project.tracks[ownerId].deviceIds.push(id); }
    });
    const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(id, deviceId, -.5, 'parameter_136'), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, deviceId, 'parameter_136');
    expect(value.expectedDeviceParameterEdit.devices).toHaveLength(Object.keys(before.devices).length); expect(Object.keys(captured.device.parameters)).toHaveLength(137); expect(captured.context.devices).toHaveLength(Object.keys(before.devices).length);
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, deviceId, -.5, 'parameter_136');
  });
  it.each([NaN, Infinity, -Infinity, '-3', null, undefined, { value: -3 }, [-3]])('refuses invalid parameter scalar %j before effects', async value => { const id = await prepared(); await refuse({ ...await request(id), value }, id); });
  it('refuses caller authority', async () => {
    const id = await prepared();
    const keys = ['actor', 'operations', 'projectId', 'label', 'changes', 'name', 'parameters', 'stateAssetId', 'trackId', 'latencySamples', 'bypassed', 'enableAutomation', 'parameterId'] as const;
    const extras = Object.fromEntries(keys.map(key => [key, key === 'operations' ? [] : 'caller-authority']));
    await refuse(withRejectedAuthority(await request(id), extras), id);
  });
  it('refuses unchanged original own parameter before preparation and snapshot writes', async () => { const id = await prepared(); await refuse(await request(id, deviceId, (await projects.getBranch(id))!.devices[deviceId].parameters.gain.value), id); });
  it('producer refuses unchanged original state without mutating capture or review', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, deviceId, 'gain'), before = structuredClone(captured); expect(() => producerFunction()(captured, project, variant, captured.parameter.value)).toThrow(); expect(captured).toEqual(before);
  });
  it.each(['device name', 'revision', 'creator', 'plugin identifier', 'plugin hash', 'state reference', 'latency', 'degraded', 'preset', 'parameter value', 'parameter name', 'parameter key', 'owner name', 'owner device order', 'owner parent', 'peer device', 'point', 'base', 'Main', 'linked asset metadata'] as const)('refuses same-frame %s drift without writes or preparation', async mode => {
    const id = await prepared(), value = await request(id), branch = privateBranch(id), device = branch.current.devices[deviceId];
    if (mode === 'Main') changeStoredMain(project => { project.lyrics += ' same-frame drift'; });
    else if (mode === 'base') branch.base.lyrics += ' same-frame drift';
    else if (mode === 'device name') device.name += ' drift';
    else if (mode === 'revision') device.revision++;
    else if (mode === 'creator') device.createdBy = 'different creator';
    else if (mode === 'plugin identifier') device.pluginId = 'different plugin';
    else if (mode === 'plugin hash') device.pluginHash = 'different hash';
    else if (mode === 'state reference') device.stateAssetId = 'different-state-id';
    else if (mode === 'latency') device.latencySamples++;
    else if (mode === 'degraded') device.degraded = !device.degraded;
    else if (mode === 'preset') device.presetName += ' drift';
    else if (mode === 'parameter value') device.parameters.gain.value = 12.75;
    else if (mode === 'parameter name') device.parameters.gain.name += ' drift';
    else if (mode === 'parameter key') { device.parameters.alias = device.parameters.revision; delete device.parameters.revision; }
    else if (mode === 'owner name') branch.current.tracks[ownerId].name += ' drift';
    else if (mode === 'owner device order') branch.current.tracks[ownerId].deviceIds.reverse();
    else if (mode === 'owner parent') branch.current.tracks[ownerId].parentId = masterId;
    else if (mode === 'peer device') Object.values(branch.current.devices).find(row => row.id !== deviceId)!.name += ' drift';
    else if (mode === 'point') branch.current.automationLanes[laneId].points[targetId].value = 12.75;
    else branch.current.assets[device.stateAssetId!].sha256 = 'a'.repeat(64);
    await refuse(value, id);
  });
  it.each(['context', 'device', 'parameter', 'project name', 'variant name'] as const)('producer refuses altered captured %s', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, deviceId, 'gain');
    if (mode === 'context') captured.context.devices.find(device => device.id === deviceId)!.parameters.gain.name += ' drift'; else if (mode === 'device') captured.device.latencySamples++; else if (mode === 'parameter') captured.parameter.name += ' drift'; else if (mode === 'project name') captured.projectName += ' drift'; else captured.variantName += ' drift';
    expect(() => producerFunction()(captured, project, variant, defaultValue)).toThrow();
  });
  it.each(['missing latency', 'duplicate owner', 'missing chain member', 'parameter key', 'empty devices'] as const)('refuses incomplete %s captured originals', async mode => {
    const id = await prepared(), value = await request(id);
    if (mode === 'missing latency') delete (value.expectedDevice as Partial<ParameterEditRequest['expectedDevice']>).latencySamples;
    else if (mode === 'duplicate owner') value.expectedDeviceParameterEdit.tracks.push(structuredClone(value.expectedDeviceParameterEdit.tracks[0]));
    else if (mode === 'missing chain member') value.expectedDeviceParameterEdit.tracks.find(track => track.id === ownerId)!.deviceIds.pop();
    else if (mode === 'parameter key') { const device = value.expectedDeviceParameterEdit.devices.find(device => device.id === deviceId)!; device.parameters.alias = device.parameters.revision; delete device.parameters.revision; }
    else value.expectedDeviceParameterEdit.devices = [];
    await refuse(value, id);
  });
  it.each(['device', 'parameter', 'Main', 'linked asset'] as const)('aborts prepared candidate after late %s drift', async mode => {
    const id = await prepared(), value = await request(id), writesBefore = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, beforeMain = structuredClone(main()), beforeBranch = (await projects.getBranch(id))!, bytesBefore = await snapshotBytes(); let expectedBranch = beforeBranch;
    audio.prepareProject.mockImplementationOnce(async () => { if (mode === 'Main') changeStoredMain(project => { project.lyrics += ' late drift'; }); else {
      const entry = privateBranch(id), next = structuredClone(entry.current); if (mode === 'device') next.devices[deviceId].presetName += ' late drift'; else if (mode === 'parameter') next.devices[deviceId].parameters.gain.name += ' late drift'; else next.assets[next.devices[deviceId].stateAssetId!].sha256 = 'a'.repeat(64); entry.current = next; expectedBranch = structuredClone(next);
    } });
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(writes.mock.calls).toHaveLength(writesBefore + 1); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1); expect(writes.mock.calls[writesBefore][0]).toContain(join(root, 'checkpoints'));
    const bytesAfter = await snapshotBytes(); for (const [path, sha] of Object.entries(bytesBefore)) expect(bytesAfter[path]).toBe(sha);
    expect(main().variants).toEqual(beforeMain.variants); expect(main().assets).toEqual(beforeMain.assets); expect(main().tracks).toEqual(beforeMain.tracks); expect(main().devices).toEqual(beforeMain.devices);
    const afterBranch = (await projects.getBranch(id))!; for (const field of ['devices', 'assets', 'tracks', 'automationLanes', 'clips', 'lyrics'] as const) expect(afterBranch[field]).toEqual(expectedBranch[field]);
    expect(afterBranch.devices[deviceId].parameters.gain.value).toBe(beforeBranch.devices[deviceId].parameters.gain.value); expect(afterBranch.devices[deviceId].bypassed).toBe(beforeBranch.devices[deviceId].bypassed);
  });
  it('refuses a missing device original without changing chain membership', async () => { const id = await prepared(), value = await request(id); value.expectedDevice.id = 'absent'; await refuse(value, id); });
  it.each(['project', 'variant'] as const)('producer refuses active %s creation identity changes', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, deviceId, 'gain'), next = structuredClone(project);
    if (mode === 'project') next.createdAt = '2030-01-01T00:00:00.000Z'; else next.variants[id].createdAt = '2030-01-01T00:00:00.000Z'; expect(() => producerFunction()(captured, next, next.variants[id], defaultValue)).toThrow();
  });
  it.each(['device key', 'owner key', 'duplicate chain', 'parameter key', 'missing master', 'cyclic owner'] as const)('collector refuses incomplete %s without mutating stored graph', async mode => {
    const project = structuredClone(main());
    if (mode === 'device key') { project.devices.alias = project.devices[deviceId]; delete project.devices[deviceId]; }
    else if (mode === 'owner key') { project.tracks.alias = project.tracks[ownerId]; delete project.tracks[ownerId]; }
    else if (mode === 'duplicate chain') project.tracks[ownerId].deviceIds.push(deviceId);
    else if (mode === 'parameter key') { const device = project.devices[deviceId]; device.parameters.alias = device.parameters.revision; delete device.parameters.revision; }
    else if (mode === 'missing master') delete project.tracks[masterId];
    else { const folder = Object.values(project.tracks).find(track => track.kind === 'folder')!; folder.parentId = folder.id; folder.childTrackIds.push(folder.id); }
    const before = structuredClone(project); expect(common.buildHumanVariantDeviceBypassEditContext(project)).toBeUndefined(); expect(project).toEqual(before);
  });
  it('edits the own revision-named parameter without confusing device revision or enabling automation', async () => {
    changeStoredMain(project => { project.devices[deviceId].parameters.revision.automatable = false; });
    const id = await prepared(), before = (await projects.getBranch(id))!, { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, deviceId, 'revision'), value = producerFunction()(captured, project, variant, 3);
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, deviceId, 3, 'revision'); expect((await projects.getBranch(id))!.devices[deviceId].parameters.revision.automatable).toBe(false);
  });
  it.each([-121,25])('refuses value %j outside recorded parameter bounds before effects', async value => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, deviceId, 'gain'); expect(() => producerFunction()(captured, project, variant, value)).toThrow(); await refuse(await request(id, deviceId, value), id);
  });
  it.each(['toString','absent'])('refuses inherited or absent %s parameter without materialization', async parameterId => {
    const id = await prepared(), { project, variant, review } = await local(id); expect(() => captureFunction()(review, project, variant, deviceId, parameterId)).toThrow(); await refuse(await request(id, deviceId, defaultValue, parameterId), id);
  });
  it.each(['waveform','oscillator2Waveform'])('edits existing discrete Synth %s without automation opt-in', async parameterId => {
    changeStoredMain(project => { const device = project.devices[deviceId]; device.builtinKind = 'subtractive-synth'; device.parameters[parameterId] = { id: parameterId, name: 'Recorded discrete selector', value: 0, defaultValue: 0, min: 0, max: 2, automatable: false }; });
    const id = await prepared(), before = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id, deviceId, 2, parameterId))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, deviceId, 2, parameterId);
  });
  it.each(['waveform','oscillator2Waveform'])('refuses fractional existing Synth %s before effects', async parameterId => {
    changeStoredMain(project => { const device = project.devices[deviceId]; device.builtinKind = 'subtractive-synth'; device.parameters[parameterId] = { id: parameterId, name: 'Recorded discrete selector', value: 0, defaultValue: 0, min: 0, max: 2, automatable: false }; });
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, deviceId, parameterId); expect(() => producerFunction()(captured, project, variant, .5)).toThrow(); await refuse(await request(id, deviceId, .5, parameterId), id);
  });
  it.each(['subtractive-synth','sampler','soundfont','drum-rack'] as const)('retains existing canonical %s bounds even with wider recorded descriptors', async builtinKind => {
    const parameterId = builtinKind === 'subtractive-synth' ? 'oscillator2Mix' : 'gain', value = builtinKind === 'subtractive-synth' ? 1.5 : 13;
    changeStoredMain(project => { const device = project.devices[deviceId]; device.builtinKind = builtinKind; if (builtinKind === 'soundfont') device.soundfont = { source: 'generaluser-gs-2.0.3', bank: 0, program: 0 }; if (builtinKind === 'drum-rack') device.drumRack = { pads: [] };
      if (builtinKind === 'subtractive-synth') device.parameters[parameterId] = { id: parameterId, name: 'Recorded oscillator mix', value: 0, defaultValue: 0, min: 0, max: 2, automatable: false };
    });
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, deviceId, parameterId); expect(() => producerFunction()(captured, project, variant, value)).toThrow(); await refuse(await request(id, deviceId, value, parameterId), id);
  });
  it('refuses a fixed recorded range without offering an editable parameter', async () => {
    changeStoredMain(project => { const p = project.devices[deviceId].parameters.gain; p.min = p.max = p.value = p.defaultValue = -2; });
    const id = await prepared(), { project, variant, review } = await local(id); expect(() => captureFunction()(review, project, variant, deviceId, 'gain')).toThrow(); await refuse(await request(id), id);
  });
  it('refuses an absent legacy Synth default without synthesizing its descriptor', async () => {
    changeStoredMain(project => { project.devices[deviceId].builtinKind = 'subtractive-synth'; });
    const id = await prepared(), { project, variant, review } = await local(id); expect(() => captureFunction()(review, project, variant, deviceId, 'waveform')).toThrow(); await refuse(await request(id, deviceId, 1, 'waveform'), id);
  });

});
