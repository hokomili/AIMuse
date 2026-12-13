import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { captureDrumSourceReference, createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject, type ProjectTransaction, type DrumRackPad } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantRequest, HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type DrumLayerSourceEditRequest = Extract<HumanVariantRequest, { action: 'edit-drum-layer-source' }>;
describe('captured branch Drum Rack velocity-layer WAV selection with complete saved originals', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, laneId: string, deviceLaneId: string, deviceId: string, targetId: string, devicePointId: string, routeId: string, peerRouteId: string;
  let originalPad: DrumRackPad, proposedAssetId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-10T12:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_DRUM_LAYER_SOURCE_EDIT_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-drum-layer-source-edit-')); await mkdir(root, { recursive: true });
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }),
      prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]); state = projects as unknown as typeof state;
    const project = createProject('song'); project.name = 'Main originals stay'; project.lyrics = 'Literal lyrics &🙂 stay.\n';
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!, owner = Object.values(project.tracks).find(track => track.kind === 'instrument')!;
    master.name = ' Master <img src=x> &🙂 \n'; owner.name = ' Owner original &🙂 \n';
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
    proposedAssetId=createId('asset');project.assets[proposedAssetId]={...project.assets[baseAssetId],id:proposedAssetId,kind:'audition',name:'Chosen recorded <img src=x> WAV &🙂',mimeType:'AUDIO/X-WAV',sampleRate:44100,channels:1,durationSamples:8192};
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
  function independentSourceContext(project:AIMuseProject): common.HumanVariantDrumSourceContext {
    const deviceContext=common.buildHumanVariantDeviceBypassEditContext(project)!;
    const sources=Object.values(project.assets).filter(asset=>['audio','audition'].includes(asset.kind)&&['audio/wav','audio/x-wav','audio/wave'].includes(asset.mimeType.toLowerCase())).map(asset=>({...captureDrumSourceReference(asset),name:asset.name,mimeType:asset.mimeType}));
    return {deviceContext,sources};
  }
  async function request(id: string, targetDeviceId = deviceId, padNote = 36, layerIndex = 1, assetId=proposedAssetId): Promise<DrumLayerSourceEditRequest> {
    const comparison = await compare(id), context = comparison.variantDrumSourceContext??independentSourceContext(privateBranch(id).current);
    const device = context.deviceContext.devices.find(row => row.id === targetDeviceId)!, pad = device.drumRack?.pads.find(pad=>pad.note===padNote) ?? originalPad;
    const layer = pad.velocityLayers?.[layerIndex] ?? originalPad.velocityLayers![1];
    const source=context.sources.find(row=>row.assetId===assetId)??context.sources.find(row=>row.assetId===proposedAssetId)!;
    return { action: 'edit-drum-layer-source', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedDrumLayerSourceEdit: structuredClone(context), expectedDevice: structuredClone(device), padNote, expectedPad: structuredClone(pad),layerIndex,expectedLayer:structuredClone(layer),assetId,expectedSource:structuredClone(source) };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantDrumLayerSourceEditDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantDrumLayerSourceEditDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantDrumLayerSourceEditRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantDrumLayerSourceEditRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }




  function changeBranch(id: string, change: (project: AIMuseProject) => void) {
    const branch = privateBranch(id), graph = structuredClone(branch.current); change(graph); branch.current = graph;
  }
  function preserved(before:AIMuseProject,after:AIMuseProject,targetDeviceId=deviceId,padNote=36,layerIndex=1){
    for(const key of ['name','lyrics','settings','tracks','trackOrder','clips','takeLanes','compSegments','sends','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables','automationLanes','sidechains']as const)expect(after[key],key).toEqual(before[key]);
    const devices=structuredClone(before.devices),original=devices[targetDeviceId],rack=original.drumRack!;
    rack.pads.find(pad=>pad.note===padNote)!.velocityLayers![layerIndex].assetId=proposedAssetId;original.revision++;original.updatedAt=nowIso();original.updatedBy=HUMAN_ACTOR.id;expect(after.devices).toEqual(devices);
  }
  const pad=(project:AIMuseProject,note=36)=>project.devices[deviceId].drumRack!.pads.find(row=>row.note===note)!;


  it('[490 baseline] admits only the strict captured existing Drum Rack layer source packet', async () => {
    const id = await prepared(), value = await request(id); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedDrumLayerSourceEdit','expectedDevice','padNote','expectedPad','layerIndex','expectedLayer','assetId','expectedSource'].sort());
  });
  it('[490 baseline] captures detached full layer pad device catalog and producer packets', async () => {
    const id = await prepared(), l = await local(id), capture = captureFunction()(l.review, l.project, l.variant, deviceId, 36, 1), before = structuredClone(capture), produce = producerFunction(), a = produce(capture,l.project,l.variant,proposedAssetId), b = produce(capture,l.project,l.variant,proposedAssetId);
    expect(capture.context).toEqual(l.review.comparison.variantDrumSourceContext); expect(capture.layerIndex).toBe(1); expect(capture.layer).toEqual(pad((await projects.getBranch(id))!).velocityLayers![1]);
    a.expectedLayer.name='Detached changed name'; a.expectedPad.velocityLayers![1].gainDb=-12; a.expectedDrumLayerSourceEdit.sources[0].name='Detached catalog';
    expect(capture).toEqual(before); expect(b).toEqual(produce(capture,l.project,l.variant,proposedAssetId)); expect(a).not.toEqual(b);
  });
  it('selects one HUMAN layer WAV with canonical Core guard complete-state history and retained bytes', async () => {
    const id=await prepared(),before=(await projects.getBranch(id))!,mainBefore=structuredClone(main()),bytes=await snapshotBytes(),value=await request(id);
    const dispatcher=projects as unknown as {applyBranchUnlocked:(id:string,transaction:ProjectTransaction,actor:typeof HUMAN_ACTOR,observation:DrumLayerSourceEditRequest)=>Promise<unknown>},applied=vi.spyOn(dispatcher,'applyBranchUnlocked');
    vi.advanceTimersByTime(1000);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);
    expect(applied).toHaveBeenCalledTimes(1);const[appliedId,tx,actor,observed]=applied.mock.calls[0];expect(appliedId).toBe(id);expect(actor).toEqual(HUMAN_ACTOR);expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.clientOperationId).toMatch(/^human-variant-drum-layer-source-edit_/);
    const expectedRack=structuredClone(before.devices[deviceId].drumRack!);expectedRack.pads.find(row=>row.note===36)!.velocityLayers![1].assetId=proposedAssetId;expect(tx.operations).toEqual([{kind:'device.update',deviceId,changes:{drumRack:expectedRack},expectedRevision:before.devices[deviceId].revision,expectedDeviceCreatedAt:before.devices[deviceId].createdAt,expectedDrumSource:captureDrumSourceReference(before.assets[proposedAssetId])}]);expect(observed).toEqual(value);
    for(const field of ['tracks','devices','automationLanes','sidechains','lyrics','settings']as const)expect(main()[field]).toEqual(mainBefore[field]);
    for(const[path,sha]of Object.entries(bytes))expect((await snapshotBytes())[path]).toBe(sha);
    await projects.undo(projectId);const restored=(await projects.getBranch(id))!;for(const key of ['devices','tracks','automationLanes','sidechains','assets']as const)expect(restored[key]).toEqual(before[key]);
    await projects.redo(projectId);const redone=(await projects.getBranch(id))!;for(const key of ['devices','tracks','automationLanes','sidechains','assets']as const)expect(redone[key]).toEqual(after[key]);
  });
  for(const layerIndex of [0,1,2,3,4,5,6,7])it('changes only captured saved velocity-layer position '+layerIndex,async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id,deviceId,36,layerIndex);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,deviceId,36,layerIndex);
  });
  for(const mode of ['layer name','layer gain','layer tuning','pad fields']as const)it('retains absent optional '+mode+' while selecting a layer WAV',async()=>{
    changeStoredMain(project=>{const p=pad(project),layer=p.velocityLayers![1];if(mode==='layer name')delete layer.name;else if(mode==='layer gain')delete layer.gainDb;else if(mode==='layer tuning')delete layer.tuneSemitones;else{delete p.gainDb;delete p.tuneSemitones;delete p.chokeGroup;}});
    const id=await prepared(),before=(await projects.getBranch(id))!,l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId,36,1),value=producerFunction()(captured,l.project,l.variant,proposedAssetId);
    expect(value.expectedLayer).toEqual(pad(before).velocityLayers![1]);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  for(const layerIndex of [-1,8,.5,NaN])it('refuses invalid layer position '+String(layerIndex)+' before effects or producer emission',async()=>{
    const id=await prepared(),value=await request(id);value.layerIndex=layerIndex;await refuse(value,id);const l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,36,layerIndex)).toThrow();const capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1);capture.layerIndex=layerIndex;expect(()=>producerFunction()(capture,l.project,l.variant,proposedAssetId)).toThrow();
  });
  for(const mode of ['absent layers','empty layers','unrecorded position','missing current layer WAV']as const)it('refuses '+mode+' without creating a substitute layer',async()=>{
    const id=await prepared(),value=await request(id);changeBranch(id,project=>{const p=pad(project);if(mode==='absent layers')delete p.velocityLayers;else if(mode==='empty layers')p.velocityLayers=[];else if(mode==='unrecorded position')p.velocityLayers!.splice(1);else delete project.assets[p.velocityLayers![1].assetId];});await refuse(value,id);const l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,36,1)).toThrow();
  });
  for(const field of ['name','assetId','lower','upper','gainDb','tuneSemitones']as const)it('refuses caller-altered full layer '+field+' before effects and producer emission',async()=>{
    const id=await prepared(),value=await request(id),layer=value.expectedLayer;if(field==='name')layer.name='Altered recorded name';else if(field==='assetId')layer.assetId=proposedAssetId;else if(field==='lower')layer.lower+=.01;else if(field==='upper')layer.upper-=.01;else if(field==='gainDb')layer.gainDb=-10;else layer.tuneSemitones=-2;await refuse(value,id);
    const l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1);capture.layer=structuredClone(layer);expect(()=>producerFunction()(capture,l.project,l.variant,proposedAssetId)).toThrow();
  });
  for(const mode of ['layer order','layer name','layer band','peer layer','pad base','source reference','source order']as const)it('refuses saved '+mode+' drift preserving legitimate changes',async()=>{
    const id=await prepared(),value=await request(id);changeBranch(id,project=>{const p=pad(project),layer=p.velocityLayers![1];if(mode==='layer order')p.velocityLayers!.reverse();else if(mode==='layer name')layer.name='Legitimate revised name';else if(mode==='layer band')layer.lower+=.01;else if(mode==='peer layer')p.velocityLayers![0].gainDb=-5;else if(mode==='pad base')p.assetId=proposedAssetId;else if(mode==='source reference')project.assets[proposedAssetId].sha256='a'.repeat(64);else{const source=project.assets[proposedAssetId];delete project.assets[proposedAssetId];project.assets={ [proposedAssetId]:source,...project.assets};}});await refuse(value,id);
  });
  it('refuses the unchanged current layer WAV in Main and producer',async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id,deviceId,36,1,pad(before).velocityLayers![1].assetId);await refuse(value,id);const l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1);expect(()=>producerFunction()(capture,l.project,l.variant,value.assetId)).toThrow();
  });
  it('keeps a non-WAV pad base reference when the captured layer WAV and chosen WAV are available',async()=>{
    changeStoredMain(project=>{project.assets[pad(project).assetId].mimeType='audio/flac';});const id=await prepared(),before=(await projects.getBranch(id))!,l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36,1),value=producerFunction()(capture,l.project,l.variant,proposedAssetId);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it('serializes duplicate captured velocity-layer WAV selection so exactly one commits',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,responses=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='committed')).toHaveLength(1);expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='conflict')).toHaveLength(1);preserved(before,(await projects.getBranch(id))!);
  });

});
