import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedKeys } from '../fixtures/variant-request';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject, type ProjectTransaction, type Device, type BuiltinDeviceKind } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantRequest, HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';

type CreationRequest = Extract<HumanVariantRequest, { action: 'add-builtin-device' }>;
describe('trusted captured variant built-in device creation with normal editor semantics', () => {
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
    evidenceRoot = process.env.AIMUSE_VARIANT_BUILTIN_DEVICE_CREATION_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-builtin-device-creation-')); await mkdir(root, { recursive: true });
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
  async function request(id: string, targetOwnerId = ownerId, builtinKind: BuiltinDeviceKind = 'utility'): Promise<CreationRequest> {
    const comparison = await compare(id), context = comparison.variantDeviceBypassEditContext!;
    return { action: 'add-builtin-device', ...frame(id), expectedComparison: comparison.comparisonCapture,
      expectedDeviceCreation: context, expectedOwner: structuredClone(context.tracks.find(owner => owner.id === targetOwnerId)!), builtinKind };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantBuiltinDeviceCreationDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantBuiltinDeviceCreationDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantBuiltinDeviceCreationRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantBuiltinDeviceCreationRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }





  const kinds: BuiltinDeviceKind[] = ['soundfont','sampler','drum-rack','subtractive-synth','utility','eq','compressor','gate','saturator','chorus','delay','reverb','limiter','analyzer'];
  const instrument = (kind: string | undefined) => ['soundfont','sampler','drum-rack','subtractive-synth'].includes(kind ?? '');
  function addStoredInstrument(kind: BuiltinDeviceKind, bypassed = false, targetOwnerId = ownerId) {
    changeStoredMain(project => {
      const device = makeBuiltinDevice(targetOwnerId,kind); device.bypassed=bypassed; device.revision=7; device.createdBy='original-instrument-creator'; device.updatedBy='original-instrument-editor'; device.presetName='Saved literal preset <img src=x> &🙂';
      project.devices[device.id]=device; project.tracks[targetOwnerId].deviceIds.push(device.id);
    });
  }
  function preserved(before: AIMuseProject, after: AIMuseProject, kind: BuiltinDeviceKind, targetOwnerId = ownerId): Device {
    for (const key of ['name','lyrics','settings','trackOrder','clips','takeLanes','compSegments','automationLanes','sidechains','sends','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables'] as const) expect(after[key],key).toEqual(before[key]);
    const added=Object.keys(after.devices).filter(id=>!Object.hasOwn(before.devices,id)); expect(added).toHaveLength(1); const device=after.devices[added[0]], expected=makeBuiltinDevice(targetOwnerId,kind);
    expect(device).toEqual({...expected,id:device.id,revision:0,createdAt:nowIso(),updatedAt:nowIso(),createdBy:HUMAN_ACTOR.id,updatedBy:HUMAN_ACTOR.id});
    const devices=structuredClone(before.devices), tracks=structuredClone(before.tracks);
    const bypassed=instrument(kind)?before.tracks[targetOwnerId].deviceIds.filter(id=>!before.devices[id].bypassed&&instrument(before.devices[id].builtinKind)):[];
    for(const id of bypassed) devices[id]={...devices[id],bypassed:true,revision:devices[id].revision+1,updatedAt:nowIso(),updatedBy:HUMAN_ACTOR.id};
    devices[device.id]=device; tracks[targetOwnerId].deviceIds=instrument(kind)?[device.id,...tracks[targetOwnerId].deviceIds]:[...tracks[targetOwnerId].deviceIds,device.id];
    expect(after.devices).toEqual(devices);expect(after.tracks).toEqual(tracks);return device;
  }

  it('[405 baseline] admits only captured owner, complete saved chain and built-in kind',async()=>{
    const id=await prepared(),v=await request(id);expect(common.HumanVariantRequestSchema.safeParse(v).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(v)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedDeviceCreation','expectedOwner','builtinKind'].sort());
  });
  it('[405 baseline] captures detached owner and full devices and returns fresh creation packets',async()=>{
    const id=await prepared(),l=await local(id),c=captureFunction()(l.review,l.project,l.variant,ownerId),before=structuredClone(c),a=producerFunction()(c,l.project,l.variant,'utility'),b=producerFunction()(c,l.project,l.variant,'eq');
    expect(c.context).toEqual(l.review.comparison.variantDeviceBypassEditContext);expect(c.owner.id).toBe(ownerId);expect(a.builtinKind).toBe('utility');expect(b.builtinKind).toBe('eq');
    for(const key of ['expectedDeviceCreation','expectedOwner','expectedProject','expectedVariant','expectedComparison'] as const)expect(a[key]).not.toBe(b[key]);
    a.expectedDeviceCreation.devices[0].name='mutated packet';a.expectedOwner.deviceIds.reverse();l.review.comparison.variantDeviceBypassEditContext!.devices.find(row=>row.id===deviceId)!.parameters.gain.name='mutated comparison';
    expect(c).toEqual(before);expect(b.expectedDeviceCreation).toEqual(before.context);expect(b.expectedOwner).toEqual(before.owner);
  });
  it.each(kinds)('creates %s with normal defaults, canonical HUMAN insertion and exact graph Undo/Redo',async kind=>{
    addStoredInstrument('subtractive-synth');addStoredInstrument('sampler',true);
    const id=await prepared(),before=(await projects.getBranch(id))!,mainBefore=structuredClone(main()),bytes=await snapshotBytes(),v=await request(id,ownerId,kind);
    const dispatcher=projects as unknown as {applyBranchUnlocked:(variantId:string,transaction:ProjectTransaction,actor:typeof HUMAN_ACTOR,observation:CreationRequest)=>Promise<unknown>},applied=vi.spyOn(dispatcher,'applyBranchUnlocked');
    vi.advanceTimersByTime(1000);expect(await projects.manageHumanVariants(v)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!,device=preserved(before,after,kind);
    expect(applied).toHaveBeenCalledTimes(1);const [appliedId,tx,actor,observed]=applied.mock.calls[0];expect(appliedId).toBe(id);expect(actor).toEqual(HUMAN_ACTOR);expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.clientOperationId).toMatch(/^human-variant-builtin-device-creation_/);expect(observed).toEqual(v);
    const updates=instrument(kind)?before.tracks[ownerId].deviceIds.filter(id=>!before.devices[id].bypassed&&instrument(before.devices[id].builtinKind)).map(id=>({kind:'device.update',deviceId:id,changes:{bypassed:true},expectedRevision:before.devices[id].revision})):[];
    expect(tx.operations).toEqual([...updates,{kind:'device.add',device,expectedDestinationOrder:[...before.tracks[ownerId].deviceIds],...(instrument(kind)?{index:0}:{})}]);
    for(const field of ['tracks','devices','automationLanes','sidechains','lyrics','settings'] as const)expect(main()[field]).toEqual(mainBefore[field]);
    const snapshotId=main().variants[id].snapshotAssetId!;expect(Object.keys(main().assets).filter(key=>!Object.hasOwn(mainBefore.assets,key))).toEqual([snapshotId]);expect(main().assets).toEqual({...mainBefore.assets,[snapshotId]:main().assets[snapshotId]});
    for(const [path,sha] of Object.entries(bytes))expect((await snapshotBytes())[path]).toBe(sha);
    await projects.undo(projectId);const restored=(await projects.getBranch(id))!;for(const field of ['devices','tracks','automationLanes','sidechains','assets'] as const)expect(restored[field]).toEqual(before[field]);
    await projects.redo(projectId);const redone=(await projects.getBranch(id))!;for(const field of ['devices','tracks','automationLanes','sidechains','assets'] as const)expect(redone[field]).toEqual(after[field]);
  });
  it.each(['audio','aux','master'] as const)('adds an effect to explicit %s owner while preserving every other chain',async kind=>{
    let target=masterId;if(kind!=='master')changeStoredMain(project=>{const track=Object.values(project.tracks).find(row=>row.kind===kind)??createTrack(kind,'Explicit creation owner','');target=track.id;if(!project.tracks[target]){project.tracks[target]=track;project.trackOrder.push(target);track.routing.outputTrackId=masterId;}});
    const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id,target,'delay'))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,'delay',target);
  });
  it.each(['folder','midi'] as const)('refuses a complete captured %s owner without creating a device',async kind=>{
    let target='';changeStoredMain(project=>{const track=createTrack(kind,'Ineligible creation owner','');target=track.id;project.tracks[target]=track;project.trackOrder.push(target);});
    const id=await prepared(),v=await request(id,target),l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,target)).toThrow();await refuse(v,id);
  });
  it.each(['utility','subtractive-synth'] as const)('adds %s to an empty eligible owner without an inferred fallback',async kind=>{
    let target='';changeStoredMain(project=>{const track=createTrack('audio','Empty owner','');target=track.id;project.tracks[target]=track;project.trackOrder.push(target);track.routing.outputTrackId=masterId;});
    const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id,target,kind))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,kind,target);
  });
  it('bypasses only active instruments on the selected owner and preserves their saved state/parameters',async()=>{
    for(const kind of kinds.filter(instrument))addStoredInstrument(kind);addStoredInstrument('soundfont',true);addStoredInstrument('subtractive-synth',false,masterId);
    const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id,ownerId,'sampler'))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,'sampler');
  });
  it('captures every device and parameter key beyond one hundred and bypasses all captured active instruments',async()=>{
    changeStoredMain(project=>{for(let n=0;n<103;n++){const device=makeBuiltinDevice(ownerId,'subtractive-synth');project.devices[device.id]=device;project.tracks[ownerId].deviceIds.push(device.id);}for(let n=0;n<135;n++)project.devices[deviceId].parameters['parameter_'+n]={...project.devices[deviceId].parameters.gain,id:'parameter_'+n};});
    const id=await prepared(),before=(await projects.getBranch(id))!,v=await request(id,ownerId,'soundfont');expect(v.expectedDeviceCreation.devices.length).toBeGreaterThan(100);expect(Object.keys(v.expectedDeviceCreation.devices.find(row=>row.id===deviceId)!.parameters)).toHaveLength(137);
    expect(await projects.manageHumanVariants(v)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,'soundfont');
  });
  it('rejects instrument insertion beyond the canonical512-operation limit before any write',async()=>{
    changeStoredMain(project=>{for(let n=0;n<512;n++){const device=makeBuiltinDevice(ownerId,'subtractive-synth');project.devices[device.id]=device;project.tracks[ownerId].deviceIds.push(device.id);}});
    const id=await prepared(),v=await request(id,ownerId,'sampler'),l=await local(id),c=captureFunction()(l.review,l.project,l.variant,ownerId);expect(()=>producerFunction()(c,l.project,l.variant,'sampler')).toThrow();await refuse(v,id);
    expect(await projects.manageHumanVariants(await request(id,ownerId,'utility'))).toMatchObject({kind:'edit',result:{status:'committed'}});
  });

  it('rejects every undeclared request key before effects', async () => {
    const id = await prepared();
    const packet = withRejectedKeys(await request(id), {
      actor: 'caller', operations: [], transaction: 'caller', clientOperationId: 'caller', device: 'caller',
      deviceId: 'caller', trackId: 'caller', index: 'caller', parameters: 'caller', bypassed: 'caller',
      stateAssetId: 'caller', presetName: 'caller', soundfont: 'caller', sampler: 'caller', drumRack: 'caller',
      pluginId: 'caller',
    });
    await refuse(packet, id);
  });
  it.each([{label:'undefined',value:undefined},{label:'null',value:null},{label:'empty',value:''},{label:'unknown',value:'new-kind'},{label:'vst3',value:'vst3'},{label:'provider',value:'generator'},{label:'number',value:1},{label:'array',value:[]},{label:'object',value:{kind:'utility'}}])('rejects invalid built-in kind $label at Main and producer',async({value})=>{
    const id=await prepared(),v=await request(id),l=await local(id),c=captureFunction()(l.review,l.project,l.variant,ownerId),raw={...v,builtinKind:value};
    expect(common.HumanVariantRequestSchema.safeParse(raw).success).toBe(false);expect(()=>producerFunction()(c,l.project,l.variant,value as BuiltinDeviceKind)).toThrow();await refuse(raw,id);
  });
  it.each(['devices','tracks','track-order','master','device-creator','owner-creator','parameter-key','owner-membership','duplicate-device','unknown-owner-field'] as const)('rejects incomplete %s captured originals',async mode=>{
    const id=await prepared(),v=structuredClone(await request(id)),context=v.expectedDeviceCreation,raw=context as unknown as Record<string,unknown>;
    if(mode==='devices')delete raw.devices;if(mode==='tracks')delete raw.tracks;if(mode==='track-order')delete raw.trackOrder;if(mode==='master')delete raw.masterId;
    if(mode==='device-creator')delete (context.devices[0] as unknown as Record<string,unknown>).createdBy;if(mode==='owner-creator')delete (v.expectedOwner as unknown as Record<string,unknown>).createdBy;
    if(mode==='parameter-key')context.devices.find(row=>row.id===deviceId)!.parameters.gain.id='wrong-key';if(mode==='owner-membership')context.tracks.find(row=>row.id===ownerId)!.deviceIds.pop();
    if(mode==='duplicate-device')context.devices.push(structuredClone(context.devices[0]));if(mode==='unknown-owner-field')(v.expectedOwner as unknown as Record<string,unknown>).operations=[];
    expect(common.HumanVariantRequestSchema.safeParse(v).success).toBe(false);await refuse(v,id);
  });
  it.each(['id','name','kind','created-at','device-order','parent'] as const)('rejects a schema-valid but mismatched expected owner %s',async mode=>{
    const id=await prepared(),v=await request(id);
    if(mode==='id')v.expectedOwner.id='missing-owner';if(mode==='name')v.expectedOwner.name+=' changed';if(mode==='kind')v.expectedOwner.kind='audio';if(mode==='created-at')v.expectedOwner.createdAt='2026-10-09T01:00:00.000Z';if(mode==='device-order')v.expectedOwner.deviceIds.reverse();if(mode==='parent')v.expectedOwner.parentId='missing-parent';
    expect(common.HumanVariantRequestSchema.safeParse(v).success).toBe(true);await refuse(v,id);
  });
  it.each(['device-parameter','device-state','device-creation','device-bypass','owner-order','owner-name','owner-creation','new-device','master-name','sidechain','point-value','lyrics'] as const)('rejects same-frame %s drift before any write or engine preparation',async mode=>{
    const id=await prepared(),v=await request(id),branch=privateBranch(id),project=structuredClone(branch.current),device=project.devices[deviceId];
    if(mode==='device-parameter')device.parameters.gain.name+=' changed';if(mode==='device-state')device.presetName+=' changed';if(mode==='device-creation')device.createdBy='changed-creator';if(mode==='device-bypass')device.bypassed=!device.bypassed;
    if(mode==='owner-order')project.tracks[ownerId].deviceIds.reverse();if(mode==='owner-name')project.tracks[ownerId].name+=' changed';if(mode==='owner-creation')project.tracks[ownerId].createdAt='2026-10-09T01:00:00.000Z';
    if(mode==='new-device'){const added=makeBuiltinDevice(ownerId,'analyzer');project.devices[added.id]=added;project.tracks[ownerId].deviceIds.push(added.id);}
    if(mode==='master-name')project.tracks[masterId].name+=' changed';if(mode==='sidechain')project.sidechains[routeId].enabled=!project.sidechains[routeId].enabled;
    if(mode==='point-value')project.automationLanes[deviceLaneId].points[devicePointId].value=-1;if(mode==='lyrics')project.lyrics+=' changed';branch.current=project;await refuse(v,id);
  });
  it.each(['owner','context-owner','device','parameter','state','project-name','variant-name','review-owner'] as const)('rejects altered captured %s before returning a creation packet',async mode=>{
    const id=await prepared(),l=await local(id),c=captureFunction()(l.review,l.project,l.variant,ownerId),calls=journal.appendTransaction.mock.calls.length;
    if(mode==='owner')c.owner.createdBy='altered';if(mode==='context-owner')c.context.tracks.find(row=>row.id===ownerId)!.deviceIds.reverse();if(mode==='device')c.context.devices[0].name+=' altered';if(mode==='parameter')c.context.devices.find(row=>row.id===deviceId)!.parameters.gain.value=0;if(mode==='state')c.context.devices.find(row=>row.id===deviceId)!.presetName='altered';
    if(mode==='project-name')c.projectName='another project';if(mode==='variant-name')c.variantName='another variant';if(mode==='review-owner')c.review.comparison.variantDeviceBypassEditContext!.tracks.find(row=>row.id===ownerId)!.name+=' altered';
    expect(()=>producerFunction()(c,l.project,l.variant,'utility')).toThrow();expect(journal.appendTransaction.mock.calls).toHaveLength(calls);
  });
  it.each(['project-revision','variant-revision','project-creation','variant-creation','capture-project','capture-variant','capture-revision','hash'] as const)('refuses stale %s observation without allocating a proposal device',async mode=>{
    const id=await prepared(),v=await request(id);
    if(mode==='project-revision')v.expectedProject.revision++;if(mode==='variant-revision')v.expectedVariant.revision++;
    if(mode==='project-creation')v.expectedProject.createdAt='2026-10-09T08:00:00.000Z';if(mode==='variant-creation')v.expectedVariant.createdAt='2026-10-09T08:00:00.000Z';
    if(mode==='capture-project')v.expectedComparison.projectId='other-project';if(mode==='capture-variant')v.expectedComparison.variantId='other-variant';if(mode==='capture-revision')v.expectedComparison.variantRevision++;if(mode==='hash')v.expectedComparison.stateSha256='f'.repeat(64);await refuse(v,id);
  });
  it.each(['missing','folder'] as const)('requires an explicit eligible owner instead of %s selection',async mode=>{
    const id=await prepared(),l=await local(id),target=mode==='missing'?'missing-owner':Object.values(l.project.tracks).find(track=>track.kind==='folder')!.id;expect(()=>captureFunction()(l.review,l.project,l.variant,target)).toThrow();
  });
  it.each(['missing','malformed'] as const)('refuses a %s comparison context before capturing an owner',async mode=>{
    const id=await prepared(),l=await local(id);
    if(mode==='missing')delete l.review.comparison.variantDeviceBypassEditContext;else l.review.comparison.variantDeviceBypassEditContext!.trackOrder.pop();
    expect(()=>captureFunction()(l.review,l.project,l.variant,ownerId)).toThrow();
  });

  it.each(['main-name','variant-creation','branch-owner','branch-sidechain'] as const)('rejects late %s drift after preparing a candidate without installing creation',async scope=>{
    const id=await prepared(),v=await request(id),before=(await projects.getBranch(id))!,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length;
    audio.prepareProject.mockImplementationOnce(async()=>{
      if(scope==='main-name')changeStoredMain(project=>{project.name+=' drift';});
      else if(scope==='variant-creation')changeStoredMain(project=>{project.variants[id].createdAt='2026-10-09T08:00:00.000Z';});
      else {const branch=privateBranch(id),project=structuredClone(branch.current);if(scope==='branch-owner')project.tracks[ownerId].name+=' drift';else project.sidechains[routeId].enabled=!project.sidechains[routeId].enabled;branch.current=project;}return undefined;
    });
    expect(await projects.manageHumanVariants(v)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.devices).toEqual(before.devices);
    expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);
  });
  it.each(['prepare','journal'] as const)('retains the original branch after %s failure without installing a new device',async stage=>{
    const id=await prepared(),v=await request(id),before=(await projects.getBranch(id))!,mainBefore=structuredClone(main()),commits=audio.commitPreparedProject.mock.calls.length;
    if(stage==='prepare')audio.prepareProject.mockRejectedValueOnce(new Error('Injected preparation failure'));else journal.appendTransaction.mockRejectedValueOnce(new Error('Injected metadata journal failure'));
    expect(await projects.manageHumanVariants(v)).toMatchObject({kind:'edit',result:{status:'engine-error'}});expect(await projects.getBranch(id)).toEqual(before);expect(main()).toEqual(mainBefore);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);
  });
  it('serializes duplicate captured creation so exactly one fresh device commits',async()=>{
    const id=await prepared(),v=await request(id),before=(await projects.getBranch(id))!,results=await Promise.all([projects.manageHumanVariants(v),projects.manageHumanVariants(structuredClone(v))]);
    expect(results.filter(row=>row.kind==='edit'&&row.result.status==='committed')).toHaveLength(1);expect(results.filter(row=>row.kind==='edit'&&row.result.status==='conflict')).toHaveLength(1);preserved(before,(await projects.getBranch(id))!,'utility');
  });
  it('assigns different identities to two newly compared creation intents',async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const first=(await projects.getBranch(id))!;
    expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const second=(await projects.getBranch(id))!;
    const a=Object.keys(first.devices).filter(key=>!Object.hasOwn(before.devices,key)),b=Object.keys(second.devices).filter(key=>!Object.hasOwn(first.devices,key));expect(a).toHaveLength(1);expect(b).toHaveLength(1);expect(a[0]).not.toBe(b[0]);
  });
  it('refuses stale captured creation after discard without changing saved branch content',async()=>{
    const id=await prepared(),v=await request(id);await projects.manageHumanVariants({action:'discard',...frame(id)});await refuse(v,id);
  });
  it('keeps normal default records and parameters independent across factory calls',()=>{
    for(const kind of kinds){const a=makeBuiltinDevice(ownerId,kind),b=makeBuiltinDevice(ownerId,kind),before=structuredClone(b);expect(a.id).not.toBe(b.id);expect(a.parameters).not.toBe(b.parameters);
      for(const key of Object.keys(a.parameters)){expect(a.parameters[key]).not.toBe(b.parameters[key]);a.parameters[key].name+=' changed';}
      if(a.soundfont)expect(a.soundfont).not.toBe(b.soundfont);expect(b).toEqual(before);
    }
  });
});
