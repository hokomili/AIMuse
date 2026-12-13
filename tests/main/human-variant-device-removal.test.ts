import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedKeys } from '../fixtures/variant-request';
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

type RemovalRequest = Extract<HumanVariantRequest, { action: 'delete-device' }>;
describe('trusted captured variant recorded device removal with complete cascade originals', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, ownerId: string, laneId: string, deviceLaneId: string, deviceId: string, targetId: string, devicePointId: string, routeId: string, peerRouteId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-10T12:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_DEVICE_REMOVAL_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-device-removal-')); await mkdir(root, { recursive: true });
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
    routeId = createId('sidechain'); peerRouteId = createId('sidechain');
    project.sidechains[routeId] = { ...entity(routeId), revision: 3, createdBy: 'recorded-route-creator', updatedBy: 'recorded-route-editor', sourceTrackId: child.id, destinationDeviceId: deviceId, busIndex: 1, enabled: false };
    project.sidechains[peerRouteId] = { ...entity(peerRouteId), sourceTrackId: master.id, destinationDeviceId: peerDeviceId, busIndex: 0, enabled: true };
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
  async function request(id: string, targetDeviceId = deviceId): Promise<RemovalRequest> {
    const comparison = await compare(id), fallback = comparison.variantDeviceBypassEditContext!, context = comparison.variantDeviceRemovalContext
      ?? { ...fallback, lanes: comparison.variantAutomationPointEditContext!.lanes, sidechains: Object.values(privateBranch(id).current.sidechains) };
    return { action: 'delete-device', ...frame(id), expectedComparison: comparison.comparisonCapture,
      expectedDeviceRemoval: context, expectedDevice: structuredClone(context.devices.find(device => device.id === targetDeviceId)!) };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantDeviceRemovalDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantDeviceRemovalDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantDeviceRemovalRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantDeviceRemovalRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }




  function preserved(before: AIMuseProject, after: AIMuseProject, targetDeviceId = deviceId) {
    for (const key of ['name', 'lyrics', 'settings', 'trackOrder', 'clips', 'takeLanes', 'compSegments', 'sends', 'tempoEvents', 'tempoOrder', 'timeSignatureEvents', 'timeSignatureOrder', 'markers', 'markerOrder', 'sections', 'sectionOrder', 'assets', 'provenance', 'sfxDeliverables'] as const) expect(after[key], key).toEqual(before[key]);
    const devices = structuredClone(before.devices), tracks = structuredClone(before.tracks), lanes = structuredClone(before.automationLanes), routes = structuredClone(before.sidechains), original = devices[targetDeviceId];
    delete devices[targetDeviceId]; tracks[original.trackId].deviceIds = tracks[original.trackId].deviceIds.filter(id => id !== targetDeviceId);
    for (const lane of Object.values(before.automationLanes)) if (lane.target.kind === 'device' && lane.target.deviceId === targetDeviceId) { delete lanes[lane.id]; tracks[lane.trackId].automationLaneIds = tracks[lane.trackId].automationLaneIds.filter(id => id !== lane.id); }
    for (const route of Object.values(before.sidechains)) if (route.destinationDeviceId === targetDeviceId) delete routes[route.id];
    expect(after.devices).toEqual(devices); expect(after.tracks).toEqual(tracks); expect(after.automationLanes).toEqual(lanes); expect(after.sidechains).toEqual(routes);
  }
  it('[403 baseline] admits only exact device and complete saved cascade originals', async () => {
    const id = await prepared(), value = await request(id); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedDeviceRemoval','expectedDevice'].sort());
  });
  it('[403 baseline] captures detached full device, automation and sidechain originals and returns fresh packets', async () => {
    const id = await prepared(), { project, variant, review } = await local(id), captured = captureFunction()(review, project, variant, deviceId), before = structuredClone(captured), a = producerFunction()(captured, project, variant), b = producerFunction()(captured, project, variant);
    expect(captured.context).toEqual(review.comparison.variantDeviceRemovalContext); expect(captured.context.lanes).toHaveLength(3); expect(captured.context.sidechains).toHaveLength(2);
    for (const key of ['expectedDeviceRemoval','expectedDevice','expectedProject','expectedVariant','expectedComparison'] as const) expect(a[key]).not.toBe(b[key]);
    a.expectedDeviceRemoval.lanes[0].points[0].value = 13; a.expectedDeviceRemoval.sidechains[0].enabled = true; a.expectedDevice.parameters.gain.value = 0;
    review.comparison.variantDeviceRemovalContext!.sidechains[0].busIndex = 3; expect(captured).toEqual(before); expect(b.expectedDeviceRemoval).toEqual(before.context); expect(b.expectedDevice).toEqual(before.device);
  });
  it('removes the device and all targeted lanes/routes through one HUMAN operation with exact cascade Undo/Redo and retained media', async () => {
    changeStoredMain(project => {
      const child = Object.values(project.tracks).find(track => track.kind === 'audio')!, lane = createId('lane'), point = createId('point'), route = createId('sidechain');
      project.automationLanes[lane] = { ...entity(lane), trackId: child.id, target: { kind: 'device', deviceId, parameterId: 'revision' }, armed: true, visible: true, points: { [point]: { ...entity(point), tick: 123, value: 2, curve: 'hold' } }, pointOrder: [point] }; child.automationLaneIds.unshift(lane);
      project.sidechains[route] = { ...entity(route), sourceTrackId: masterId, destinationDeviceId: deviceId, busIndex: 2, enabled: true };
    });
    const id = await prepared(), before = (await projects.getBranch(id))!, mainBefore = structuredClone(main()), bytes = await snapshotBytes(), value = await request(id);
    const dispatcher = projects as unknown as { applyBranchUnlocked: (variantId: string, transaction: ProjectTransaction, actor: typeof HUMAN_ACTOR, observation: RemovalRequest) => Promise<unknown> }, applied = vi.spyOn(dispatcher, 'applyBranchUnlocked');
    vi.advanceTimersByTime(1000); expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); const after = (await projects.getBranch(id))!; preserved(before, after);
    expect(applied).toHaveBeenCalledTimes(1); const [appliedId, tx, actor, observed] = applied.mock.calls[0]; expect(appliedId).toBe(id); expect(actor).toEqual(HUMAN_ACTOR); expect(tx.actor).toEqual(HUMAN_ACTOR); expect(tx.clientOperationId).toMatch(/^human-variant-device-removal_/);
    expect(tx.operations).toEqual([{ kind: 'device.delete', deviceId, expectedRevision: before.devices[deviceId].revision }]); expect(observed).toEqual(value);
    for (const field of ['tracks','devices','automationLanes','sidechains','lyrics','settings'] as const) expect(main()[field]).toEqual(mainBefore[field]);
    const snapshotId = main().variants[id].snapshotAssetId!, addedAssets = Object.keys(main().assets).filter(key => !Object.hasOwn(mainBefore.assets,key)); expect(addedAssets).toEqual([snapshotId]); expect(main().assets).toEqual({ ...mainBefore.assets, [snapshotId]: main().assets[snapshotId] }); expect(main().assets[snapshotId]).toMatchObject({ kind: 'checkpoint', mimeType: 'application/vnd.aimuse.branch+json' });
    for (const [path,sha] of Object.entries(bytes)) expect((await snapshotBytes())[path]).toBe(sha);
    await projects.undo(projectId); const restored = (await projects.getBranch(id))!; for (const field of ['devices','tracks','automationLanes','sidechains','assets'] as const) expect(restored[field]).toEqual(before[field]);
    await projects.redo(projectId); const redone = (await projects.getBranch(id))!; for (const field of ['devices','tracks','automationLanes','sidechains','assets'] as const) expect(redone[field]).toEqual(after[field]);
  });
  it.each(['vst3','clap','missing'] as const)('removes saved %s device without opening plugin/state data or changing unrelated references', async format => {
    changeStoredMain(p => { const d = p.devices[deviceId]; d.format = format; delete d.builtinKind; d.pluginId = 'saved-plugin'; d.pluginVersion = '1.2'; d.pluginHash = 'recorded-hash'; d.degraded = true; });
    const id = await prepared(), before = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } }); preserved(before,(await projects.getBranch(id))!);
  });
  it.each(['audio','aux','master'] as const)('removes a saved device on %s owner and preserves other owners', async kind => {
    changeStoredMain(p => { const old=p.tracks[ownerId], target=kind==='master'?p.tracks[masterId]:Object.values(p.tracks).find(t=>t.kind===kind)??createTrack(kind,'Removal owner',''); if (!p.tracks[target.id]) { p.tracks[target.id]=target; p.trackOrder.push(target.id); target.routing.outputTrackId=masterId; }
      old.deviceIds=old.deviceIds.filter(id=>id!==deviceId); target.deviceIds.push(deviceId); p.devices[deviceId].trackId=target.id;
      old.automationLaneIds=old.automationLaneIds.filter(id=>id!==deviceLaneId); target.automationLaneIds.push(deviceLaneId); p.automationLanes[deviceLaneId].trackId=target.id; });
    const id=await prepared(), before=(await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it.each(['folder','midi'] as const)('refuses captured device on %s owner without writing',async kind=>{
    const id=await prepared(), branch=privateBranch(id), p=structuredClone(branch.current); p.tracks[ownerId].kind=kind; branch.current=p; await refuse(await request(id),id);const l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId)).toThrow();
  });
  it.each(['only-chain-member','empty-parameters','no-dependent-records'] as const)('removes %s without deleting its owner or retained media',async mode=>{
    changeStoredMain(p=>{
      if(mode==='only-chain-member'){for(const peer of p.tracks[ownerId].deviceIds.filter(id=>id!==deviceId)){delete p.devices[peer];for(const route of Object.values(p.sidechains))if(route.destinationDeviceId===peer)delete p.sidechains[route.id];}p.tracks[ownerId].deviceIds=[deviceId];}
      if(mode==='empty-parameters')p.devices[deviceId].parameters={};
      if(mode==='no-dependent-records'){delete p.automationLanes[deviceLaneId];p.tracks[ownerId].automationLaneIds=p.tracks[ownerId].automationLaneIds.filter(id=>id!==deviceLaneId);delete p.sidechains[routeId];}
    });const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it('rejects every undeclared request key before effects', async () => {
    const id = await prepared();
    const packet = withRejectedKeys(await request(id), {
      actor: 'caller', operations: [], transaction: 'caller', trackId: 'caller', deviceId: 'caller', index: 'caller',
    });
    await refuse(packet, id);
  });
  it.each(['lanes','sidechains','device-creator','point-order','route-creator','unknown-route-field'] as const)('refuses incomplete %s originals',async mode=>{
    const id=await prepared(),raw=structuredClone(await request(id)) as unknown as {expectedDeviceRemoval: Record<string,unknown>;expectedDevice: Record<string,unknown>};
    const context=raw.expectedDeviceRemoval as unknown as common.HumanVariantDeviceRemovalContext;
    if(mode==='lanes')delete raw.expectedDeviceRemoval.lanes;if(mode==='sidechains')delete raw.expectedDeviceRemoval.sidechains;if(mode==='device-creator')delete raw.expectedDevice.createdBy;
    if(mode==='point-order')context.lanes[0].pointOrder.pop();if(mode==='route-creator')delete (context.sidechains[0] as unknown as Record<string,unknown>).createdBy;
    if(mode==='unknown-route-field')(context.sidechains[0] as unknown as Record<string,unknown>).operations=[];
    expect(common.HumanVariantRequestSchema.safeParse(raw).success).toBe(false);await refuse(raw,id);
  });
  it.each(['device-parameter','device-state','device-creation','owner-order','owner-lane-order','point-value','point-creation','lane-flags','new-dependent-lane','sidechain-enabled','sidechain-bus','sidechain-creator','source-owner','peer-device'] as const)('rejects same-frame %s drift before any write or engine preparation',async mode=>{
    const id=await prepared(),value=await request(id),branch=privateBranch(id),p=structuredClone(branch.current),d=p.devices[deviceId],lane=p.automationLanes[deviceLaneId],route=p.sidechains[routeId];
    if(mode==='device-parameter')d.parameters.gain.name+=' changed';if(mode==='device-state')d.presetName+=' changed';if(mode==='device-creation')d.createdBy='changed-creator';
    if(mode==='owner-order')p.tracks[ownerId].deviceIds.reverse();if(mode==='owner-lane-order')p.tracks[ownerId].automationLaneIds.reverse();if(mode==='point-value')lane.points[devicePointId].value=-1;
    if(mode==='point-creation')lane.points[devicePointId].createdAt='2026-10-09T10:00:00.000Z';if(mode==='lane-flags')lane.armed=!lane.armed;
    if(mode==='new-dependent-lane'){const other=structuredClone(lane);other.id=createId('lane');p.automationLanes[other.id]=other;p.tracks[ownerId].automationLaneIds.push(other.id);}
    if(mode==='sidechain-enabled')route.enabled=!route.enabled;if(mode==='sidechain-bus')route.busIndex++;if(mode==='sidechain-creator')route.createdBy='changed-route';
    if(mode==='source-owner')p.tracks[route.sourceTrackId].createdBy='changed-source';if(mode==='peer-device')p.devices[p.tracks[ownerId].deviceIds.find(id=>id!==deviceId)!].vendor='changed-peer';
    branch.current=p;await refuse(value,id);
  });
  it.each(['device','point','sidechain','owner','project-name','variant-name'] as const)('rejects altered captured %s before producing a removal request',async mode=>{
    const id=await prepared(),l=await local(id),c=captureFunction()(l.review,l.project,l.variant,deviceId),calls=journal.appendTransaction.mock.calls.length;
    if(mode==='device')c.device.presetName='altered';if(mode==='point')c.context.lanes[0].points[0].value=10;if(mode==='sidechain')c.context.sidechains[0].busIndex++;if(mode==='owner')c.context.tracks[0].name+=' altered';
    if(mode==='project-name')c.projectName='another project';if(mode==='variant-name')c.variantName='another variant';
    expect(()=>producerFunction()(c,l.project,l.variant)).toThrow();expect(journal.appendTransaction.mock.calls).toHaveLength(calls);
  });
  it.each(['lane-point-key','sidechain-key','lane-membership','dangling-route'] as const)('omits comparison removal context for invalid %s membership',async mode=>{
    const id=await prepared(),value=await request(id),branch=privateBranch(id),p=structuredClone(branch.current);
    if(mode==='lane-point-key')p.automationLanes[deviceLaneId].points[devicePointId].id='wrong-point';
    if(mode==='sidechain-key')p.sidechains[routeId].id='wrong-route';
    if(mode==='lane-membership')p.tracks[ownerId].automationLaneIds=p.tracks[ownerId].automationLaneIds.filter(id=>id!==deviceLaneId);
    if(mode==='dangling-route')p.sidechains[routeId].sourceTrackId='missing-owner';
    branch.current=p;expect((await compare(id)).variantDeviceRemovalContext).toBeUndefined();await refuse(value,id);
  });
  it('captures every record beyond one hundred and deletes only the selected device cascade',async()=>{
    changeStoredMain(p=>{
      const d=p.devices[deviceId];for(let n=0;n<104;n++){const id=createId('device');p.devices[id]={...structuredClone(d),id};p.tracks[ownerId].deviceIds.push(id);}
      for(let n=0;n<135;n++)d.parameters['parameter_'+n]={...d.parameters.gain,id:'parameter_'+n};
      const lane=p.automationLanes[deviceLaneId];for(let n=0;n<108;n++){const id=createId('point');lane.points[id]={...entity(id),tick:400+n,value:-2,curve:'linear'};lane.pointOrder.push(id);}
      for(let n=0;n<104;n++){const id=createId('sidechain');p.sidechains[id]={...structuredClone(p.sidechains[routeId]),id};}
    });
    const id=await prepared(),before=(await projects.getBranch(id))!,v=await request(id);expect(v.expectedDeviceRemoval.devices).toHaveLength(106);expect(Object.keys(v.expectedDevice.parameters)).toHaveLength(137);expect(v.expectedDeviceRemoval.lanes.find(l=>l.id===deviceLaneId)!.points).toHaveLength(109);expect(v.expectedDeviceRemoval.sidechains).toHaveLength(106);
    expect(await projects.manageHumanVariants(v)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it.each(['main','branch'] as const)('rejects late %s drift after candidate preparation without installing its removal',async scope=>{
    const id=await prepared(),v=await request(id),before=(await projects.getBranch(id))!,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length;
    audio.prepareProject.mockImplementationOnce(async()=>{
      if(scope==='main')changeStoredMain(p=>{p.name+=' drift';});
      else {const branch=privateBranch(id),p=structuredClone(branch.current);p.sidechains[routeId].enabled=!p.sidechains[routeId].enabled;branch.current=p;}
      return undefined;
    });
    expect(await projects.manageHumanVariants(v)).toMatchObject({kind:'edit',result:{status:'conflict'}});
    expect((await projects.getBranch(id))!.devices).toEqual(before.devices);expect((await projects.getBranch(id))!.automationLanes).toEqual(before.automationLanes);
    expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);
  });
  it('serializes duplicate captured removals so exactly one commits',async()=>{
    const id=await prepared(),v=await request(id),before=(await projects.getBranch(id))!,a=await Promise.all([projects.manageHumanVariants(v),projects.manageHumanVariants(structuredClone(v))]);
    expect(a.filter(r=>r.kind==='edit'&&r.result.status==='committed')).toHaveLength(1);expect(a.filter(r=>r.kind==='edit'&&r.result.status==='conflict')).toHaveLength(1);preserved(before,(await projects.getBranch(id))!);
  });
  it.each(['project','variant'] as const)('refuses changed %s creation identity',async scope=>{
    const id=await prepared(),v=await request(id);changeStoredMain(p=>{if(scope==='project')p.createdAt='2026-10-09T08:00:00.000Z';else p.variants[id].createdAt='2026-10-09T08:00:00.000Z';});await refuse(v,id);
  });
  it('refuses stale capture after discard without removing saved branch records',async()=>{
    const id=await prepared(),v=await request(id);await projects.manageHumanVariants({action:'discard',...frame(id)});await refuse(v,id);
  });
});
