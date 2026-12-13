import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject, type ProjectTransaction, type DrumRackPad } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantRequest, HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type DrumLayerBandRequest = Extract<HumanVariantRequest, { action: 'edit-drum-layer-band' }>;
describe('captured branch Drum Rack velocity band with complete saved originals', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, ownerId: string, laneId: string, deviceLaneId: string, deviceId: string, targetId: string, devicePointId: string, routeId: string, peerRouteId: string;
  let originalPad: DrumRackPad;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-10T12:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_DRUM_LAYER_BAND_EDIT_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-drum-layer-band-')); await mkdir(root, { recursive: true });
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
    const baseAssetId=createId('asset'),layerAssetId=createId('asset'),peerAssetId=createId('asset');
    for(const [id,name]of [[baseAssetId,'Recorded pad base WAV'],[layerAssetId,'Recorded pad layer WAV'],[peerAssetId,'Retained peer pad WAV']])project.assets[id]={...project.assets[stateAssetId],id,kind:'audio',name,mimeType:'audio/wav',sampleRate:48000,channels:2,durationSamples:4096};
    project.devices[deviceId].builtinKind='drum-rack';
    project.devices[deviceId].drumRack={pads:[{note:127,assetId:peerAssetId,gainDb:-2,tuneSemitones:-.5,chokeGroup:0},{note:36,assetId:baseAssetId,gainDb:.5,tuneSemitones:.5,chokeGroup:3,velocityLayers:Array.from({length:8},(_,index)=>({assetId:layerAssetId,name:'Literal <img src=x> layer '+index,lower:index/8,upper:(index+1)/8,gainDb:index*.25,tuneSemitones:.25}))},{note:0,assetId:peerAssetId}]};
    originalPad=structuredClone(project.devices[deviceId].drumRack!.pads.find(pad=>pad.note===36)!);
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
  async function request(id: string, targetDeviceId = deviceId, lower?: number, upper?: number, padNote = 36, layerIndex = 1): Promise<DrumLayerBandRequest> {
    const comparison = await compare(id), context = comparison.variantDeviceBypassEditContext;
    if (!context) throw new Error('Expected complete recorded device and owner context.');
    const device = context.devices.find(row => row.id === targetDeviceId)!, pad = device.drumRack?.pads.find(pad=>pad.note===padNote) ?? originalPad, layer = pad.velocityLayers?.[layerIndex] ?? originalPad.velocityLayers![1];
    return { action: 'edit-drum-layer-band', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedDrumLayerBandEdit: structuredClone(context), expectedDevice: structuredClone(device), padNote, expectedPad: structuredClone(pad), layerIndex, expectedLayer: structuredClone(layer), lower: lower ?? .14, upper: upper ?? .24 };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantDrumLayerBandEditDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantDrumLayerBandEditDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantDrumLayerBandEditRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantDrumLayerBandEditRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }




  function changeBranch(id: string, change: (project: AIMuseProject) => void) {
    const branch = privateBranch(id), graph = structuredClone(branch.current); change(graph); branch.current = graph;
  }
  function preserved(before:AIMuseProject,after:AIMuseProject,lower:number,upper:number,targetDeviceId=deviceId,padNote=36,layerIndex=1){
    for(const key of ['name','lyrics','settings','tracks','trackOrder','clips','takeLanes','compSegments','sends','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables','automationLanes','sidechains']as const)expect(after[key],key).toEqual(before[key]);
    const devices=structuredClone(before.devices),original=devices[targetDeviceId],rack=original.drumRack!;
    const target=rack.pads.find(pad=>pad.note===padNote)!.velocityLayers![layerIndex];target.lower=lower;target.upper=upper;original.revision++;original.updatedAt=nowIso();original.updatedBy=HUMAN_ACTOR.id;expect(after.devices).toEqual(devices);
  }
  const pad=(project:AIMuseProject,note=36)=>project.devices[deviceId].drumRack!.pads.find(row=>row.note===note)!;
  const layer=(project:AIMuseProject,note=36,index=1)=>pad(project,note).velocityLayers![index];

  it('[482 baseline] admits only the strict captured existing Drum Rack velocity band packet',async()=>{
    const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedDrumLayerBandEdit','expectedDevice','padNote','expectedPad','layerIndex','expectedLayer','lower','upper'].sort());
  });
  it('[482 baseline] captures detached full pad/layer settings and independent producer packets',async()=>{
    const id=await prepared(),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1),before=structuredClone(capture),producer=producerFunction(),a=producer(capture,l.project,l.variant,.14,.24),b=producer(capture,l.project,l.variant,.14,.24);
    expect(capture.context).toEqual(l.review.comparison.variantDeviceBypassEditContext);expect(capture.device).toEqual(capture.context.devices.find(row=>row.id===deviceId));expect(capture.pad).toEqual(pad((await projects.getBranch(id))!));expect(capture.padNote).toBe(36);expect(capture.layerIndex).toBe(1);expect(capture.layer).toEqual(layer((await projects.getBranch(id))!));expect(a).toEqual(b);expect(capture).toEqual(before);
    a.expectedLayer.gainDb=-2;a.expectedPad.gainDb=-2;a.expectedDevice.drumRack!.pads.find(row=>row.note===36)!.chokeGroup=8;a.expectedDrumLayerBandEdit.devices[0].name='Changed detached packet';
    expect(capture).toEqual(before);expect(b).toEqual(producer(capture,l.project,l.variant,.14,.24));expect(a).not.toEqual(b);
  });
  it('changes one HUMAN velocity band with independent complete-state history and retained bytes',async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,mainBefore=structuredClone(main()),bytes=await snapshotBytes(),value=await request(id,deviceId,.14,.24);
    const dispatcher=projects as unknown as {applyBranchUnlocked:(id:string,transaction:ProjectTransaction,actor:typeof HUMAN_ACTOR,observation:DrumLayerBandRequest)=>Promise<unknown>},applied=vi.spyOn(dispatcher,'applyBranchUnlocked');
    vi.advanceTimersByTime(1000);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after,.14,.24);
    expect(applied).toHaveBeenCalledTimes(1);const[appliedId,tx,actor,observed]=applied.mock.calls[0];expect(appliedId).toBe(id);expect(actor).toEqual(HUMAN_ACTOR);expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.clientOperationId).toMatch(/^human-variant-drum-layer-band-edit_/);
    const expectedRack=structuredClone(before.devices[deviceId].drumRack!);expectedRack.pads.find(row=>row.note===36)!.velocityLayers![1].lower=.14;expectedRack.pads.find(row=>row.note===36)!.velocityLayers![1].upper=.24;expect(tx.operations).toEqual([{kind:'device.update',deviceId,changes:{drumRack:expectedRack},expectedRevision:before.devices[deviceId].revision,expectedDeviceCreatedAt:before.devices[deviceId].createdAt}]);expect(observed).toEqual(value);
    for(const field of ['tracks','devices','automationLanes','sidechains','lyrics','settings']as const)expect(main()[field]).toEqual(mainBefore[field]);
    const snapshotId=main().variants[id].snapshotAssetId!,added=Object.keys(main().assets).filter(key=>!Object.hasOwn(mainBefore.assets,key));expect(added).toEqual([snapshotId]);expect(main().assets).toEqual({...mainBefore.assets,[snapshotId]:main().assets[snapshotId]});
    for(const[path,sha]of Object.entries(bytes))expect((await snapshotBytes())[path]).toBe(sha);
    await projects.undo(projectId);const restored=(await projects.getBranch(id))!;for(const key of ['devices','tracks','automationLanes','sidechains','assets']as const)expect(restored[key]).toEqual(before[key]);
    await projects.redo(projectId);const redone=(await projects.getBranch(id))!;for(const key of ['devices','tracks','automationLanes','sidechains','assets']as const)expect(redone[key]).toEqual(after[key]);
  });
  for(const[label,lower,upper,index]of [['lower only',.14,.25,1],['upper only',.125,.24,1],['both',.14,.24,1],['exact fractions',.12500000001,.24999999999,1],['zero inclusive',0,.1,0],['one inclusive',.9,1,7]]as const)it('preserves exact velocity band '+label+' with eight layers and unsorted peer notes',async()=>{
    const id=await prepared(),l=await local(id),before=(await projects.getBranch(id))!,capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,index),value=producerFunction()(capture,l.project,l.variant,lower,upper);expect(value.lower).toBe(lower);expect(value.upper).toBe(upper);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after,lower,upper,deviceId,36,index);
    await projects.undo(projectId);expect((await projects.getBranch(id))!.devices).toEqual(before.devices);await projects.redo(projectId);expect((await projects.getBranch(id))!.devices).toEqual(after.devices);
  });
  for(const note of [0,36,127])it('edits explicit recorded MIDI pad note '+note+' retaining original order',async()=>{
    changeStoredMain(project=>{if(!pad(project,note).velocityLayers)pad(project,note).velocityLayers=structuredClone(originalPad.velocityLayers);});
    const id=await prepared(),l=await local(id),before=(await projects.getBranch(id))!,capture=captureFunction()(l.review,l.project,l.variant,deviceId,note,1),value=producerFunction()(capture,l.project,l.variant,.14,.24);expect(value.padNote).toBe(note);expect(value.expectedPad.note).toBe(note);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,.14,.24,deviceId,note);
  });

  for(const note of [0,63,127])it('retains all128 unsorted pads and112 parameters while editing note '+note,async()=>{
    changeStoredMain(project=>{project.devices[deviceId].drumRack={pads:Array.from({length:128},(_,index)=>({...structuredClone(originalPad),note:127-index}))};for(let index=0;index<112;index++){const key='complete_'+index;project.devices[deviceId].parameters[key]={id:key,name:'Recorded '+index,value:.125,defaultValue:0,min:-1,max:1,automatable:true};}});
    const id=await prepared(),l=await local(id),before=(await projects.getBranch(id))!,capture=captureFunction()(l.review,l.project,l.variant,deviceId,note,1),value=producerFunction()(capture,l.project,l.variant,.14,.24);expect(capture.device.drumRack!.pads).toHaveLength(128);expect(Object.keys(capture.device.parameters).length).toBeGreaterThan(100);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,.14,.24,deviceId,note);
  });
  for(const mode of ['pad tuning','pad gain','choke','layer name','layer gain','layer tuning']as const)it('preserves optional '+mode+' absence exactly',async()=>{
    changeStoredMain(project=>{const original=pad(project);if(mode==='pad tuning')delete original.tuneSemitones;else if(mode==='choke')delete original.chokeGroup;else if(mode==='pad gain')delete original.gainDb;else for(const layer of original.velocityLayers!){if(mode==='layer name')delete layer.name;else if(mode==='layer gain')delete layer.gainDb;else delete layer.tuneSemitones;}});
    const id=await prepared(),l=await local(id),before=(await projects.getBranch(id))!,capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1),value=producerFunction()(capture,l.project,l.variant,.14,.24);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,.14,.24);
  });
  it('captures absent optional gain and restores its absence through Undo',async()=>{
    changeStoredMain(project=>{delete layer(project).gainDb;});const id=await prepared(),l=await local(id),before=(await projects.getBranch(id))!,capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1),value=producerFunction()(capture,l.project,l.variant,.14,.24);expect(Object.hasOwn(capture.layer,'gainDb')).toBe(false);expect(Object.hasOwn(value.expectedLayer,'gainDb')).toBe(false);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after,.14,.24);
    await projects.undo(projectId);expect((await projects.getBranch(id))!.devices).toEqual(before.devices);expect(Object.hasOwn(layer((await projects.getBranch(id))!),'gainDb')).toBe(false);await projects.redo(projectId);expect((await projects.getBranch(id))!.devices).toEqual(after.devices);
  });
  it('refuses unchanged band while retaining absent gain without inserting a field',async()=>{
    changeStoredMain(project=>{delete layer(project).gainDb;});const id=await prepared(),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1);expect(()=>producerFunction()(capture,l.project,l.variant,.125,.25)).toThrow();await refuse(await request(id,deviceId,.125,.25),id);expect(Object.hasOwn(layer((await projects.getBranch(id))!),'gainDb')).toBe(false);
  });
  for(const kind of ['audio','instrument','aux','master']as const)it('edits an existing Drum Rack on eligible '+kind+' owner',async()=>{
    changeStoredMain(project=>{if(kind==='master'){project.tracks[ownerId].deviceIds=project.tracks[ownerId].deviceIds.filter(id=>id!==deviceId);project.tracks[masterId].deviceIds.push(deviceId);project.devices[deviceId].trackId=masterId;}else project.tracks[ownerId].kind=kind;});
    const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,.14,.24);
  });
  for(const kind of ['folder','midi']as const)it('refuses ineligible '+kind+' owner without effects',async()=>{
    const id=await prepared();changeBranch(id,project=>{project.tracks[ownerId].kind=kind;});await refuse(await request(id),id);const l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,36,1)).toThrow();
  });
  for(const field of ['lower','upper']as const)for(const[label,value]of [['undefined',undefined],['null',null],['string','.14'],['below',-.0000001],['above',1.0000001],['true',true],['false',false],['object',{}],['array',[]],['NaN',NaN],['positive infinity',Infinity],['negative infinity',-Infinity]]as const)it('refuses invalid finite '+field+' velocity '+label+' without effects',async()=>{
    const id=await prepared(),requestValue=await request(id);await refuse({...requestValue,[field]:value},id);const l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1);expect(()=>producerFunction()(capture,l.project,l.variant,field==='lower'?value as never:.14,field==='upper'?value as never:.24)).toThrow();
  });
  for(const index of [0,1,7])it('refuses unchanged saved velocity band at position '+index+' without history',async()=>{
    const id=await prepared(),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,index);expect(()=>producerFunction()(capture,l.project,l.variant,capture.layer.lower,capture.layer.upper)).toThrow();await refuse(await request(id,deviceId,capture.layer.lower,capture.layer.upper,36,index),id);
  });
  for(const[label,lower,upper]of [['equal',.2,.2],['reversed',.24,.14],['overlap before',.12,.24],['overlap after',.14,.26],['overlap both',0,1]]as const)it('refuses noncanonical velocity band '+label+' without effects',async()=>{
    const id=await prepared(),value=await request(id,deviceId,lower,upper);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);const l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1);expect(()=>producerFunction()(capture,l.project,l.variant,lower,upper)).toThrow();
  });

  for(const[label,padNote]of [['undefined',undefined],['null',null],['string','36'],['negative',-1],['128',128],['fraction',.5],['true',true],['false',false],['object',{}],['NaN',NaN],['infinity',Infinity]]as const)it('refuses invalid captured MIDI pad note '+label+' without fallback',async()=>{
    const id=await prepared(),value=await request(id);await refuse({...value,padNote},id);const l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,padNote as never,1)).toThrow();
  });
  it('rejects every caller-only authority key before effects', async () => {
    const id = await prepared();
    const keys = ['actor', 'transaction', 'operations', 'device', 'changes', 'drumRack', 'assetId', 'pads', 'velocityLayers', 'note', 'gainDb', 'tuneSemitones', 'name', 'band'];
    const extras = Object.fromEntries(keys.map(field => [field, {}]));
    const packet = withRejectedAuthority(await request(id), extras);
    await refuse(packet, id);
  });
  for(const field of ['action','expectedProject','expectedVariant','expectedComparison','expectedDrumLayerBandEdit','expectedDevice','padNote','expectedPad','layerIndex','expectedLayer','lower','upper']as const)it('refuses missing strict '+field+' guard before effects',async()=>{
    const id=await prepared(),value=await request(id),incomplete={...value}as Record<string,unknown>;delete incomplete[field];expect(common.HumanVariantRequestSchema.safeParse(incomplete).success).toBe(false);await refuse(incomplete,id);
  });
  for(const mode of ['missing rack','empty pads','missing selected note','absent layers','empty layers','missing layer position','wrong kind',...common.HumanVariantDeviceOriginalSchema.shape.format.options.filter(value=>value!=='builtin')])it('refuses '+mode+' without configuring a substitute pad',async()=>{
    const id=await prepared();changeBranch(id,project=>{const device=project.devices[deviceId];if(mode==='missing rack')delete device.drumRack;else if(mode==='empty pads')device.drumRack!.pads=[];else if(mode==='missing selected note')device.drumRack!.pads=device.drumRack!.pads.filter(row=>row.note!==36);else if(mode==='absent layers')delete pad(project).velocityLayers;else if(mode==='empty layers')pad(project).velocityLayers=[];else if(mode==='missing layer position')pad(project).velocityLayers!.splice(1);else if(mode==='wrong kind'){delete device.drumRack;device.builtinKind='utility';}else{delete device.drumRack;device.format=mode as typeof device.format;delete device.builtinKind;}});
    const value=await request(id);await refuse(value,id);const l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,36,1)).toThrow();
  });
  it('refuses an absent recorded device identity without effects',async()=>{const id=await prepared(),value=await request(id);value.expectedDevice.id='absent-device';await refuse(value,id);});
  for(const field of ['note','reference','gain','tuning','choke','layer reference','layer bounds','layer gain','layer name']as const)it('refuses altered full pad '+field+' in Main and producer',async()=>{
    const id=await prepared(),value=await request(id),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1);
    const alter=(original:DrumRackPad)=>{if(field==='note')original.note=37;else if(field==='reference')original.assetId='changed_original';else if(field==='gain')original.gainDb=.6;else if(field==='tuning')original.tuneSemitones=.75;else if(field==='choke')original.chokeGroup=4;else if(field==='layer reference')original.velocityLayers![0].assetId='changed_layer';else if(field==='layer bounds')original.velocityLayers![0].lower=.01;else if(field==='layer gain')original.velocityLayers![0].gainDb=-.25;else original.velocityLayers![0].name='Changed recorded layer';};
    alter(value.expectedPad);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);alter(capture.pad);expect(()=>producerFunction()(capture,l.project,l.variant,.14,.24)).toThrow();
  });
  it('refuses unknown fields in a full pad original before effects',async()=>{
    const id=await prepared(),value=await request(id);await refuse({...value,expectedPad:{...value.expectedPad,injected:true}},id);const l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1);Object.assign(capture.pad,{injected:true});expect(()=>producerFunction()(capture,l.project,l.variant,.14,.24)).toThrow();
  });

  for(const drift of ['pad order','selected note','pad reference','velocity band','pad tuning','pad choke','layer order','layer band','layer gain','layer tuning','layer name','peer pad','device creator','stored state','parameter descriptor','owner order','owner creator','root order','asset metadata','automation point','sidechain']as const)it('refuses captured '+drift+' drift preserving legitimate changes',async()=>{
    const id=await prepared(),value=await request(id);changeBranch(id,project=>{const rack=project.devices[deviceId].drumRack!,original=pad(project);
      if(drift==='pad order')rack.pads.reverse();else if(drift==='selected note')original.note=35;else if(drift==='pad reference')original.assetId=rack.pads.find(row=>row.note===0)!.assetId;else if(drift==='velocity band')original.gainDb=.6;else if(drift==='pad tuning')original.tuneSemitones=.75;else if(drift==='pad choke')original.chokeGroup=4;else if(drift==='layer order')original.velocityLayers!.reverse();else if(drift==='layer band')original.velocityLayers![0].lower=.01;else if(drift==='layer gain')original.velocityLayers![0].gainDb=-.25;else if(drift==='layer tuning')original.velocityLayers![0].tuneSemitones=.5;else if(drift==='layer name')original.velocityLayers![0].name='Changed literal layer';else if(drift==='peer pad')rack.pads.find(row=>row.note===127)!.gainDb=-3;else if(drift==='device creator')project.devices[deviceId].createdBy='changed-creator';else if(drift==='stored state')project.devices[deviceId].presetName='Changed stored preset';else if(drift==='parameter descriptor')project.devices[deviceId].parameters.gain.name='Changed stored descriptor';else if(drift==='owner order')project.tracks[ownerId].deviceIds.reverse();else if(drift==='owner creator')project.tracks[ownerId].createdBy='changed-owner-creator';else if(drift==='root order')project.trackOrder.reverse();else if(drift==='asset metadata')project.assets[original.assetId].sha256='c'.repeat(64);else if(drift==='automation point')project.automationLanes[laneId].points[targetId].value+=.25;else project.sidechains[routeId].enabled=!project.sidechains[routeId].enabled;
    });await refuse(value,id);
  });
  for(const subject of ['device settings','context settings','context owner','project name','variant name','pad note identity']as const)it('refuses altered captured '+subject+' before producer emission',async()=>{
    const id=await prepared(),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1);
    if(subject==='device settings')capture.device.drumRack!.pads.find(row=>row.note===36)!.gainDb=.6;else if(subject==='context settings')capture.context.devices.find(row=>row.id===deviceId)!.drumRack!.pads.find(row=>row.note===36)!.chokeGroup=4;else if(subject==='context owner')capture.context.tracks.find(row=>row.id===ownerId)!.name='Changed captured owner';else if(subject==='project name')capture.projectName='Changed capture';else if(subject==='variant name')capture.variantName='Changed capture';else capture.padNote=37;
    expect(()=>producerFunction()(capture,l.project,l.variant,.14,.24)).toThrow();
  });

  for(const field of ['project revision','variant revision','project creation','variant creation','variant status','project name','variant name']as const)it('refuses changed active '+field+' before producing velocity band',async()=>{
    const id=await prepared(),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1),project=structuredClone(l.project),variant=structuredClone(l.variant);
    if(field==='project revision')project.revision++;else if(field==='variant revision')variant.revision++;else if(field==='project creation')project.createdAt='2026-10-10T10:00:00.000Z';else if(field==='variant creation')variant.createdAt='2026-10-10T10:00:00.000Z';else if(field==='variant status')variant.status='discarded';else if(field==='project name')project.name='Changed active project';else variant.name='Changed active variant';expect(()=>producerFunction()(capture,project,variant,.14,.24)).toThrow();
  });
  for(const mode of ['missing rack','missing pad note','missing source','duplicate notes','excess layers','unknown pad field','device creator','owner membership','master identity']as const)it('refuses incomplete '+mode+' comparison before capture',async()=>{
    const id=await prepared(),l=await local(id),context=l.review.comparison.variantDeviceBypassEditContext!,device=context.devices.find(row=>row.id===deviceId)!,original=device.drumRack!.pads.find(row=>row.note===36)!;
    if(mode==='missing rack')delete device.drumRack;else if(mode==='missing pad note')delete(original as Partial<DrumRackPad>).note;else if(mode==='missing source')delete(original as Partial<DrumRackPad>).assetId;else if(mode==='duplicate notes')device.drumRack!.pads.push(structuredClone(original));else if(mode==='excess layers')original.velocityLayers=Array.from({length:9},(_,index)=>({...structuredClone(original.velocityLayers![0]),lower:index/9,upper:(index+1)/9}));else if(mode==='unknown pad field')Object.assign(original,{injected:true});else if(mode==='device creator')device.createdBy='';else if(mode==='owner membership')context.tracks.find(row=>row.id===device.trackId)!.deviceIds=[];else context.masterId='missing-master';
    expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,36,1)).toThrow();
  });
  for(const field of ['project revision','variant revision','variant snapshot','comparison hash']as const)it('refuses stale '+field+' observed request without effects',async()=>{
    const id=await prepared(),value=await request(id);if(field==='project revision')value.expectedProject.revision++;else if(field==='variant revision')value.expectedVariant.revision++;else if(field==='variant snapshot')value.expectedVariant.snapshotAssetId='missing-snapshot';else value.expectedComparison.stateSha256='d'.repeat(64);await refuse(value,id);
  });
  for(const boundary of ['main','branch']as const)it('refuses queued '+boundary+' drift before velocity band installation',async()=>{
    const id=await prepared(),value=await request(id),queue=projects as unknown as {mutateProject:(key:string,action:()=>Promise<void>)=>Promise<void>};
    let release!:()=>void,start!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),entered=new Promise<void>(resolve=>{start=resolve;});const blocker=queue.mutateProject('branch:'+id,async()=>{start();await gate;});await entered;
    const pending=projects.manageHumanVariants(value);if(boundary==='main')changeStoredMain(project=>{project.lyrics+=' queued change';});else changeBranch(id,project=>{pad(project).chokeGroup=4;});
    const before=structuredClone(privateBranch(id).current),calls=journal.appendTransaction.mock.calls.length,written=writes.mock.calls.length,prepares=audio.prepareProject.mock.calls.length;release();await blocker;
    expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.devices).toEqual(before.devices);expect((await projects.getBranch(id))!.tracks).toEqual(before.tracks);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(writes.mock.calls).toHaveLength(written);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);
  });
  it('serializes duplicate captured velocity band so exactly one commits',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,responses=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='committed')).toHaveLength(1);expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='conflict')).toHaveLength(1);preserved(before,(await projects.getBranch(id))!,.14,.24);
  });


  for(const index of [0,1,2,3,4,5,6,7])it('edits explicit saved layer position '+index+' in reversed layer order only',async()=>{
    changeStoredMain(project=>{pad(project).velocityLayers!.reverse();});
    const id=await prepared(),l=await local(id),before=(await projects.getBranch(id))!,capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,index),gap=(capture.layer.upper-capture.layer.lower)/4,lower=capture.layer.lower+gap,upper=capture.layer.upper-gap,value=producerFunction()(capture,l.project,l.variant,lower,upper);
    expect(capture.layerIndex).toBe(index);expect(capture.layer).toEqual(layer(before,36,index));expect(value.layerIndex).toBe(index);expect(value.expectedLayer).toEqual(layer(before,36,index));expect(value.expectedPad).toEqual(pad(before));
    expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,lower,upper,deviceId,36,index);
  });
  for(const[label,layerIndex]of [['undefined',undefined],['null',null],['string','1'],['negative',-1],['8',8],['fraction',.5],['true',true],['false',false],['object',{}],['NaN',NaN],['infinity',Infinity]]as const)it('refuses invalid captured layer position '+label+' without fallback',async()=>{
    const id=await prepared(),value=await request(id);await refuse({...value,layerIndex},id);const l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,36,layerIndex as never)).toThrow();
    const capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1);capture.layerIndex=layerIndex as never;expect(()=>producerFunction()(capture,l.project,l.variant,.14,.24)).toThrow();
  });
  for(const field of ['reference','lower','upper','gain','tuning','name','name absence']as const)it('refuses altered full layer '+field+' in Main and producer',async()=>{
    const id=await prepared(),value=await request(id),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1);
    const alter=(original:NonNullable<DrumRackPad['velocityLayers']>[number])=>{if(field==='reference')original.assetId='changed_layer_reference';else if(field==='lower')original.lower=.126;else if(field==='upper')original.upper=.249;else if(field==='gain')original.gainDb=.75;else if(field==='tuning')original.tuneSemitones=.5;else if(field==='name')original.name='Changed captured layer';else delete original.name;};
    alter(value.expectedLayer);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);alter(capture.layer);expect(()=>producerFunction()(capture,l.project,l.variant,.14,.24)).toThrow();
  });
  for(const field of ['assetId','lower','upper']as const)it('refuses missing required layer '+field+' originals before effects',async()=>{
    const id=await prepared(),value=await request(id),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1);
    delete(value.expectedLayer as Record<string,unknown>)[field];expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);delete(capture.layer as Record<string,unknown>)[field];expect(()=>producerFunction()(capture,l.project,l.variant,.14,.24)).toThrow();
  });
  it('refuses an unknown field in the complete captured layer',async()=>{
    const id=await prepared(),value=await request(id);await refuse({...value,expectedLayer:{...value.expectedLayer,injected:true}},id);const l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1);Object.assign(capture.layer,{injected:true});expect(()=>producerFunction()(capture,l.project,l.variant,.14,.24)).toThrow();
  });
  it('refuses a changed captured layer position without rewriting identity',async()=>{
    const id=await prepared(),value=await request(id),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1);await refuse({...value,layerIndex:2},id);capture.layerIndex=2;expect(()=>producerFunction()(capture,l.project,l.variant,.14,.24)).toThrow();
  });

  it('moves one complete saved band into a gap atomically without reordering peers',async()=>{
    changeStoredMain(project=>{const current=pad(project).velocityLayers!;pad(project).velocityLayers=[{...current[0],lower:.7,upper:.8},{...current[1],lower:.2,upper:.3},{...current[2],lower:0,upper:.1}];});
    const id=await prepared(),l=await local(id),before=(await projects.getBranch(id))!,capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1),value=producerFunction()(capture,l.project,l.variant,.4,.5);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after,.4,.5);
    await projects.undo(projectId);expect((await projects.getBranch(id))!.devices).toEqual(before.devices);await projects.redo(projectId);expect((await projects.getBranch(id))!.devices).toEqual(after.devices);
  });
});
