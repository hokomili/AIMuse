import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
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

type DrumPadSourceEditRequest = Extract<HumanVariantRequest, { action: 'edit-drum-pad-source' }>;
describe('captured branch Drum Rack pad base-WAV selection with complete saved originals', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, ownerId: string, laneId: string, deviceLaneId: string, deviceId: string, targetId: string, devicePointId: string, routeId: string, peerRouteId: string;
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
    evidenceRoot = process.env.AIMUSE_VARIANT_DRUM_PAD_SOURCE_EDIT_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-drum-pad-source-edit-')); await mkdir(root, { recursive: true });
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
  async function request(id: string, targetDeviceId = deviceId, padNote = 36, assetId=proposedAssetId): Promise<DrumPadSourceEditRequest> {
    const comparison = await compare(id), context = comparison.variantDrumSourceContext??independentSourceContext(privateBranch(id).current);
    const device = context.deviceContext.devices.find(row => row.id === targetDeviceId)!, pad = device.drumRack?.pads.find(pad=>pad.note===padNote) ?? originalPad;
    const source=context.sources.find(row=>row.assetId===assetId)??context.sources.find(row=>row.assetId===proposedAssetId)!;
    return { action: 'edit-drum-pad-source', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedDrumPadSourceEdit: structuredClone(context), expectedDevice: structuredClone(device), padNote, expectedPad: structuredClone(pad),assetId,expectedSource:structuredClone(source) };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantDrumPadSourceEditDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantDrumPadSourceEditDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantDrumPadSourceEditRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantDrumPadSourceEditRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }

  function changeBranch(id: string, change: (project: AIMuseProject) => void) {
    const branch = privateBranch(id), graph = structuredClone(branch.current); change(graph); branch.current = graph;
  }
  function preserved(before:AIMuseProject,after:AIMuseProject,targetDeviceId=deviceId,padNote=36){
    for(const key of ['name','lyrics','settings','tracks','trackOrder','clips','takeLanes','compSegments','sends','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables','automationLanes','sidechains']as const)expect(after[key],key).toEqual(before[key]);
    const devices=structuredClone(before.devices),original=devices[targetDeviceId],rack=original.drumRack!;
    rack.pads.find(pad=>pad.note===padNote)!.assetId=proposedAssetId;original.revision++;original.updatedAt=nowIso();original.updatedBy=HUMAN_ACTOR.id;expect(after.devices).toEqual(devices);
  }
  const pad=(project:AIMuseProject,note=36)=>project.devices[deviceId].drumRack!.pads.find(row=>row.note===note)!;

  it('[488 baseline] admits only the strict captured existing Drum Rack pad source packet',async()=>{
    const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedDrumPadSourceEdit','expectedDevice','padNote','expectedPad','assetId','expectedSource'].sort());
  });
  it('[488 baseline] captures detached full pad settings and independent producer packets',async()=>{
    const id=await prepared(),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36),before=structuredClone(capture),producer=producerFunction(),a=producer(capture,l.project,l.variant,proposedAssetId),b=producer(capture,l.project,l.variant,proposedAssetId);
    expect(capture.context).toEqual(l.review.comparison.variantDrumSourceContext);expect(capture.device).toEqual(capture.context.deviceContext.devices.find(row=>row.id===deviceId));expect(capture.pad).toEqual(pad((await projects.getBranch(id))!));expect(capture.padNote).toBe(36);expect(a).toEqual(b);expect(capture).toEqual(before);
    a.expectedPad.gainDb=-2;a.expectedDevice.drumRack!.pads.find(row=>row.note===36)!.chokeGroup=8;a.expectedDrumPadSourceEdit.deviceContext.devices[0].name='Changed detached packet';
    expect(capture).toEqual(before);expect(b).toEqual(producer(capture,l.project,l.variant,proposedAssetId));expect(a).not.toEqual(b);
  });
  it('selects one HUMAN recorded pad base WAV with independent complete-state history and retained bytes',async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,mainBefore=structuredClone(main()),bytes=await snapshotBytes(),value=await request(id,deviceId);
    const dispatcher=projects as unknown as {applyBranchUnlocked:(id:string,transaction:ProjectTransaction,actor:typeof HUMAN_ACTOR,observation:DrumPadSourceEditRequest)=>Promise<unknown>},applied=vi.spyOn(dispatcher,'applyBranchUnlocked');
    vi.advanceTimersByTime(1000);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);
    expect(applied).toHaveBeenCalledTimes(1);const[appliedId,tx,actor,observed]=applied.mock.calls[0];expect(appliedId).toBe(id);expect(actor).toEqual(HUMAN_ACTOR);expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.clientOperationId).toMatch(/^human-variant-drum-pad-source-edit_/);
    const expectedRack=structuredClone(before.devices[deviceId].drumRack!);expectedRack.pads.find(row=>row.note===36)!.assetId=proposedAssetId;expect(tx.operations).toEqual([{kind:'device.update',deviceId,changes:{drumRack:expectedRack},expectedRevision:before.devices[deviceId].revision,expectedDeviceCreatedAt:before.devices[deviceId].createdAt,expectedDrumSource:captureDrumSourceReference(before.assets[proposedAssetId])}]);expect(observed).toEqual(value);
    for(const field of ['tracks','devices','automationLanes','sidechains','lyrics','settings']as const)expect(main()[field]).toEqual(mainBefore[field]);
    const snapshotId=main().variants[id].snapshotAssetId!,added=Object.keys(main().assets).filter(key=>!Object.hasOwn(mainBefore.assets,key));expect(added).toEqual([snapshotId]);expect(main().assets).toEqual({...mainBefore.assets,[snapshotId]:main().assets[snapshotId]});
    for(const[path,sha]of Object.entries(bytes))expect((await snapshotBytes())[path]).toBe(sha);
    await projects.undo(projectId);const restored=(await projects.getBranch(id))!;for(const key of ['devices','tracks','automationLanes','sidechains','assets']as const)expect(restored[key]).toEqual(before[key]);
    await projects.redo(projectId);const redone=(await projects.getBranch(id))!;for(const key of ['devices','tracks','automationLanes','sidechains','assets']as const)expect(redone[key]).toEqual(after[key]);
  });
  for(const note of [0,36,127])it('changes base WAV for explicit recorded MIDI pad note '+note+' retaining original order',async()=>{
    const id=await prepared(),l=await local(id),before=(await projects.getBranch(id))!,capture=captureFunction()(l.review,l.project,l.variant,deviceId,note),value=producerFunction()(capture,l.project,l.variant,proposedAssetId);expect(value.padNote).toBe(note);expect(value.expectedPad.note).toBe(note);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,deviceId,note);
  });

  for(const note of [0,63,127])it('retains all128 unsorted pads and112 parameters while changing base WAV at note '+note,async()=>{
    changeStoredMain(project=>{project.devices[deviceId].drumRack={pads:Array.from({length:128},(_,index)=>({...structuredClone(originalPad),note:127-index}))};for(let index=0;index<112;index++){const key='complete_'+index;project.devices[deviceId].parameters[key]={id:key,name:'Recorded '+index,value:.125,defaultValue:0,min:-1,max:1,automatable:true};}});
    const id=await prepared(),l=await local(id),before=(await projects.getBranch(id))!,capture=captureFunction()(l.review,l.project,l.variant,deviceId,note),value=producerFunction()(capture,l.project,l.variant,proposedAssetId);expect(capture.device.drumRack!.pads).toHaveLength(128);expect(Object.keys(capture.device.parameters).length).toBeGreaterThan(100);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,deviceId,note);
  });
  for(const mode of ['pad tuning','choke','layers','empty layers','layer name','layer gain','layer tuning']as const)it('captures optional '+mode+' absence exactly',async()=>{
    changeStoredMain(project=>{const original=pad(project);if(mode==='pad tuning')delete original.tuneSemitones;else if(mode==='choke')delete original.chokeGroup;else if(mode==='layers')delete original.velocityLayers;else if(mode==='empty layers')original.velocityLayers=[];else for(const layer of original.velocityLayers!){if(mode==='layer name')delete layer.name;else if(mode==='layer gain')delete layer.gainDb;else delete layer.tuneSemitones;}});
    const id=await prepared(),l=await local(id),before=(await projects.getBranch(id))!,capture=captureFunction()(l.review,l.project,l.variant,deviceId,36),value=producerFunction()(capture,l.project,l.variant,proposedAssetId);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it('captures absent optional gain and restores its absence through Undo',async()=>{
    changeStoredMain(project=>{delete pad(project).gainDb;});const id=await prepared(),l=await local(id),before=(await projects.getBranch(id))!,capture=captureFunction()(l.review,l.project,l.variant,deviceId,36),value=producerFunction()(capture,l.project,l.variant,proposedAssetId);expect(Object.hasOwn(capture.pad,'gainDb')).toBe(false);expect(Object.hasOwn(value.expectedPad,'gainDb')).toBe(false);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);
    await projects.undo(projectId);expect((await projects.getBranch(id))!.devices).toEqual(before.devices);expect(Object.hasOwn(pad((await projects.getBranch(id))!),'gainDb')).toBe(false);await projects.redo(projectId);expect((await projects.getBranch(id))!.devices).toEqual(after.devices);
  });
  for(const kind of ['audio', 'master']as const)it('edits an existing Drum Rack on eligible '+kind+' owner',async()=>{
    changeStoredMain(project=>{if(kind==='master'){project.tracks[ownerId].deviceIds=project.tracks[ownerId].deviceIds.filter(id=>id!==deviceId);project.tracks[masterId].deviceIds.push(deviceId);project.devices[deviceId].trackId=masterId;}else project.tracks[ownerId].kind=kind;});
    const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  for(const kind of ['folder','midi']as const)it('refuses ineligible '+kind+' owner without effects',async()=>{
    const id=await prepared();changeBranch(id,project=>{project.tracks[ownerId].kind=kind;});await refuse(await request(id),id);const l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,36)).toThrow();
  });
  for(const[label,padNote]of [['negative',-1], ['128',128], ['fraction',.5]]as const)it('refuses invalid captured MIDI pad note '+label+' without fallback',async()=>{
    const id=await prepared(),value=await request(id);await refuse({...value,padNote},id);const l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,padNote as never)).toThrow();
  });
  it('rejects every caller-only authority key before effects', async () => {
    const id = await prepared();
    const keys = ['actor', 'transaction', 'operations', 'device', 'changes', 'drumRack', 'pads', 'velocityLayers', 'note', 'gainDb', 'layerIndex', 'expectedLayer'];
    const extras = Object.fromEntries(keys.map(field => [field, {}]));
    const packet = withRejectedAuthority(await request(id), extras);
    await refuse(packet, id);
  });
  for(const field of ['action','expectedProject','expectedVariant','expectedComparison','expectedDrumPadSourceEdit','expectedDevice','padNote','expectedPad','assetId','expectedSource']as const)it('refuses missing strict '+field+' guard before effects',async()=>{
    const id=await prepared(),value=await request(id),incomplete={...value}as Record<string,unknown>;delete incomplete[field];expect(common.HumanVariantRequestSchema.safeParse(incomplete).success).toBe(false);await refuse(incomplete,id);
  });
  for(const mode of ['empty pads', 'missing selected note'] as const)it('refuses '+mode+' without configuring a substitute pad',async()=>{
    const id=await prepared();changeBranch(id,project=>{const device=project.devices[deviceId];if(mode==='empty pads')device.drumRack!.pads=[];else device.drumRack!.pads=device.drumRack!.pads.filter(row=>row.note!==36);});
    const value=await request(id);await refuse(value,id);const l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,36)).toThrow();
  });
  it('refuses an absent recorded device identity without effects',async()=>{const id=await prepared(),value=await request(id);value.expectedDevice.id='absent-device';await refuse(value,id);});
  for(const field of ['note', 'layer name']as const)it('refuses altered full pad '+field+' in Main and producer',async()=>{
    const id=await prepared(),value=await request(id),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36);
    const alter=(original:DrumRackPad)=>{if(field==='note')original.note=37;else original.velocityLayers![0].name='Changed recorded layer';};
    alter(value.expectedPad);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);alter(capture.pad);expect(()=>producerFunction()(capture,l.project,l.variant,proposedAssetId)).toThrow();
  });
  it('refuses unknown fields in a full pad original before effects',async()=>{
    const id=await prepared(),value=await request(id);await refuse({...value,expectedPad:{...value.expectedPad,injected:true}},id);const l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36);Object.assign(capture.pad,{injected:true});expect(()=>producerFunction()(capture,l.project,l.variant,proposedAssetId)).toThrow();
  });

  for(const drift of ['pad reference', 'pad gain']as const)it('refuses captured '+drift+' drift preserving legitimate changes',async()=>{
    const id=await prepared(),value=await request(id);changeBranch(id,project=>{const rack=project.devices[deviceId].drumRack!,original=pad(project);
      if(drift==='pad reference')original.assetId=rack.pads.find(row=>row.note===0)!.assetId;else original.gainDb=.6;
    });await refuse(value,id);
  });
  for(const subject of ['device settings', 'context settings', 'pad note identity']as const)it('refuses altered captured '+subject+' before producer emission',async()=>{
    const id=await prepared(),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36);
    if(subject==='device settings')capture.device.drumRack!.pads.find(row=>row.note===36)!.gainDb=.6;else if(subject==='context settings')capture.context.deviceContext.devices.find(row=>row.id===deviceId)!.drumRack!.pads.find(row=>row.note===36)!.chokeGroup=4;else capture.padNote=37;
    expect(()=>producerFunction()(capture,l.project,l.variant,proposedAssetId)).toThrow();
  });

  for(const field of ['project revision','variant revision','project creation','variant creation','variant status','project name','variant name']as const)it('refuses changed active '+field+' before producing pad base-WAV selection',async()=>{
    const id=await prepared(),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36),project=structuredClone(l.project),variant=structuredClone(l.variant);
    if(field==='project revision')project.revision++;else if(field==='variant revision')variant.revision++;else if(field==='project creation')project.createdAt='2026-10-10T10:00:00.000Z';else if(field==='variant creation')variant.createdAt='2026-10-10T10:00:00.000Z';else if(field==='variant status')variant.status='discarded';else if(field==='project name')project.name='Changed active project';else variant.name='Changed active variant';expect(()=>producerFunction()(capture,project,variant,proposedAssetId)).toThrow();
  });
  for(const mode of ['missing rack', 'master identity']as const)it('refuses incomplete '+mode+' comparison before capture',async()=>{
    const id=await prepared(),l=await local(id),context=l.review.comparison.variantDeviceBypassEditContext!,device=context.devices.find(row=>row.id===deviceId)!;
    if(mode==='missing rack')delete device.drumRack;else context.masterId='missing-master';
    expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,36)).toThrow();
  });
  it('serializes duplicate captured pad base-WAV selection so exactly one commits',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,responses=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='committed')).toHaveLength(1);expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='conflict')).toHaveLength(1);preserved(before,(await projects.getBranch(id))!);
  });
  it('changes the sole recorded pad base WAV keeping its full layers through UndoRedo',async()=>{
    changeStoredMain(project=>{project.devices[deviceId].drumRack!.pads=[structuredClone(originalPad)];});
    const id=await prepared(),l=await local(id),before=(await projects.getBranch(id))!,capture=captureFunction()(l.review,l.project,l.variant,deviceId,36),value=producerFunction()(capture,l.project,l.variant,proposedAssetId);
    expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expect(after.devices[deviceId].drumRack!.pads).toHaveLength(1);expect(pad(after).assetId).toBe(proposedAssetId);expect(pad(after).velocityLayers).toEqual(originalPad.velocityLayers);preserved(before,after);
    const fresh=await local(id),recaptured=captureFunction()(fresh.review,fresh.project,fresh.variant,deviceId,36);expect(recaptured.pad).toEqual(pad(after));expect(()=>producerFunction()(recaptured,fresh.project,fresh.variant,proposedAssetId)).toThrow();
    await projects.undo(projectId);expect((await projects.getBranch(id))!.devices).toEqual(before.devices);await projects.redo(projectId);expect((await projects.getBranch(id))!.devices).toEqual(after.devices);
  });
  it('changes one pad base WAV while preserving peers with shared base and layer assets and exact optional metadata',async()=>{
    changeStoredMain(project=>{const rack=project.devices[deviceId].drumRack!;rack.pads[0].assetId=originalPad.assetId;rack.pads[0].velocityLayers=structuredClone(originalPad.velocityLayers);delete rack.pads[0].gainDb;delete rack.pads[0].tuneSemitones;delete rack.pads[0].chokeGroup;rack.pads[2].assetId=originalPad.assetId;rack.pads[2].gainDb=0;rack.pads[2].tuneSemitones=0;rack.pads[2].chokeGroup=0;});
    const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it('exposes detached complete recorded WAV choices in asset record order',async()=>{
    const id=await prepared(),comparison=await compare(id),context=comparison.variantDrumSourceContext!;
    expect(context).toEqual(independentSourceContext(privateBranch(id).current));expect(context.deviceContext).toEqual(comparison.variantDeviceBypassEditContext);expect(context.sources).toHaveLength(4);expect(common.HumanVariantDrumSourceContextSchema.safeParse(context).success).toBe(true);
    const expected=structuredClone(context);context.sources[0].name='Changed detached observation';context.deviceContext.devices[0].name='Changed detached device';expect((await compare(id)).variantDrumSourceContext).toEqual(expected);expect(independentSourceContext(privateBranch(id).current)).toEqual(expected);
  });
  it('refuses unchanged base WAV without preparation or producer emission',async()=>{
    const id=await prepared(),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36);await refuse(await request(id,deviceId,36,originalPad.assetId),id);expect(()=>producerFunction()(capture,l.project,l.variant,originalPad.assetId)).toThrow();
  });
  for(const[label,assetId]of [['undefined',undefined],['null',null],['number',36],['true',true],['false',false],['object',{}],['array',[]],['empty',''],['blank',' '],['overlong','a'.repeat(241)],['unrecorded','valid_but_unrecorded'],['string note','36']]as const)it('refuses proposed existing WAV identity '+label+' without fallback',async()=>{
    const id=await prepared(),value=await request(id);await refuse({...value,assetId},id);const l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36);expect(()=>producerFunction()(capture,l.project,l.variant,assetId as never)).toThrow();
  });
  for(const kind of ['audio','audition']as const)for(const mimeType of ['audio/wav','Audio/x-WAV','audio/wave'])it('selects existing '+kind+' '+mimeType+' preserving the raw source and all original settings',async()=>{
    changeStoredMain(project=>{project.assets[proposedAssetId].kind=kind;project.assets[proposedAssetId].mimeType=mimeType;project.assets[proposedAssetId].name=' Raw <script> WAV &🙂 \n';});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(value.expectedSource.mimeType).toBe(mimeType);expect(value.expectedSource.name).toBe(before.assets[proposedAssetId].name);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(after.assets[proposedAssetId]).toEqual(before.assets[proposedAssetId]);
  });
  for(const field of ['sampleRate','channels','durationSamples']as const)it('retains absent optional selected source '+field+' without inventing metadata',async()=>{
    changeStoredMain(project=>{delete project.assets[proposedAssetId][field];});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(value.expectedSource.reference[field]).toBeUndefined();expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(Object.hasOwn(after.assets[proposedAssetId],field)).toBe(false);
  });
  for(const field of ['name','mimeType','revision','kind','createdAt','createdBy','sha256','byteLength','sampleRate','channels','durationSamples','catalog order']as const)it('refuses captured proposed WAV '+field+' drift before effects',async()=>{
    const id=await prepared(),value=await request(id);changeBranch(id,project=>{const asset=project.assets[proposedAssetId];if(field==='name')asset.name='Changed recorded WAV';else if(field==='mimeType')asset.mimeType='audio/wave';else if(field==='revision')asset.revision++;else if(field==='kind')asset.kind='audio';else if(field==='createdAt')asset.createdAt='2026-10-10T10:00:00.000Z';else if(field==='createdBy')asset.createdBy='changed-source-creator';else if(field==='sha256')asset.sha256='a'.repeat(64);else if(field==='byteLength')asset.byteLength++;else if(field==='sampleRate')asset.sampleRate=48000;else if(field==='channels')asset.channels=2;else if(field==='durationSamples')asset.durationSamples=4096;else project.assets={[proposedAssetId]:asset,...Object.fromEntries(Object.entries(project.assets).filter(([key])=>key!==proposedAssetId))};});await refuse(value,id);
  });
  for(const field of ['name','mimeType','assetId','revision','kind','createdAt','createdBy','sha256','byteLength','sampleRate','channels','durationSamples']as const)it('refuses caller-altered selected WAV original '+field+' before effects',async()=>{
    const id=await prepared(),value=await request(id),source=value.expectedSource; if(field==='name')source.name='Altered original';else if(field==='mimeType')source.mimeType='audio/wave';else if(field==='assetId')source.assetId=originalPad.assetId;else if(field==='revision')source.reference.revision++;else if(field==='kind')source.reference.kind='audio';else if(field==='createdAt')source.reference.createdAt='2026-10-10T10:00:00.000Z';else if(field==='createdBy')source.reference.createdBy='altered-original-creator';else if(field==='sha256')source.reference.sha256='b'.repeat(64);else if(field==='byteLength')source.reference.byteLength++;else if(field==='sampleRate')source.reference.sampleRate=48000;else if(field==='channels')source.reference.channels=2;else source.reference.durationSamples=4096;expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);
  });
  for(const field of ['name','reference','identity','choice order']as const)it('refuses altered captured WAV catalog '+field+' before producer emission',async()=>{
    const id=await prepared(),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36);if(field==='name')capture.context.sources[0].name='Changed capture';else if(field==='reference')capture.context.sources[0].reference.sha256='b'.repeat(64);else if(field==='identity')capture.context.sources[0].assetId='changed_source_identity';else capture.context.sources.reverse();expect(()=>producerFunction()(capture,l.project,l.variant,proposedAssetId)).toThrow();
  });
  for(const mode of ['missing catalog','empty catalog','duplicate source','unknown source field','unknown reference field','device context disagreement']as const)it('refuses '+mode+' comparison before source capture',async()=>{
    const id=await prepared(),l=await local(id),context=l.review.comparison.variantDrumSourceContext!;if(mode==='missing catalog')delete l.review.comparison.variantDrumSourceContext;else if(mode==='empty catalog')context.sources=[];else if(mode==='duplicate source')context.sources.push(structuredClone(context.sources[0]));else if(mode==='unknown source field')Object.assign(context.sources[0],{externalPath:'caller-path'});else if(mode==='unknown reference field')Object.assign(context.sources[0].reference,{operations:[]});else context.deviceContext.devices[0].name='Disagreed recorded device';expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,36)).toThrow();
  });
  for(const mode of ['unsupported chosen kind','non-WAV chosen MIME','missing chosen asset','indexed chosen identity','missing current base WAV']as const)it('refuses '+mode+' after captured source selection without effects',async()=>{
    const id=await prepared(),value=await request(id);changeBranch(id,project=>{if(mode==='unsupported chosen kind')project.assets[proposedAssetId].kind='plugin-state';else if(mode==='non-WAV chosen MIME')project.assets[proposedAssetId].mimeType='application/octet-stream';else if(mode==='missing chosen asset')delete project.assets[proposedAssetId];else if(mode==='indexed chosen identity')project.assets[proposedAssetId].id='mismatched_source_identity';else project.assets[originalPad.assetId].mimeType='application/octet-stream';});await refuse(value,id);
  });
  it('refuses missing current base WAV originals even with a valid alternative choice',async()=>{
    changeStoredMain(project=>{project.assets[originalPad.assetId].mimeType='application/octet-stream';});const id=await prepared(),l=await local(id);expect(l.review.comparison.variantDrumSourceContext!.sources.some(source=>source.assetId===originalPad.assetId)).toBe(false);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,36)).toThrow();await refuse(await request(id),id);
  });
});
