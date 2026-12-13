import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject, type ProjectTransaction } from '@aimuse/core';
import { builtinDeviceDefaults } from '../../src/common/builtin-device-defaults';
import * as common from '../../src/common/human-variants';
import type { HumanVariantRequest, HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type OwnerMoveRequest = Extract<HumanVariantRequest, { action: 'move-device-owner' }>;
describe('trusted captured variant recorded device owner movement with complete retained originals', () => {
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
    evidenceRoot = process.env.AIMUSE_VARIANT_DEVICE_OWNER_MOVE_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-device-owner-move-')); await mkdir(root, { recursive: true });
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
  async function request(id: string, targetDeviceId = deviceId, destinationOwnerId = masterId, index = 0): Promise<OwnerMoveRequest> {
    const comparison = await compare(id), context = comparison.variantDeviceRemovalContext;
    if (!context) throw new Error('Expected complete recorded-device dependency context.');
    const device = context.devices.find(row => row.id === targetDeviceId)!, source = context.tracks.find(row => row.id === device.trackId)!, destination = context.tracks.find(row => row.id === destinationOwnerId)!;
    return { action: 'move-device-owner', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedDeviceOwnerMove: structuredClone(context), expectedDevice: structuredClone(device),
      expectedSourceOwner: structuredClone(source), expectedDestinationOwner: structuredClone(destination), index };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantDeviceOwnerMoveDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantDeviceOwnerMoveDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantDeviceOwnerMoveRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantDeviceOwnerMoveRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }




  function seedDestination(project: AIMuseProject, destinationId = masterId, count = 3) {
    const destination = project.tracks[destinationId];
    for (let position = 0; position < count; position++) {
      const id = createId('device'); project.devices[id] = { ...structuredClone(project.devices[deviceId]), ...entity(id), id, trackId: destinationId, name: 'Destination member ' + position }; destination.deviceIds.push(id);
    }
  }
  function changeBranch(id: string, change: (project: AIMuseProject) => void) {
    const branch = privateBranch(id), graph = structuredClone(branch.current); change(graph); branch.current = graph;
  }
  function preserved(before: AIMuseProject, after: AIMuseProject, destinationId = masterId, index = 0, targetDeviceId = deviceId) {
    for (const key of ['name','lyrics','settings','trackOrder','clips','takeLanes','compSegments','sends','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables','automationLanes','sidechains'] as const) expect(after[key],key).toEqual(before[key]);
    const devices = structuredClone(before.devices), tracks = structuredClone(before.tracks), original = devices[targetDeviceId], sourceId = original.trackId;
    tracks[sourceId].deviceIds = tracks[sourceId].deviceIds.filter(id => id !== targetDeviceId); tracks[destinationId].deviceIds.splice(index,0,targetDeviceId);
    original.trackId = destinationId; original.revision++; original.updatedAt = nowIso(); original.updatedBy = HUMAN_ACTOR.id;
    expect(after.devices).toEqual(devices); expect(after.tracks).toEqual(tracks);
  }

  it('[407 baseline] admits only exact device, both owners and complete retained dependency originals', async () => {
    const id = await prepared(), value = await request(id); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedDeviceOwnerMove','expectedDevice','expectedSourceOwner','expectedDestinationOwner','index'].sort());
  });
  it('[407 baseline] captures detached complete originals and emits independent bounded destination packets', async () => {
    const id = await prepared(), {project,variant,review} = await local(id), captured = captureFunction()(review,project,variant,deviceId,masterId), before = structuredClone(captured), a = producerFunction()(captured,project,variant,0), b = producerFunction()(captured,project,variant,0);
    expect(captured.context).toEqual(review.comparison.variantDeviceRemovalContext);expect(captured.context.lanes).toHaveLength(3);expect(captured.context.sidechains).toHaveLength(2);
    expect(captured.sourceOwner.id).toBe(ownerId);expect(captured.destinationOwner.id).toBe(masterId);
    for(const key of ['expectedDeviceOwnerMove','expectedDevice','expectedSourceOwner','expectedDestinationOwner','expectedProject','expectedVariant','expectedComparison'] as const)expect(a[key]).not.toBe(b[key]);
    a.expectedDeviceOwnerMove.lanes[0].points[0].value=13;a.expectedDeviceOwnerMove.sidechains[0].enabled=true;a.expectedDevice.parameters.gain.value=0;a.expectedSourceOwner.deviceIds.reverse();a.expectedDestinationOwner.name='changed';
    review.comparison.variantDeviceRemovalContext!.sidechains[0].busIndex=3;expect(captured).toEqual(before);expect(b.expectedDeviceOwnerMove).toEqual(before.context);expect(b.expectedDevice).toEqual(before.device);
  });
  it('moves only the device and two chain memberships through one HUMAN operation with exact history and retained bytes', async () => {
    changeStoredMain(project=>{seedDestination(project);const child=Object.values(project.tracks).find(track=>track.kind==='audio')!, lane=createId('lane'),point=createId('point');
      project.automationLanes[lane]={...entity(lane),trackId:child.id,target:{kind:'device',deviceId,parameterId:'revision'},armed:true,visible:true,points:{[point]:{...entity(point),tick:123,value:2,curve:'hold'}},pointOrder:[point]};child.automationLaneIds.unshift(lane);
      project.devices[deviceId].createdBy='stored-device-creator';project.devices[deviceId].updatedBy='stored-device-editor';project.devices[deviceId].updatedAt='2026-09-02T03:00:00.000Z';project.devices[deviceId].revision=7;
    });
    const id=await prepared(),before=(await projects.getBranch(id))!,mainBefore=structuredClone(main()),bytes=await snapshotBytes(),value=await request(id,deviceId,masterId,1);
    const dispatcher=projects as unknown as {applyBranchUnlocked:(variantId:string,transaction:ProjectTransaction,actor:typeof HUMAN_ACTOR,observation:OwnerMoveRequest)=>Promise<unknown>},applied=vi.spyOn(dispatcher,'applyBranchUnlocked');
    vi.advanceTimersByTime(1000);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after,masterId,1);
    expect(applied).toHaveBeenCalledTimes(1);const [appliedId,tx,actor,observed]=applied.mock.calls[0];expect(appliedId).toBe(id);expect(actor).toEqual(HUMAN_ACTOR);expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.clientOperationId).toMatch(/^human-variant-device-owner-move_/);
    expect(tx.operations).toEqual([{kind:'device.move',deviceId,trackId:masterId,index:1,expectedRevision:before.devices[deviceId].revision,expectedDestinationOrder:[...before.tracks[masterId].deviceIds]}]);expect(observed).toEqual(value);
    for(const field of ['tracks','devices','automationLanes','sidechains','lyrics','settings'] as const)expect(main()[field]).toEqual(mainBefore[field]);
    const snapshotId=main().variants[id].snapshotAssetId!,addedAssets=Object.keys(main().assets).filter(key=>!Object.hasOwn(mainBefore.assets,key));expect(addedAssets).toEqual([snapshotId]);expect(main().assets).toEqual({...mainBefore.assets,[snapshotId]:main().assets[snapshotId]});expect(main().assets[snapshotId]).toMatchObject({kind:'checkpoint',mimeType:'application/vnd.aimuse.branch+json'});
    for(const [path,sha] of Object.entries(bytes))expect((await snapshotBytes())[path]).toBe(sha);
    await projects.undo(projectId);const restored=(await projects.getBranch(id))!;for(const field of ['devices','tracks','automationLanes','sidechains','assets'] as const)expect(restored[field]).toEqual(before[field]);
    await projects.redo(projectId);const redone=(await projects.getBranch(id))!;for(const field of ['devices','tracks','automationLanes','sidechains','assets'] as const)expect(redone[field]).toEqual(after[field]);
  });
  for(const index of [0,1,3])it('uses exact final destination position '+index+' while preserving all other order',async()=>{
    changeStoredMain(project=>seedDestination(project));const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id,deviceId,masterId,index))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,masterId,index);
  });
  for(const kind of ['audio','instrument','aux','master'] as const)it('moves from a recorded '+kind+' owner',async()=>{
    let destinationId=masterId;changeStoredMain(project=>{
      if(kind==='master'){const original=project.tracks[ownerId],ids=[...original.deviceIds];original.deviceIds=[];for(const device of ids){project.devices[device].trackId=masterId;project.tracks[masterId].deviceIds.push(device);}destinationId=ownerId;}
      else project.tracks[ownerId].kind=kind;
    });const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id,deviceId,destinationId,0))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,destinationId,0);
  });
  for(const kind of ['audio','instrument','aux','master'] as const)it('moves into a captured '+kind+' destination owner',async()=>{
    let destinationId=masterId;changeStoredMain(project=>{if(kind!=='master'){const child=Object.values(project.tracks).find(track=>track.kind==='audio')!;child.kind=kind;destinationId=child.id;}seedDestination(project,destinationId,2);});
    const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id,deviceId,destinationId,2))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,destinationId,2);
  });
  for(const format of common.HumanVariantDeviceOriginalSchema.shape.format.options)it('preserves the complete recorded '+format+' descriptor and bypass state',async()=>{
    changeStoredMain(project=>{const device=project.devices[deviceId];device.format=format;if(format!=='builtin'){delete device.builtinKind;device.pluginId='recorded.plugin';device.pluginVersion='2.3.4';device.pluginHash='stored-plugin-hash';}device.bypassed=true;device.degraded=true;});
    const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  for(const kind of ['soundfont','sampler','drum-rack','subtractive-synth'] as const)it('moves a saved '+kind+' instrument without changing other active instrument bypass states',async()=>{
    changeStoredMain(project=>{Object.assign(project.devices[deviceId],builtinDeviceDefaults(kind));seedDestination(project,masterId,1);delete project.devices[project.tracks[masterId].deviceIds[0]].soundfont;Object.assign(project.devices[project.tracks[masterId].deviceIds[0]],builtinDeviceDefaults('subtractive-synth'));});
    const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it('supports a last source member and empty destination without changing owner metadata or automation ownership',async()=>{
    changeStoredMain(project=>{const peer=project.tracks[ownerId].deviceIds.find(id=>id!==deviceId)!;project.devices[peer].trackId=masterId;project.tracks[masterId].deviceIds=[peer];project.tracks[ownerId].deviceIds=[deviceId];});
    const destinationId=Object.values(main().tracks).find(track=>track.kind==='audio')!.id,id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id,deviceId,destinationId,0))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,destinationId);
    expect((await projects.getBranch(id))!.tracks[ownerId].deviceIds).toEqual([]);expect((await projects.getBranch(id))!.tracks[ownerId].automationLaneIds).toEqual(before.tracks[ownerId].automationLaneIds);
  });
  it('captures every saved device, parameter, point and route beyond one hundred without slicing',async()=>{
    changeStoredMain(project=>{seedDestination(project,masterId,103);for(let n=0;n<137;n++){const key='complete_parameter_'+n;project.devices[deviceId].parameters[key]={id:key,name:key,value:.25,defaultValue:0,min:0,max:1,automatable:true};}
      for(let n=0;n<107;n++){const id=createId('point');project.automationLanes[deviceLaneId].points[id]={...entity(id),tick:1000+n,value:.25,curve:'linear'};project.automationLanes[deviceLaneId].pointOrder.push(id);}
      for(let n=0;n<103;n++){const id=createId('sidechain');project.sidechains[id]={...structuredClone(project.sidechains[routeId]),...entity(id),id};}
    });const id=await prepared(),{project,variant,review}=await local(id),captured=captureFunction()(review,project,variant,deviceId,masterId),value=producerFunction()(captured,project,variant,103);
    expect(captured.context.devices).toHaveLength(105);expect(Object.keys(captured.device.parameters)).toHaveLength(139);expect(captured.context.lanes.find(lane=>lane.id===deviceLaneId)!.points).toHaveLength(108);expect(captured.context.sidechains).toHaveLength(105);
    const before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,masterId,103);
  });

  it('rejects every caller-only authority key before effects', async () => {
    const id = await prepared();
    const keys = ['actor', 'transaction', 'operations', 'device', 'changes', 'stateAssetId'];
    const extras = Object.fromEntries(keys.map(field => [field, field==='actor'?{kind:'ai',id:'fixture-ai'}:field==='operations'?[{kind:'device.delete',deviceId}]:field==='stateAssetId'?'caller-state':{bypassed:true}]));
    const packet = withRejectedAuthority(await request(id), extras);
    await refuse(packet, id);
  });
  for(const [label,index] of [['negative',-1],['fractional',.5],['NaN',NaN],['positive infinity',Infinity],['negative infinity',-Infinity],['schema maximum exceeded',100000],['null',null],['string','0']] as const)it('rejects '+label+' destination index before effects',async()=>{
    const id=await prepared(),value=await request(id);await refuse({...value,index},id);
  });
  it('rejects a schema-valid index beyond the complete destination chain',async()=>{
    const id=await prepared(),value=await request(id);value.index=1;expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);
  });
  for(const kind of ['folder','midi'] as const)it('rejects a captured '+kind+' destination owner',async()=>{
    let destinationId=masterId;changeStoredMain(project=>{const child=Object.values(project.tracks).find(track=>track.kind==='audio')!;child.kind=kind;destinationId=child.id;});
    const id=await prepared(),value=await request(id,deviceId,destinationId,0);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);
    const {project,variant,review}=await local(id),capture=captureFunction();expect(()=>capture(review,project,variant,deviceId,destinationId)).toThrow();
  });
  it('rejects the same source and destination owner instead of silently reordering',async()=>{
    const id=await prepared(),value=await request(id,deviceId,ownerId,0);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);
    const {project,variant,review}=await local(id),capture=captureFunction();expect(()=>capture(review,project,variant,deviceId,ownerId)).toThrow();
  });
  for(const subject of ['device','source owner','destination owner'] as const)it('rejects an absent captured '+subject+' identity',async()=>{
    const id=await prepared(),value=await request(id);if(subject==='device')value.expectedDevice.id='absent-device';else if(subject==='source owner')value.expectedSourceOwner.id='absent-source';else value.expectedDestinationOwner.id='absent-destination';await refuse(value,id);
  });
  for(const subject of ['device descriptor','source owner metadata','source chain','destination owner metadata','destination chain'] as const)it('rejects altered expected '+subject+' records',async()=>{
    changeStoredMain(project=>seedDestination(project));const id=await prepared(),value=await request(id);
    if(subject==='device descriptor')value.expectedDevice.parameters.gain.unit='caller unit';else if(subject==='source owner metadata')value.expectedSourceOwner.createdBy='caller-source';else if(subject==='source chain')value.expectedSourceOwner.deviceIds.reverse();else if(subject==='destination owner metadata')value.expectedDestinationOwner.updatedBy='caller-destination';else value.expectedDestinationOwner.deviceIds.reverse();await refuse(value,id);
  });
  for(const change of ['device creator','recorded parameter','saved state reference','source chain','destination chain','source owner creator','destination owner creator','root order','master identity','point value','point order','route value','route membership'] as const)it('rejects complete captured '+change+' drift before effects',async()=>{
    changeStoredMain(project=>seedDestination(project));const id=await prepared(),value=await request(id);
    changeBranch(id,graph=>{
      if(change==='device creator')graph.devices[deviceId].createdBy='changed-device-creator';
      else if(change==='recorded parameter')graph.devices[deviceId].parameters.gain.defaultValue=1;
      else if(change==='saved state reference')graph.devices[deviceId].presetName='changed saved preset';
      else if(change==='source chain')graph.tracks[ownerId].deviceIds.reverse();
      else if(change==='destination chain')graph.tracks[masterId].deviceIds.reverse();
      else if(change==='source owner creator')graph.tracks[ownerId].createdBy='changed-source-creator';
      else if(change==='destination owner creator')graph.tracks[masterId].createdBy='changed-destination-creator';
      else if(change==='root order')graph.trackOrder.reverse();
      else if(change==='master identity')graph.tracks[masterId].createdAt='2026-09-02T03:00:00.000Z';
      else if(change==='point value')graph.automationLanes[deviceLaneId].points[devicePointId].value=-3;
      else if(change==='point order')graph.automationLanes[laneId].pointOrder.reverse();
      else if(change==='route value')graph.sidechains[routeId].busIndex=2;
      else delete graph.sidechains[peerRouteId];
    });await refuse(value,id);
  });
  for(const field of ['device creator','owner membership','point creator','route creator'] as const)it('refuses incomplete '+field+' comparison originals',async()=>{
    const id=await prepared(),value=await request(id);changeBranch(id,graph=>{
      if(field==='device creator')delete(graph.devices[deviceId] as Partial<(typeof graph.devices)[string]>).createdBy;
      else if(field==='owner membership')graph.tracks[ownerId].deviceIds=graph.tracks[ownerId].deviceIds.filter(key=>key!==deviceId);
      else if(field==='point creator')delete(graph.automationLanes[deviceLaneId].points[devicePointId] as Partial<(typeof graph.automationLanes)[string]['points'][string]>).createdBy;
      else delete(graph.sidechains[routeId] as Partial<(typeof graph.sidechains)[string]>).createdBy;
    });await refuse(value,id);const {project,variant,review}=await local(id),capture=captureFunction();expect(()=>capture(review,project,variant,deviceId,masterId)).toThrow();
  });
  for(const frameField of ['project revision','variant revision','project creation','variant creation','snapshot reference','opaque comparison'] as const)it('refuses stale '+frameField+' observations before effects',async()=>{
    const id=await prepared(),value=await request(id);
    if(frameField==='project revision')value.expectedProject.revision++;else if(frameField==='variant revision')value.expectedVariant.revision++;else if(frameField==='project creation')value.expectedProject.createdAt='2026-09-02T03:00:00.000Z';else if(frameField==='variant creation')value.expectedVariant.createdAt='2026-09-02T03:00:00.000Z';else if(frameField==='snapshot reference')value.expectedVariant.snapshotAssetId='absent-snapshot';else value.expectedComparison.stateSha256='0'.repeat(64);await refuse(value,id);
  });
  it('refuses discarded proposal status without deleting retained snapshots',async()=>{
    const id=await prepared(),value=await request(id);expect(await projects.manageHumanVariants({action:'discard',...frame(id)})).toMatchObject({kind:'edit',result:{status:'committed'}});await refuse(value,id);
  });
  it('requires a fresh comparison after a successful ownership change and keeps all old bytes',async()=>{
    const id=await prepared(),value=await request(id);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});await refuse(value,id);
  });

  for(const subject of ['device','source owner','destination owner','point','route','root order','project name','variant name'] as const)it('rejects altered captured '+subject+' before the producer can emit a packet',async()=>{
    const id=await prepared(),l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId,masterId),producer=producerFunction(),calls=journal.appendTransaction.mock.calls.length;
    if(subject==='device')captured.device.presetName='altered';else if(subject==='source owner')captured.sourceOwner.createdBy='altered source';else if(subject==='destination owner')captured.destinationOwner.name='altered destination';else if(subject==='point')captured.context.lanes[0].points[0].value=10;else if(subject==='route')captured.context.sidechains[0].busIndex++;else if(subject==='root order')captured.context.trackOrder.reverse();else if(subject==='project name')captured.projectName='another project';else captured.variantName='another variant';
    expect(()=>producer(captured,l.project,l.variant,0)).toThrow();expect(journal.appendTransaction.mock.calls).toHaveLength(calls);
  });
  for(const index of [-1,.5,1])it('rejects invalid producer destination position '+index+' before effects',async()=>{
    const id=await prepared(),l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId,masterId),producer=producerFunction(),calls=journal.appendTransaction.mock.calls.length;
    expect(()=>producer(captured,l.project,l.variant,index)).toThrow();expect(journal.appendTransaction.mock.calls).toHaveLength(calls);
  });
  for(const frameField of ['project revision','variant revision','project creation','variant creation','variant status','project name','variant name'] as const)it('rejects changed active '+frameField+' before producing a move',async()=>{
    const id=await prepared(),l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId,masterId),producer=producerFunction();
    const project=structuredClone(l.project),variant=structuredClone(l.variant);if(frameField==='project revision')project.revision++;else if(frameField==='variant revision')variant.revision++;else if(frameField==='project creation')project.createdAt='2026-09-02T03:00:00.000Z';else if(frameField==='variant creation')variant.createdAt='2026-09-02T03:00:00.000Z';else if(frameField==='variant status')variant.status='discarded';else if(frameField==='project name')project.name='changed active project';else variant.name='changed active variant';
    expect(()=>producer(captured,project,variant,0)).toThrow();
  });
  for(const missing of ['context','sidechain original','point order','destination membership'] as const)it('rejects incomplete '+missing+' model comparison before capture',async()=>{
    const id=await prepared(),l=await local(id),capture=captureFunction(),context=l.review.comparison.variantDeviceRemovalContext!;
    if(missing==='context')delete l.review.comparison.variantDeviceRemovalContext;
    else if(missing==='sidechain original')delete(context.sidechains[0] as Partial<(typeof context.sidechains)[number]>).createdBy;
    else if(missing==='point order')context.lanes[0].pointOrder.pop();
    else context.masterId='absent-master';
    expect(()=>capture(l.review,l.project,l.variant,deviceId,masterId)).toThrow();
  });
  for(const boundary of ['main','branch'] as const)it('rejects queued '+boundary+' drift before installation',async()=>{
    const id=await prepared(),value=await request(id),queue=projects as unknown as {mutateProject:(key:string,action:()=>Promise<void>)=>Promise<void>};
    let release!:()=>void,start!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),entered=new Promise<void>(resolve=>{start=resolve;});
    const blocker=queue.mutateProject('branch:'+id,async()=>{start();await gate;});await entered;
    const pending=projects.manageHumanVariants(value);if(boundary==='main')changeStoredMain(project=>{project.lyrics+=' queued change';});else changeBranch(id,project=>{project.tracks[ownerId].deviceIds.reverse();});
    const before=structuredClone(privateBranch(id).current),calls=journal.appendTransaction.mock.calls.length,written=writes.mock.calls.length,prepares=audio.prepareProject.mock.calls.length;release();await blocker;
    expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.devices).toEqual(before.devices);expect((await projects.getBranch(id))!.tracks).toEqual(before.tracks);
    expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(writes.mock.calls).toHaveLength(written);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);
  });
  for(const boundary of ['main','branch'] as const)it('rejects late '+boundary+' drift after preparation without installing its ownership change',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,bytes=await snapshotBytes();
    audio.prepareProject.mockImplementationOnce(async()=>{if(boundary==='main')changeStoredMain(project=>{project.name+=' late drift';});else changeBranch(id,project=>{project.sidechains[routeId].enabled=!project.sidechains[routeId].enabled;});return undefined;});
    expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});const after=(await projects.getBranch(id))!;
    expect(after.devices).toEqual(before.devices);expect(after.tracks).toEqual(before.tracks);expect(after.automationLanes).toEqual(before.automationLanes);
    expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);
    for(const [path,sha] of Object.entries(bytes))expect((await snapshotBytes())[path]).toBe(sha);
  });
  it('serializes duplicate captured owner moves so exactly one commits',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,responses=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);
    expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='committed')).toHaveLength(1);expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='conflict')).toHaveLength(1);preserved(before,(await projects.getBranch(id))!);
  });
});
