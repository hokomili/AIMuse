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

type DrumPadCreationRequest = Extract<HumanVariantRequest, { action: 'create-drum-pad' }>;
describe('captured branch Drum Rack empty-pad assignment with complete saved originals', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, laneId: string, deviceLaneId: string, deviceId: string, targetId: string, devicePointId: string, routeId: string, peerRouteId: string;
  let proposedAssetId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-10T12:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_DRUM_PAD_CREATION_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-drum-pad-creation-')); await mkdir(root, { recursive: true });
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
  const newPad = (note = 48, assetId = proposedAssetId): DrumRackPad => ({ note, assetId, gainDb: 0 });
  async function request(id: string, targetDeviceId = deviceId, padNote = 48, assetId = proposedAssetId): Promise<DrumPadCreationRequest> {
    const comparison = await compare(id), context = comparison.variantDrumSourceContext ?? independentSourceContext(privateBranch(id).current);
    const device = context.deviceContext.devices.find(row => row.id === targetDeviceId)!;
    const source = context.sources.find(row => row.assetId === assetId) ?? context.sources.find(row => row.assetId === proposedAssetId)!;
    return { action: 'create-drum-pad', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedDrumPadCreation: structuredClone(context), expectedDevice: structuredClone(device), padNote, assetId, expectedSource: structuredClone(source) };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantDrumPadCreationDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantDrumPadCreationDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantDrumPadCreationRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantDrumPadCreationRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }




  function changeBranch(id: string, change: (project: AIMuseProject) => void) {
    const branch = privateBranch(id), graph = structuredClone(branch.current); change(graph); branch.current = graph;
  }
  function preserved(before: AIMuseProject, after: AIMuseProject, targetDeviceId = deviceId, padNote = 48, assetId = proposedAssetId) {
    for(const key of ['name','lyrics','settings','tracks','trackOrder','clips','takeLanes','compSegments','sends','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables','automationLanes','sidechains'] as const) expect(after[key],key).toEqual(before[key]);
    const devices = structuredClone(before.devices), original = devices[targetDeviceId];
    original.drumRack = { pads: [...(original.drumRack?.pads ?? []), newPad(padNote, assetId)].sort((a,b) => a.note-b.note) }; original.revision++; original.updatedAt = nowIso(); original.updatedBy = HUMAN_ACTOR.id; expect(after.devices).toEqual(devices);
  }
  function historyContents(actual: AIMuseProject, expected: AIMuseProject) {
    for (const key of ['name','lyrics','settings','tracks','trackOrder','clips','takeLanes','compSegments','sends','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables','automationLanes','sidechains','devices'] as const) expect(actual[key],key).toEqual(expected[key]);
  }
  const pad=(project:AIMuseProject,note=36)=>project.devices[deviceId].drumRack!.pads.find(row=>row.note===note)!;




  it('[494 baseline] admits only the strict captured empty Drum Rack pad packet', async () => {
    const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedDrumPadCreation','expectedDevice','padNote','assetId','expectedSource'].sort());
  });
  it('[494 baseline] captures detached full rack catalog and empty-note producer packets', async () => {
    const id=await prepared(),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,48),before=structuredClone(capture),produce=producerFunction(),a=produce(capture,l.project,l.variant,proposedAssetId),b=produce(capture,l.project,l.variant,proposedAssetId);
    expect(capture.context).toEqual(l.review.comparison.variantDrumSourceContext);expect(capture.device).toEqual(common.buildHumanVariantDeviceBypassEditContext((await projects.getBranch(id))!)!.devices.find(row=>row.id===deviceId));expect(capture.padNote).toBe(48);
    a.expectedDevice.drumRack!.pads[1].velocityLayers![0].gainDb=-12;a.expectedDrumPadCreation.sources[0].name='Detached catalog';a.expectedSource.reference.sha256='a'.repeat(64);expect(capture).toEqual(before);expect(b).toEqual(produce(capture,l.project,l.variant,proposedAssetId));expect(a).not.toEqual(b);
  });
  it('assigns one HUMAN pad with normal defaults numeric order Core guard and complete-state history',async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,mainBefore=structuredClone(main()),bytes=await snapshotBytes(),value=await request(id);
    const dispatcher=projects as unknown as {applyBranchUnlocked:(id:string,transaction:ProjectTransaction,actor:typeof HUMAN_ACTOR,observation:DrumPadCreationRequest)=>Promise<unknown>},applied=vi.spyOn(dispatcher,'applyBranchUnlocked');
    vi.advanceTimersByTime(1000);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);
    expect(applied).toHaveBeenCalledTimes(1);const[appliedId,tx,actor,observed]=applied.mock.calls[0];expect(appliedId).toBe(id);expect(actor).toEqual(HUMAN_ACTOR);expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.clientOperationId).toMatch(/^human-variant-drum-pad-creation_/);
    const rack=structuredClone(before.devices[deviceId].drumRack!);rack.pads.push(newPad());rack.pads.sort((a,b)=>a.note-b.note);
    expect(tx.operations).toEqual([{kind:'device.update',deviceId,changes:{drumRack:rack},expectedRevision:before.devices[deviceId].revision,expectedDeviceCreatedAt:before.devices[deviceId].createdAt,expectedDrumSource:captureDrumSourceReference(before.assets[proposedAssetId])}]);expect(observed).toEqual(value);expect(pad(after,48)).toEqual({note:48,assetId:proposedAssetId,gainDb:0});expect(after.devices[deviceId].drumRack!.pads.map(row=>row.note)).toEqual([0,36,48,127]);
    for(const field of ['tracks','devices','automationLanes','sidechains','lyrics','settings']as const)expect(main()[field]).toEqual(mainBefore[field]);
    expect(await projects.undo(projectId)).toMatchObject({status:'committed'});historyContents((await projects.getBranch(id))!,before);expect(await projects.redo(projectId)).toMatchObject({status:'committed'});historyContents((await projects.getBranch(id))!,after);for(const[path,sha]of Object.entries(bytes))expect((await snapshotBytes())[path]).toBe(sha);
  });
  for(const note of [0,127])it('assigns an explicit empty endpoint MIDI note '+note,async()=>{
    changeStoredMain(project=>{project.devices[deviceId].drumRack!.pads=project.devices[deviceId].drumRack!.pads.filter(pad=>pad.note!==note);});
    const id=await prepared(),before=(await projects.getBranch(id))!,l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,note);
    expect(await projects.manageHumanVariants(producerFunction()(capture,l.project,l.variant,proposedAssetId))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,deviceId,note);
  });
  it('assigns the first note to a configured empty rack',async()=>{
    changeStoredMain(project=>{project.devices[deviceId].drumRack!.pads=[];});const id=await prepared(),before=(await projects.getBranch(id))!,l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,48);
    expect(await projects.manageHumanVariants(producerFunction()(capture,l.project,l.variant,proposedAssetId))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);expect((await projects.getBranch(id))!.devices[deviceId].drumRack!.pads).toEqual([newPad()]);
  });
  it('assigns the last unoccupied note of a complete rack',async()=>{
    changeStoredMain(project=>{const original=pad(project);project.devices[deviceId].drumRack!.pads=Array.from({length:128},(_,index)=>({...structuredClone(original),note:index*73%128})).filter(row=>row.note!==48);});
    const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);expect((await projects.getBranch(id))!.devices[deviceId].drumRack!.pads.map(row=>row.note)).toEqual(Array.from({length:128},(_,index)=>index));
  });
  for(const note of [0,36,127])it('refuses an occupied recorded note '+note,async()=>{
    const id=await prepared(),l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,note)).toThrow();await refuse(await request(id,deviceId,note),id);
  });
  for(const note of [-1,128,36.5,NaN,Infinity])it('refuses an invalid MIDI note '+String(note),async()=>{
    const id=await prepared(),l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,note)).toThrow();await refuse({...await request(id),padNote:note},id);
  });
  for(const assetId of ['', 'unavailable_recorded_wave'])it('refuses an unavailable source '+JSON.stringify(assetId),async()=>{
    const id=await prepared(),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,48);expect(()=>producerFunction()(capture,l.project,l.variant,assetId)).toThrow();await refuse(await request(id,deviceId,48,assetId),id);
  });
  for(const mimeType of ['audio/wav','audio/x-wav','audio/wave'])it('assigns each existing supported WAV MIME '+mimeType,async()=>{
    changeStoredMain(project=>{project.assets[proposedAssetId].mimeType=mimeType;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it('preserves absent optional source metadata and saved pad fields',async()=>{
    changeStoredMain(project=>{const source=project.assets[proposedAssetId];delete source.sampleRate;delete source.channels;delete source.durationSamples;const target=pad(project);delete target.gainDb;delete target.tuneSemitones;delete target.chokeGroup;delete target.velocityLayers;});
    const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(value.expectedSource.reference.sampleRate).toBeUndefined();expect(value.expectedSource.reference.channels).toBeUndefined();expect(value.expectedSource.reference.durationSamples).toBeUndefined();expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it('uses an existing saved base WAV for the new note without changing its asset',async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,assetId=pad(before).assetId;expect(await projects.manageHumanVariants(await request(id,deviceId,48,assetId))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,deviceId,48,assetId);
  });
  it('keeps a valid non-WAV saved base reference outside the available catalog',async()=>{
    changeStoredMain(project=>{project.assets[pad(project).assetId].mimeType='audio/flac';});const id=await prepared(),before=(await projects.getBranch(id))!,l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,48);
    expect(capture.context.sources.some(source=>source.assetId===pad(before).assetId)).toBe(false);expect(await projects.manageHumanVariants(producerFunction()(capture,l.project,l.variant,proposedAssetId))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it('refuses capture and assignment with an empty WAV catalog',async()=>{
    changeStoredMain(project=>{for(const asset of Object.values(project.assets))if(asset.kind==='audio'||asset.kind==='audition')asset.mimeType='audio/flac';});const id=await prepared(),l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,48)).toThrow();await refuse(await request(id),id);
  });
  it('[497 first-pad baseline] captures absent rack configuration without inventing a saved pad array',async()=>{
    changeStoredMain(project=>{delete project.devices[deviceId].drumRack;});const id=await prepared(),l=await local(id),context=l.review.comparison.variantDrumSourceContext!;
    const original=context.deviceContext.devices.find(device=>device.id===deviceId)!;expect(original.drumRack).toBeUndefined();expect(common.isHumanVariantDrumPadCreationEligible(context,original,48)).toBe(true);
    const capture=captureFunction()(l.review,l.project,l.variant,deviceId,48),before=structuredClone(capture),a=producerFunction()(capture,l.project,l.variant,proposedAssetId),b=producerFunction()(capture,l.project,l.variant,proposedAssetId);
    expect(a.expectedDevice.drumRack).toBeUndefined();expect(a.expectedDrumPadCreation).toEqual(context);expect(Object.keys(a).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedDrumPadCreation','expectedDevice','padNote','assetId','expectedSource'].sort());
    a.expectedDevice.drumRack={pads:[]};a.expectedDrumPadCreation.sources[0].name='Detached first-pad source';expect(capture).toEqual(before);expect(b).toEqual(producerFunction()(capture,l.project,l.variant,proposedAssetId));
  });
  for(const drift of ['occupied note','saved pad order','saved layer name','saved pad tune','device revision','owner device order','catalog order']as const)it('refuses full recorded rack or catalog drift: '+drift,async()=>{
    const id=await prepared(),value=await request(id);changeBranch(id,project=>{const rack=project.devices[deviceId].drumRack!;
      if(drift==='occupied note')rack.pads.push(newPad());else if(drift==='saved pad order')rack.pads.reverse();else if(drift==='saved layer name')pad(project).velocityLayers![0].name='Changed saved layer';else if(drift==='saved pad tune')pad(project).tuneSemitones=1;else if(drift==='device revision')project.devices[deviceId].revision++;else if(drift==='owner device order')project.tracks[project.devices[deviceId].trackId].deviceIds.reverse();else{const source=project.assets[pad(project).assetId];delete project.assets[source.id];project.assets[source.id]=source;}
    });await refuse(value,id);
  });
  for(const field of ['name','mimeType','revision','kind','createdAt','createdBy','sha256','byteLength','sampleRate','channels','durationSamples']as const)it('refuses complete chosen WAV drift: '+field,async()=>{
    const id=await prepared(),value=await request(id);changeBranch(id,project=>{const source=project.assets[proposedAssetId];
      if(field==='name')source.name+=' changed';else if(field==='mimeType')source.mimeType='audio/wave';else if(field==='revision')source.revision++;else if(field==='kind')source.kind='audio';else if(field==='createdAt')source.createdAt='2026-10-09T12:00:00.000Z';else if(field==='createdBy')source.createdBy='changed_creator';else if(field==='sha256')source.sha256='a'.repeat(64);else if(field==='byteLength')source.byteLength++;else if(field==='sampleRate')source.sampleRate=48000;else if(field==='channels')source.channels=2;else source.durationSamples=8193;
    });await refuse(value,id);
  });
  for(const field of ['device','source','catalog','project name','variant name']as const)it('refuses altered detached caller originals: '+field,async()=>{
    const id=await prepared(),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,48);
    if(field==='device')capture.device.revision++;else if(field==='source')capture.context.sources.at(-1)!.reference.sha256='a'.repeat(64);else if(field==='catalog')capture.context.sources.reverse();else if(field==='project name')capture.projectName+=' changed';else capture.variantName+=' changed';expect(()=>producerFunction()(capture,l.project,l.variant,proposedAssetId)).toThrow();
  });
  for(const field of ['expectedDevice','expectedSource','expectedDrumPadCreation']as const)it('rejects an incomplete strict packet field: '+field,async()=>{
    const id=await prepared(),value=await request(id);delete(value as unknown as Record<string,unknown>)[field];await refuse(value,id);
  });
  it('rejects extra strict packet fields and synthetic pad settings',async()=>{
    const id=await prepared();await refuse({...await request(id),unknown:'extra'},id);await refuse({...await request(id),gainDb:1},id);
  });

  for(const kind of ['audio','aux','master']as const)it('assigns on a declared '+kind+' device owner',async()=>{
    changeStoredMain(project=>{const device=project.devices[deviceId],owner=project.tracks[device.trackId],destination=kind==='master'?Object.values(project.tracks).find(track=>track.kind==='master')!:createTrack(kind,'Explicit '+kind+' owner','');
      if(kind!=='master'){project.tracks[destination.id]=destination;project.trackOrder.push(destination.id);destination.routing.outputTrackId=Object.values(project.tracks).find(track=>track.kind==='master')!.id;}
      owner.deviceIds=owner.deviceIds.filter(id=>id!==deviceId);destination.deviceIds.push(deviceId);device.trackId=destination.id;owner.automationLaneIds=owner.automationLaneIds.filter(id=>id!==deviceLaneId);destination.automationLaneIds.push(deviceLaneId);project.automationLanes[deviceLaneId].trackId=destination.id;
    });const id=await prepared(),before=(await projects.getBranch(id))!,l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,48);
    expect(await projects.manageHumanVariants(producerFunction()(capture,l.project,l.variant,proposedAssetId))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it('serializes duplicate captured empty-pad assignment so exactly one commits',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,responses=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='committed')).toHaveLength(1);expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='conflict')).toHaveLength(1);preserved(before,(await projects.getBranch(id))!);
  });

  it('[497 first-pad] commits one default pad with Core source guard and restores configuration absence through Undo',async()=>{
    changeStoredMain(project=>{delete project.devices[deviceId].drumRack;});const id=await prepared(),before=(await projects.getBranch(id))!,mainBefore=structuredClone(main()),bytes=await snapshotBytes(),value=await request(id);
    const dispatcher=projects as unknown as {applyBranchUnlocked:(id:string,transaction:ProjectTransaction,actor:typeof HUMAN_ACTOR,observation:DrumPadCreationRequest)=>Promise<unknown>},applied=vi.spyOn(dispatcher,'applyBranchUnlocked');vi.advanceTimersByTime(1000);
    expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(after.devices[deviceId].drumRack).toEqual({pads:[newPad()]});
    const[appliedId,tx,actor,observed]=applied.mock.calls[0];expect(appliedId).toBe(id);expect(actor).toEqual(HUMAN_ACTOR);expect(observed).toEqual(value);expect(tx.operations).toEqual([{kind:'device.update',deviceId,changes:{drumRack:{pads:[newPad()]}},expectedRevision:before.devices[deviceId].revision,expectedDeviceCreatedAt:before.devices[deviceId].createdAt,expectedDrumSource:captureDrumSourceReference(before.assets[proposedAssetId])}]);
    for(const key of ['tracks','devices','automationLanes','sidechains','lyrics','settings']as const)expect(main()[key]).toEqual(mainBefore[key]);
    expect(await projects.undo(projectId)).toMatchObject({status:'committed'});const undone=(await projects.getBranch(id))!;historyContents(undone,before);expect(undone.devices[deviceId].drumRack).toBeUndefined();expect(await projects.redo(projectId)).toMatchObject({status:'committed'});historyContents((await projects.getBranch(id))!,after);for(const[path,sha]of Object.entries(bytes))expect((await snapshotBytes())[path]).toBe(sha);
  });
  for(const kind of ['audio','aux','master']as const)it('[497 first-pad] assigns with absent configuration on '+kind+' owner',async()=>{
    changeStoredMain(project=>{delete project.devices[deviceId].drumRack;const device=project.devices[deviceId],owner=project.tracks[device.trackId],destination=kind==='master'?Object.values(project.tracks).find(track=>track.kind==='master')!:createTrack(kind,'First pad '+kind+' owner','');
      if(kind!=='master'){project.tracks[destination.id]=destination;project.trackOrder.push(destination.id);destination.routing.outputTrackId=Object.values(project.tracks).find(track=>track.kind==='master')!.id;}owner.deviceIds=owner.deviceIds.filter(id=>id!==deviceId);destination.deviceIds.push(deviceId);device.trackId=destination.id;owner.automationLaneIds=owner.automationLaneIds.filter(id=>id!==deviceLaneId);destination.automationLaneIds.push(deviceLaneId);project.automationLanes[deviceLaneId].trackId=destination.id;
    });const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  for(const note of [0,127])it('[497 first-pad] assigns explicit absent-rack endpoint '+note,async()=>{
    changeStoredMain(project=>{delete project.devices[deviceId].drumRack;});const id=await prepared(),before=(await projects.getBranch(id))!,l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,note);expect(await projects.manageHumanVariants(producerFunction()(capture,l.project,l.variant,proposedAssetId))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,deviceId,note);
  });
  for(const drift of ['empty rack','other note','selected note']as const)it('[497 first-pad] refuses captured absence changed to '+drift+' before recapture',async()=>{
    changeStoredMain(project=>{delete project.devices[deviceId].drumRack;});const id=await prepared(),value=await request(id);changeBranch(id,project=>{project.devices[deviceId].drumRack={pads:drift==='empty rack'?[]:[newPad(drift==='selected note'?48:17)]};});await refuse(value,id);
    const before=(await projects.getBranch(id))!,l=await local(id);if(drift==='selected note'){expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,48)).toThrow();return;}const capture=captureFunction()(l.review,l.project,l.variant,deviceId,48);expect(await projects.manageHumanVariants(producerFunction()(capture,l.project,l.variant,proposedAssetId))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  for(const drift of ['source metadata','catalog order']as const)it('[497 first-pad] refuses changed '+drift,async()=>{
    changeStoredMain(project=>{delete project.devices[deviceId].drumRack;});const id=await prepared(),value=await request(id);changeBranch(id,project=>{if(drift==='source metadata'){project.assets[proposedAssetId].name+=' revised';project.assets[proposedAssetId].revision++;}else{const first=Object.values(project.assets).find(asset=>asset.kind==='audio')!;delete project.assets[first.id];project.assets[first.id]=first;}});await refuse(value,id);
  });

  it('[497 first-pad] refuses unavailable chosen WAV without assigning a configuration',async()=>{
    changeStoredMain(project=>{delete project.devices[deviceId].drumRack;});const id=await prepared(),value=await request(id);changeBranch(id,project=>{project.assets[proposedAssetId].mimeType='audio/flac';});await refuse(value,id);expect((await projects.getBranch(id))!.devices[deviceId].drumRack).toBeUndefined();
  });
  for(const note of [-1,128,36.5])it('[497 first-pad] refuses invalid absent-rack note '+note,async()=>{
    changeStoredMain(project=>{delete project.devices[deviceId].drumRack;});const id=await prepared(),l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,note)).toThrow();await refuse({...await request(id),padNote:note},id);
  });
  it('[497 first-pad] refuses an unconfigured device whose builtin kind is not Drum Rack',async()=>{
    changeStoredMain(project=>{delete project.devices[deviceId].drumRack;project.devices[deviceId].builtinKind='utility';});const id=await prepared(),l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,48)).toThrow();await refuse(await request(id),id);
  });
  for(const boundary of ['main','branch']as const)it('[497 first-pad] refuses queued '+boundary+' drift from captured absence',async()=>{
    changeStoredMain(project=>{delete project.devices[deviceId].drumRack;});const id=await prepared(),value=await request(id),queue=projects as unknown as {mutateProject:(key:string,action:()=>Promise<void>)=>Promise<void>};
    let release!:()=>void,start!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),entered=new Promise<void>(resolve=>{start=resolve;});const blocker=queue.mutateProject('branch:'+id,async()=>{start();await gate;});await entered;
    const pending=projects.manageHumanVariants(value);if(boundary==='main')changeStoredMain(project=>{project.lyrics+=' first-pad queued change';});else changeBranch(id,project=>{project.devices[deviceId].drumRack={pads:[newPad(17)]};});const before=structuredClone(privateBranch(id).current),calls=journal.appendTransaction.mock.calls.length,written=writes.mock.calls.length,prepares=audio.prepareProject.mock.calls.length;release();await blocker;
    expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.devices).toEqual(before.devices);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(writes.mock.calls).toHaveLength(written);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);
  });
  it('[497 first-pad] serializes duplicate captured absence so only one pad assignment commits',async()=>{
    changeStoredMain(project=>{delete project.devices[deviceId].drumRack;});const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,responses=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='committed')).toHaveLength(1);expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='conflict')).toHaveLength(1);preserved(before,(await projects.getBranch(id))!);
  });
  it('[497 first-pad] refuses absent configuration when the captured WAV catalog is empty',async()=>{
    changeStoredMain(project=>{delete project.devices[deviceId].drumRack;for(const asset of Object.values(project.assets))if(['audio','audition'].includes(asset.kind))asset.mimeType='audio/flac';});const id=await prepared(),l=await local(id);expect(l.review.comparison.variantDrumSourceContext!.sources).toEqual([]);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,48)).toThrow();await refuse(await request(id),id);
  });
  it('[497 first-pad] refuses a forged configured capture instead of the saved absence',async()=>{
    changeStoredMain(project=>{delete project.devices[deviceId].drumRack;});const id=await prepared(),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,48);capture.device.drumRack={pads:[]};expect(()=>producerFunction()(capture,l.project,l.variant,proposedAssetId)).toThrow();const packet=await request(id);packet.expectedDevice.drumRack={pads:[]};await refuse(packet,id);
  });

});
