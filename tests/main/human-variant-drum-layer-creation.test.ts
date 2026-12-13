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

type DrumLayerCreationRequest = Extract<HumanVariantRequest, { action: 'create-drum-layer' }>;
describe('captured branch Drum Rack velocity-layer creation with complete saved originals', () => {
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
    evidenceRoot = process.env.AIMUSE_VARIANT_DRUM_LAYER_CREATION_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-drum-layer-creation-')); await mkdir(root, { recursive: true });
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
    project.devices[deviceId].drumRack!.pads.find(pad=>pad.note===36)!.velocityLayers=[6,0,4].map(index=>project.devices[deviceId].drumRack!.pads.find(pad=>pad.note===36)!.velocityLayers![index]);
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
  const proposedLayer = (assetId = proposedAssetId): common.HumanVariantDrumLayerOriginal => ({ assetId, lower: .25, upper: .375, name: 'New literal <img src=x> layer &🙂', gainDb: -1, tuneSemitones: .25 });
  async function request(id: string, targetDeviceId = deviceId, padNote = 36, layer = proposedLayer()): Promise<DrumLayerCreationRequest> {
    const comparison = await compare(id), context = comparison.variantDrumSourceContext ?? independentSourceContext(privateBranch(id).current);
    const device = context.deviceContext.devices.find(row => row.id === targetDeviceId)!, pad = device.drumRack?.pads.find(pad => pad.note === padNote) ?? originalPad;
    const source = context.sources.find(row => row.assetId === layer.assetId) ?? context.sources.find(row => row.assetId === proposedAssetId)!;
    return { action: 'create-drum-layer', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedDrumLayerCreation: structuredClone(context), expectedDevice: structuredClone(device), padNote, expectedPad: structuredClone(pad), layer: structuredClone(layer), expectedSource: structuredClone(source) };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantDrumLayerCreationDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantDrumLayerCreationDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantDrumLayerCreationRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantDrumLayerCreationRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }




  function changeBranch(id: string, change: (project: AIMuseProject) => void) {
    const branch = privateBranch(id), graph = structuredClone(branch.current); change(graph); branch.current = graph;
  }
  function preserved(before: AIMuseProject, after: AIMuseProject, targetDeviceId = deviceId, padNote = 36, layer = proposedLayer()) {
    for(const key of ['name','lyrics','settings','tracks','trackOrder','clips','takeLanes','compSegments','sends','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables','automationLanes','sidechains'] as const) expect(after[key],key).toEqual(before[key]);
    const devices = structuredClone(before.devices), original = devices[targetDeviceId], target = original.drumRack!.pads.find(pad => pad.note === padNote)!;
    target.velocityLayers = [...(target.velocityLayers ?? []), structuredClone(layer)]; original.revision++; original.updatedAt = nowIso(); original.updatedBy = HUMAN_ACTOR.id; expect(after.devices).toEqual(devices);
  }
  function historyContents(actual: AIMuseProject, expected: AIMuseProject) {
    for (const key of ['name','lyrics','settings','tracks','trackOrder','clips','takeLanes','compSegments','sends','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables','automationLanes','sidechains','devices'] as const) expect(actual[key],key).toEqual(expected[key]);
  }
  const pad=(project:AIMuseProject,note=36)=>project.devices[deviceId].drumRack!.pads.find(row=>row.note===note)!;



  it('[492 baseline] admits only the strict captured new Drum Rack layer packet', async () => {
    const id = await prepared(), value = await request(id); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedDrumLayerCreation','expectedDevice','padNote','expectedPad','layer','expectedSource'].sort());
  });
  it('[492 baseline] captures detached full pad device catalog and new-layer producer packets', async () => {
    const id = await prepared(), l = await local(id), capture = captureFunction()(l.review, l.project, l.variant, deviceId, 36), before = structuredClone(capture), produce = producerFunction(), layer = proposedLayer(), a = produce(capture,l.project,l.variant,layer), b = produce(capture,l.project,l.variant,layer);
    expect(capture.context).toEqual(l.review.comparison.variantDrumSourceContext); expect(capture.pad).toEqual(pad((await projects.getBranch(id))!));
    a.layer.name = 'Changed proposal'; a.expectedPad.velocityLayers![0].gainDb = -12; a.expectedDrumLayerCreation.sources[0].name = 'Detached catalog'; a.expectedSource.reference.sha256 = 'a'.repeat(64);
    layer.lower = .2; expect(capture).toEqual(before); expect(b).toEqual(produce(capture,l.project,l.variant,proposedLayer())); expect(a).not.toEqual(b);
  });
  it('appends one HUMAN layer with canonical Core guard complete-state history and retained bytes', async () => {
    const id = await prepared(), before = (await projects.getBranch(id))!, mainBefore = structuredClone(main()), bytes = await snapshotBytes(), value = await request(id);
    const dispatcher = projects as unknown as {applyBranchUnlocked:(id:string,transaction:ProjectTransaction,actor:typeof HUMAN_ACTOR,observation:DrumLayerCreationRequest)=>Promise<unknown>}, applied = vi.spyOn(dispatcher,'applyBranchUnlocked');
    vi.advanceTimersByTime(1000); expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}}); const after = (await projects.getBranch(id))!; preserved(before,after);
    expect(applied).toHaveBeenCalledTimes(1); const [appliedId,tx,actor,observed] = applied.mock.calls[0]; expect(appliedId).toBe(id); expect(actor).toEqual(HUMAN_ACTOR); expect(tx.actor).toEqual(HUMAN_ACTOR); expect(tx.clientOperationId).toMatch(/^human-variant-drum-layer-creation_/);
    const expectedRack = structuredClone(before.devices[deviceId].drumRack!); expectedRack.pads.find(row=>row.note===36)!.velocityLayers!.push(proposedLayer());
    expect(tx.operations).toEqual([{kind:'device.update',deviceId,changes:{drumRack:expectedRack},expectedRevision:before.devices[deviceId].revision,expectedDeviceCreatedAt:before.devices[deviceId].createdAt,expectedDrumSource:captureDrumSourceReference(before.assets[proposedAssetId])}]); expect(observed).toEqual(value);
    for (const field of ['tracks','devices','automationLanes','sidechains','lyrics','settings'] as const) expect(main()[field]).toEqual(mainBefore[field]);
    expect(await projects.undo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'}); historyContents((await projects.getBranch(id))!,before); expect(await projects.redo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'}); historyContents((await projects.getBranch(id))!,after); for(const[path,sha]of Object.entries(bytes))expect((await snapshotBytes())[path]).toBe(sha);
  });
  for (const mode of ['absent layers','empty layers','absent adjustments','absent name','absent pad fields'] as const) it('appends while preserving ' + mode, async () => {
    changeStoredMain(project => { const target = pad(project); if (mode === 'absent layers') delete target.velocityLayers; if (mode === 'empty layers') target.velocityLayers = []; if (mode === 'absent pad fields') {delete target.gainDb;delete target.tuneSemitones;delete target.chokeGroup;} });
    const layer = proposedLayer(); if (mode === 'absent adjustments') {delete layer.gainDb;delete layer.tuneSemitones;} if (mode === 'absent name') delete layer.name;
    const id = await prepared(), before = (await projects.getBranch(id))!; expect(await projects.manageHumanVariants(await request(id,deviceId,36,layer))).toMatchObject({kind:'edit',result:{status:'committed'}}); preserved(before,(await projects.getBranch(id))!,deviceId,36,layer);
    expect(await projects.undo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'}); historyContents((await projects.getBranch(id))!,before);
  });
  for (const note of [0,127]) it('appends at explicit recorded MIDI note ' + note, async () => {
    const id = await prepared(), before = (await projects.getBranch(id))!, value = await request(id,deviceId,note);
    expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}}); preserved(before,(await projects.getBranch(id))!,deviceId,note);
  });
  for (const value of [
    {lower:0,upper:0}, {lower:.4,upper:.2}, {lower:-.01,upper:.375}, {lower:.25,upper:1.01}, {lower:NaN,upper:.375}, {lower:.25,upper:Infinity},
    {lower:.1,upper:.3}, {gainDb:-48.01}, {gainDb:12.01}, {gainDb:NaN}, {tuneSemitones:-48.01}, {tuneSemitones:48.01}, {tuneSemitones:48}, {tuneSemitones:NaN}, {name:''}, {name:' '.repeat(4)}, {name:'x'.repeat(81)}, {assetId:'unavailable_source'}, {surplus:true},
  ]) it('refuses invalid new-layer fields ' + JSON.stringify(value), async () => {
    const id = await prepared(), l = await local(id), layer = {...proposedLayer(),...value}, capture = captureFunction()(l.review,l.project,l.variant,deviceId,36);
    expect(()=>producerFunction()(capture,l.project,l.variant,layer)).toThrow(); await refuse({...await request(id),layer},id);
  });
  it('allows optional boundary adjustments and touching saved bands without sorting saved order', async () => {
    changeStoredMain(project => {pad(project).tuneSemitones = 0;});
    const layer = {...proposedLayer(),lower:.125,upper:.5,gainDb:-48,tuneSemitones:48}, id = await prepared(), before = (await projects.getBranch(id))!;
    expect(await projects.manageHumanVariants(await request(id,deviceId,36,layer))).toMatchObject({kind:'edit',result:{status:'committed'}}); preserved(before,(await projects.getBranch(id))!,deviceId,36,layer);
    expect(pad((await projects.getBranch(id))!).velocityLayers!.slice(0,-1)).toEqual(pad(before).velocityLayers);
  });
  it('refuses a ninth saved layer and capture on a full pad', async () => {
    changeStoredMain(project => {const target=pad(project), layer=target.velocityLayers![0];target.velocityLayers=Array.from({length:8},(_,index)=>({...layer,lower:index/8,upper:(index+1)/8}));});
    const id = await prepared(), l = await local(id); expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,36)).toThrow(); await refuse(await request(id),id);
  });
  for (const change of ['selected band','peer band','layer order','base reference','pad tune','device revision','catalog order','source name','source revision','source hash'] as const) it('refuses complete original drift: ' + change, async () => {
    const id = await prepared(), value = await request(id);
    changeBranch(id,project => { const target = pad(project), source = project.assets[proposedAssetId];
      if(change==='selected band')target.velocityLayers![0].lower=.7;else if(change==='peer band')target.velocityLayers![1].upper=.1;else if(change==='layer order')target.velocityLayers!.reverse();else if(change==='base reference')target.assetId=proposedAssetId;else if(change==='pad tune')target.tuneSemitones=1;else if(change==='device revision')project.devices[deviceId].revision++;
      else if(change==='catalog order'){const base=project.assets[target.assetId];delete project.assets[base.id];project.assets[base.id]=base;}else if(change==='source name')source.name='Changed recorded WAV';else if(change==='source revision')source.revision++;else source.sha256='a'.repeat(64);
    }); await refuse(value,id);
  });
  for (const changed of ['device','pad','source','catalog','project name','variant name'] as const) it('refuses altered detached caller originals: ' + changed, async () => {
    const id = await prepared(), l = await local(id), capture = captureFunction()(l.review,l.project,l.variant,deviceId,36);
    if(changed==='device')capture.device.revision++;else if(changed==='pad')capture.pad.chokeGroup=1;else if(changed==='source')capture.context.sources.at(-1)!.reference.sha256='a'.repeat(64);else if(changed==='catalog')capture.context.sources.reverse();else if(changed==='project name')capture.projectName+=' altered';else capture.variantName+=' altered';
    expect(()=>producerFunction()(capture,l.project,l.variant,proposedLayer())).toThrow();
  });
  it('keeps a valid non-WAV base reference outside the available WAV catalog', async () => {
    changeStoredMain(project=>{project.assets[pad(project).assetId].mimeType='audio/flac';}); const id=await prepared(),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,36);
    expect(capture.context.sources.some(source=>source.assetId===capture.pad.assetId)).toBe(false); const before=(await projects.getBranch(id))!;
    expect(await projects.manageHumanVariants(producerFunction()(capture,l.project,l.variant,proposedLayer()))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  for (const field of ['expectedPad','expectedSource','expectedDrumLayerCreation'] as const) it('rejects an incomplete or extra strict packet field: ' + field, async () => {
    const id=await prepared(),value=await request(id);delete (value as unknown as Record<string,unknown>)[field];await refuse(value,id);await refuse({...await request(id),unknown:'extra'},id);
  });

  it('appends the eighth layer and retains all seven existing positions', async () => {
    changeStoredMain(project => {const target=pad(project),layer=target.velocityLayers![0];target.velocityLayers=Array.from({length:8},(_,index)=>({...layer,lower:index/8,upper:(index+1)/8})).filter((_,index)=>index!==2);});
    const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);expect(pad((await projects.getBranch(id))!).velocityLayers).toHaveLength(8);
  });
  it('refuses creation and capture with no available project WAV choices', async () => {
    changeStoredMain(project=>{for(const asset of Object.values(project.assets))if(asset.kind==='audio'||asset.kind==='audition')asset.mimeType='audio/flac';});
    const id=await prepared(),l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,36)).toThrow();const value=await request(id);await refuse(value,id);
  });
  it('refuses a recorded note absent from the saved pad mapping', async () => {
    const id=await prepared(),l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,12)).toThrow();await refuse(await request(id,deviceId,12),id);
  });
  it('serializes duplicate captured velocity-layer creation so exactly one commits',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,responses=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='committed')).toHaveLength(1);expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='conflict')).toHaveLength(1);preserved(before,(await projects.getBranch(id))!);
  });

});
