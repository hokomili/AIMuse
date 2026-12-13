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

type ChainMoveRequest = Extract<HumanVariantRequest, { action: 'move-device-chain' }>;
describe('trusted captured variant recorded device same-owner chain ordering', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, ownerId: string, laneId: string, deviceLaneId: string, deviceId: string, targetId: string, devicePointId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  const defaultIndex = 0;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-10T12:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_DEVICE_CHAIN_MOVE_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-device-chain-move-')); await mkdir(root, { recursive: true });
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
  async function request(id: string, targetDeviceId = deviceId, index: number = defaultIndex): Promise<ChainMoveRequest> {
    const comparison = await compare(id), fallback = comparison.variantAutomationPointEditContext!, context = comparison.variantDeviceBypassEditContext
      ?? { devices: Object.values(privateBranch(id).current.devices), tracks: fallback.tracks, trackOrder: fallback.trackOrder, masterId: fallback.masterId };
    return { action: 'move-device-chain', ...frame(id), expectedComparison: comparison.comparisonCapture,
      expectedDeviceChainMove: context, expectedDevice: structuredClone(context.devices.find(device => device.id === targetDeviceId)!), index };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantDeviceChainMoveDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantDeviceChainMoveDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantDeviceChainMoveRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantDeviceChainMoveRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }



  function preserved(before: AIMuseProject, after: AIMuseProject, targetDeviceId: string, index: number) {
    for (const key of ['name', 'lyrics', 'settings', 'trackOrder', 'automationLanes', 'clips', 'takeLanes', 'compSegments', 'sends', 'sidechains', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'assets', 'provenance', 'sfxDeliverables'] as const) expect(after[key], key).toEqual(before[key]);
    const original = before.devices[targetDeviceId], device = after.devices[targetDeviceId], owner = before.tracks[original.trackId], chain = owner.deviceIds.filter(id => id !== targetDeviceId); chain.splice(index, 0, targetDeviceId);
    expect(after.tracks).toEqual({ ...before.tracks, [owner.id]: { ...owner, deviceIds: chain } });
    expect(device).toEqual({ ...original, revision: original.revision + 1, updatedAt: nowIso(), updatedBy: HUMAN_ACTOR.id });
    expect(after.devices).toEqual({ ...before.devices, [targetDeviceId]: device });
  }
  it('[401 baseline] admits only complete recorded originals and final chain index', async () => {
    const id = await prepared(), value = await request(id); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action', 'expectedProject', 'expectedVariant', 'expectedComparison', 'expectedDeviceChainMove', 'expectedDevice', 'index'].sort());
  });
  it('[401 baseline] detaches full recorded devices and returns fresh strict same-owner move packets', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, deviceId), before = structuredClone(captured), first = producerFunction()(captured, project, variant, defaultIndex), second = producerFunction()(captured, project, variant, defaultIndex);
    expect(first).not.toBe(second); expect(first.expectedDevice).not.toBe(second.expectedDevice); expect(first.expectedDeviceChainMove).not.toBe(second.expectedDeviceChainMove); expect(first.expectedProject).not.toBe(second.expectedProject); expect(first.expectedVariant).not.toBe(second.expectedVariant); expect(first.expectedComparison).not.toBe(second.expectedComparison);
    first.expectedDevice.parameters.revision.value = 3; first.expectedDeviceChainMove.devices.find(device => device.id === deviceId)!.presetName = 'Caller copy'; first.index = captured.index;
    expect(captured).toEqual(before); expect(second.expectedDevice).toEqual(before.device); expect(second.index).toBe(defaultIndex); expect(captured.index).toBe(captured.context.tracks.find(track => track.id === captured.device.trackId)!.deviceIds.indexOf(deviceId)); expect(review.comparison.variantDeviceBypassEditContext).toEqual(before.context);
    review.comparison.variantDeviceBypassEditContext!.devices.find(device => device.id === deviceId)!.vendor = 'Changed review copy'; expect(captured).toEqual(before);
  });
  it.each(['first', 'middle', 'last'] as const)('moves to the %s final chain position through one HUMAN operation and exact device-chain Undo/Redo', async mode => {
    changeStoredMain(project => { const owner = project.tracks[ownerId], original = project.devices[deviceId];
      for (let n = 0; n < 2; n++) { const id = createId('device'); project.devices[id] = { ...structuredClone(original), id, name: 'Retained extra chain peer ' + n }; owner.deviceIds.push(id); }
      const chain = owner.deviceIds.filter(id => id !== deviceId); chain.splice(mode === 'middle' ? 0 : 1, 0, deviceId); owner.deviceIds = chain; original.bypassed = mode === 'last';
    });
    const id = await prepared(), beforeMain = structuredClone(main()), before = (await projects.getBranch(id))!, bytes = await snapshotBytes(), index = mode === 'first' ? 0 : mode === 'last' ? before.tracks[ownerId].deviceIds.length - 1 : Math.floor(before.tracks[ownerId].deviceIds.length / 2), value = await request(id, deviceId, index);
    const dispatcher = projects as unknown as { applyBranchUnlocked: (variantId: string, transaction: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: ChainMoveRequest) => Promise<unknown> }, applied = vi.spyOn(dispatcher, 'applyBranchUnlocked');
    vi.advanceTimersByTime(1000); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, deviceId, index);
    expect(applied).toHaveBeenCalledTimes(1); const [appliedId, transaction, actor, observation] = applied.mock.calls[0]; expect(appliedId).toBe(id); expect(actor).toEqual(HUMAN_ACTOR); expect(transaction.actor).toEqual(HUMAN_ACTOR); expect(transaction.clientOperationId).toMatch(/^human-variant-device-chain-move_/);
    expect(transaction.operations).toEqual([{ kind: 'device.move', deviceId, trackId: ownerId, index, expectedRevision: before.devices[deviceId].revision, expectedDestinationOrder: [...before.tracks[ownerId].deviceIds] }]); expect(observation).toEqual(value);
    for (const field of ['tracks', 'devices', 'automationLanes', 'lyrics', 'settings'] as const) expect(main()[field]).toEqual(beforeMain[field]); for (const [path, sha] of Object.entries(bytes)) expect((await snapshotBytes())[path]).toBe(sha);
    await projects.undo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(before.devices); expect((await projects.getBranch(id))!.tracks).toEqual(before.tracks); expect((await projects.getBranch(id))!.automationLanes).toEqual(before.automationLanes);
    await projects.redo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(after.devices); expect((await projects.getBranch(id))!.tracks).toEqual(after.tracks); expect((await projects.getBranch(id))!.automationLanes).toEqual(after.automationLanes);
  });
  it.each(['vst3', 'clap', 'missing'] as const)('reorders recorded %s device while retaining plugin, state and parameter descriptors', async format => {
    changeStoredMain(project => { const device = project.devices[deviceId]; device.format = format; delete device.builtinKind; device.pluginId = 'recorded-plugin-id'; device.pluginVersion = '2.7'; device.pluginHash = 'recorded-hash'; device.degraded = true; });
    const id = await prepared(), before = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, deviceId, defaultIndex);
  });
  it.each(['nested', 'master', 'aux'] as const)('reorders one existing %s owner device without changing ownership or unrelated content', async mode => {
    const targetDeviceId = createId('device'); changeStoredMain(project => { let track = mode === 'master' ? project.tracks[masterId] : Object.values(project.tracks).find(row => row.kind === 'audio' && row.parentId)!;
      if (mode === 'aux') { track = createTrack('aux', 'Literal aux owner', ''); track.routing.outputTrackId = masterId; project.tracks[track.id] = track; project.trackOrder.push(track.id); }
      const peerId = createId('device'); project.devices[peerId] = { ...structuredClone(project.devices[deviceId]), id: peerId, trackId: track.id }; track.deviceIds.push(peerId);
      project.devices[targetDeviceId] = { ...structuredClone(project.devices[deviceId]), id: targetDeviceId, trackId: track.id }; track.deviceIds.push(targetDeviceId);
    });
    const id = await prepared(), before = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id, targetDeviceId))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, targetDeviceId, defaultIndex);
  });
  it('reorders an empty-parameter recorded device without synthesizing parameters', async () => {
    changeStoredMain(project => { project.devices[deviceId].format = 'missing'; delete project.devices[deviceId].builtinKind; project.devices[deviceId].parameters = {}; });
    const id = await prepared(), before = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, deviceId, defaultIndex);
  });
  it('captures every device and parameter beyond one hundred without truncation', async () => {
    changeStoredMain(project => { const device = project.devices[deviceId]; device.format = 'missing'; delete device.builtinKind; device.parameters = Object.fromEntries(Array.from({ length: 137 }, (_, n) => ['parameter_' + n, { id: 'parameter_' + n, name: 'Recorded parameter ' + n, value: 0, defaultValue: 0, min: -1, max: 1, automatable: n % 2 === 0 }]));
      for (let n = 0; n < 101; n++) { const id = createId('device'); project.devices[id] = { ...structuredClone(device), id, name: 'Retained recorded device ' + n }; project.tracks[ownerId].deviceIds.push(id); }
    });
    const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(id), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, deviceId);
    expect(value.expectedDeviceChainMove.devices).toHaveLength(Object.keys(before.devices).length); expect(Object.keys(captured.device.parameters)).toHaveLength(137); expect(captured.context.devices).toHaveLength(Object.keys(before.devices).length);
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before, (await projects.getBranch(id))!, deviceId, defaultIndex);
  });
  it.each([{ label: 'negative', index: -1 }, { label: 'fractional', index: .5 }, { label: 'NaN', index: NaN }, { label: 'Infinity', index: Infinity }, { label: '-Infinity', index: -Infinity }, { label: 'string', index: '0' }, { label: 'null', index: null }, { label: 'undefined', index: undefined }, { label: 'object', index: { index: 0 } }, { label: 'array', index: [0] }])('refuses invalid chain index $label before effects', async ({ index }) => { const id = await prepared(); await refuse({ ...await request(id), index }, id); });
  it('refuses caller authority', async () => {
    const id = await prepared();
    const keys = ['actor', 'operations', 'projectId', 'label', 'changes', 'name', 'parameters', 'stateAssetId', 'trackId', 'latencySamples', 'bypassed', 'deviceId', 'ownerId', 'expectedDestinationOrder'] as const;
    const extras = Object.fromEntries(keys.map(key => [key, key === 'operations' ? [] : 'caller-authority']));
    await refuse(withRejectedAuthority(await request(id), extras), id);
  });
  it('refuses unchanged original device position before preparation and snapshot writes', async () => { const id = await prepared(); await refuse(await request(id, deviceId, (await projects.getBranch(id))!.tracks[ownerId].deviceIds.indexOf(deviceId)), id); });
  it('producer refuses unchanged original state without mutating capture or review', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, deviceId), before = structuredClone(captured); expect(() => producerFunction()(captured, project, variant, captured.index)).toThrow(); expect(captured).toEqual(before);
  });
  it.each(['device name', 'revision', 'device creation', 'owner revision', 'owner kind', 'creator', 'plugin identifier', 'plugin hash', 'state reference', 'latency', 'degraded', 'preset', 'parameter value', 'parameter name', 'parameter key', 'owner name', 'owner device order', 'owner parent', 'peer device', 'point', 'base', 'Main', 'linked asset metadata'] as const)('refuses same-frame %s drift without writes or preparation', async mode => {
    const id = await prepared(), value = await request(id), branch = privateBranch(id), device = branch.current.devices[deviceId];
    if (mode === 'Main') changeStoredMain(project => { project.lyrics += ' same-frame drift'; });
    else if (mode === 'base') branch.base.lyrics += ' same-frame drift';
    else if (mode === 'device name') device.name += ' drift';
    else if (mode === 'revision') device.revision++;
    else if (mode === 'device creation') device.createdAt = '2026-10-09T01:02:03.000Z';
    else if (mode === 'owner revision') branch.current.tracks[ownerId].revision++;
    else if (mode === 'owner kind') branch.current.tracks[ownerId].kind = 'audio';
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
  it.each(['context', 'device', 'original index', 'project name', 'variant name'] as const)('producer refuses altered captured %s', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, deviceId);
    if (mode === 'context') captured.context.devices.find(device => device.id === deviceId)!.parameters.gain.name += ' drift'; else if (mode === 'device') captured.device.latencySamples++; else if (mode === 'original index') captured.index = 0; else if (mode === 'project name') captured.projectName += ' drift'; else captured.variantName += ' drift';
    expect(() => producerFunction()(captured, project, variant, defaultIndex)).toThrow();
  });
  it.each(['missing latency', 'duplicate owner', 'missing chain member', 'parameter key', 'empty devices'] as const)('refuses incomplete %s captured originals', async mode => {
    const id = await prepared(), value = await request(id);
    if (mode === 'missing latency') delete (value.expectedDevice as Partial<ChainMoveRequest['expectedDevice']>).latencySamples;
    else if (mode === 'duplicate owner') value.expectedDeviceChainMove.tracks.push(structuredClone(value.expectedDeviceChainMove.tracks[0]));
    else if (mode === 'missing chain member') value.expectedDeviceChainMove.tracks.find(track => track.id === ownerId)!.deviceIds.pop();
    else if (mode === 'parameter key') { const device = value.expectedDeviceChainMove.devices.find(device => device.id === deviceId)!; device.parameters.alias = device.parameters.revision; delete device.parameters.revision; }
    else value.expectedDeviceChainMove.devices = [];
    await refuse(value, id);
  });
  it.each(['device parameter', 'owner chain', 'Main'] as const)('rechecks queued %s state before dispatch', async mode => {
    const id = await prepared(), value = await request(id), gate = projects as unknown as { mutateProject: <T>(key: string, action: () => Promise<T>) => Promise<T> }; let release!: () => void, entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; }), held = gate.mutateProject('branch:' + id, async () => { entered(); await new Promise<void>(resolve => { release = resolve; }); }); await started;
    const pending = projects.manageHumanVariants(value); if (mode === 'Main') changeStoredMain(project => { project.lyrics += ' queued drift'; }); else if (mode === 'owner chain') privateBranch(id).current.tracks[ownerId].deviceIds.reverse(); else privateBranch(id).current.devices[deviceId].parameters.gain.name += ' queued drift'; const before = await projects.getBranch(id), calls = journal.appendTransaction.mock.calls.length; release(); await held;
    expect(await pending).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(await projects.getBranch(id)).toEqual(before); expect(journal.appendTransaction.mock.calls).toHaveLength(calls);
  });
  it.each(['device', 'parameter', 'owner chain', 'peer device', 'Main', 'linked asset'] as const)('aborts prepared candidate after late %s drift', async mode => {
    const id = await prepared(), value = await request(id), writesBefore = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, beforeMain = structuredClone(main()), beforeBranch = (await projects.getBranch(id))!, bytesBefore = await snapshotBytes(); let expectedBranch = beforeBranch;
    audio.prepareProject.mockImplementationOnce(async () => { if (mode === 'Main') changeStoredMain(project => { project.lyrics += ' late drift'; }); else {
      const entry = privateBranch(id), next = structuredClone(entry.current); if (mode === 'device') next.devices[deviceId].presetName += ' late drift'; else if (mode === 'parameter') next.devices[deviceId].parameters.gain.name += ' late drift'; else if (mode === 'owner chain') next.tracks[ownerId].deviceIds.reverse(); else if (mode === 'peer device') Object.values(next.devices).find(device => device.id !== deviceId)!.name += ' late drift'; else next.assets[next.devices[deviceId].stateAssetId!].sha256 = 'a'.repeat(64); entry.current = next; expectedBranch = structuredClone(next);
    } });
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(writes.mock.calls).toHaveLength(writesBefore + 1); expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1); expect(writes.mock.calls[writesBefore][0]).toContain(join(root, 'checkpoints'));
    const bytesAfter = await snapshotBytes(); for (const [path, sha] of Object.entries(bytesBefore)) expect(bytesAfter[path]).toBe(sha);
    expect(main().variants).toEqual(beforeMain.variants); expect(main().assets).toEqual(beforeMain.assets); expect(main().tracks).toEqual(beforeMain.tracks); expect(main().devices).toEqual(beforeMain.devices);
    const afterBranch = (await projects.getBranch(id))!; for (const field of ['devices', 'assets', 'tracks', 'automationLanes', 'clips', 'lyrics'] as const) expect(afterBranch[field]).toEqual(expectedBranch[field]);
    expect(afterBranch.devices[deviceId].bypassed).toBe(beforeBranch.devices[deviceId].bypassed);
  });
  it('refuses a missing device original without changing chain membership', async () => { const id = await prepared(), value = await request(id); value.expectedDevice.id = 'absent'; await refuse(value, id); });
  it.each(['project', 'variant'] as const)('producer refuses active %s creation identity changes', async mode => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, deviceId), next = structuredClone(project);
    if (mode === 'project') next.createdAt = '2030-01-01T00:00:00.000Z'; else next.variants[id].createdAt = '2030-01-01T00:00:00.000Z'; expect(() => producerFunction()(captured, next, next.variants[id], defaultIndex)).toThrow();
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

  it('refuses a single-device owner chain without offering a changed position', async () => {
    changeStoredMain(project => { for (const id of project.tracks[ownerId].deviceIds) if (id !== deviceId) delete project.devices[id]; project.tracks[ownerId].deviceIds = [deviceId]; });
    const id = await prepared(), { project, variant, review } = await local(id); expect(() => captureFunction()(review, project, variant, deviceId)).toThrow(); await refuse(await request(id), id);
  });
  it.each(['folder', 'midi'] as const)('refuses a %s owner chain before effects', async kind => {
    const id = await prepared(); privateBranch(id).current.tracks[ownerId].kind = kind; const { project, variant, review } = await local(id);
    expect(() => captureFunction()(review, project, variant, deviceId)).toThrow(); await refuse(await request(id), id);
  });
  it('refuses final position beyond the exact captured owner chain without clamping', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, deviceId), index = captured.context.tracks.find(track => track.id === ownerId)!.deviceIds.length;
    expect(() => producerFunction()(captured, project, variant, index)).toThrow(); await refuse(await request(id, deviceId, index), id);
  });
  it.each(['soundfont', 'sampler', 'drum-rack'] as const)('reorders stored %s settings without replacing config, enabling automation or loading references', async builtinKind => {
    changeStoredMain(project => { const device = project.devices[deviceId]; device.builtinKind = builtinKind; device.parameters.gain.automatable = false; device.degraded = true; device.bypassed = true;
      if (builtinKind === 'soundfont') device.soundfont = { source: 'generaluser-gs-2.0.3', bank: 128, program: 7 };
      else if (builtinKind === 'sampler') { const assetId = createId('asset'); project.assets[assetId] = { ...structuredClone(project.assets[device.stateAssetId!]), id: assetId, kind: 'audio', name: 'Retained sampler fixture source', sampleRate: 48000, channels: 1, durationSamples: 400 }; device.sampler = { assetId, rootNote: 60, sourceStartSample: 17, sourceDurationSamples: 200, reverse: true, loopEnabled: false, loopCrossfadeSamples: 7, keyZones: [] }; }
      else device.drumRack = { pads: [] };
    });
    const id = await prepared(), before = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after, deviceId, defaultIndex);
    await projects.undo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(before.devices); expect((await projects.getBranch(id))!.tracks).toEqual(before.tracks);
    await projects.redo(projectId); expect((await projects.getBranch(id))!.devices).toEqual(after.devices); expect((await projects.getBranch(id))!.tracks).toEqual(after.tracks);
  });
});
