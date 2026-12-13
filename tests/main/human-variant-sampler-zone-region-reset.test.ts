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
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

describe('captured branch Sampler key-zone source-range reset', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, ownerId: string, laneId: string, deviceLaneId: string, deviceId: string, targetId: string, devicePointId: string, routeId: string, peerRouteId: string;
  let selectedZoneIndex=0;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    selectedZoneIndex=0;
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-11T01:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_REGION_RESET_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-sampler-zone-region-reset-')); await mkdir(root, { recursive: true });
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }),
      prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]); state = projects as unknown as typeof state;
    const project = createProject('song'); project.name = 'Main originals stay'; project.lyrics = 'Literal lyrics &🙂 stay.\n';
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!, owner = Object.values(project.tracks).find(track => track.kind === 'instrument')!;
    ownerId = owner.id; master.name = ' Master <img src=x> &🙂 \n'; owner.name = ' Owner original &🙂 \n';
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
    const baseAssetId = createId('asset'), zoneAssetId = createId('asset');
    for (const [id, name] of [[baseAssetId, 'Recorded base sample reference'], [zoneAssetId, 'Recorded zone sample reference']]) project.assets[id] = { ...project.assets[stateAssetId], id, kind: 'audio', name, mimeType: 'audio/wav', sampleRate: 48000, channels: 2, durationSamples: 4096 };
    project.devices[deviceId].builtinKind = 'sampler';
    project.devices[deviceId].sampler = { assetId: baseAssetId, rootNote: 61, sourceStartSample: 13, sourceDurationSamples: 2048, loopEnabled: true, reverse: true, loopCrossfadeSamples: 9,
      keyZones: [{ assetId: zoneAssetId, name: 'Literal <img src=x> zone', rootNote: 60, lowerKey: 50, upperKey: 70, lowerVelocity: .2, upperVelocity: .8, gainDb: .5, tuneSemitones: .5,
        envelope: { attackSeconds: .01, releaseSeconds: .2, decaySeconds: .1, sustainLevel: .6 }, sourceStartSample: 17, sourceDurationSamples: 100, loopEnabled: false, reverse: false, loopCrossfadeSamples: 5 }] };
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

  type RegionResetRequest = Extract<common.HumanVariantRequest, { action: 'reset-sampler-zone-region' }>;
  function changeBranch(id: string, change: (project: AIMuseProject) => void) { const branch = privateBranch(id), graph = structuredClone(branch.current); change(graph); branch.current = graph; }
  function effects() { return { writes: writes.mock.calls.length, transactions: journal.appendTransaction.mock.calls.length, snapshots: journal.appendSnapshot.mock.calls.length, prepares: audio.prepareProject.mock.calls.length, commits: audio.commitPreparedProject.mock.calls.length, aborts: audio.abortPreparedProject.mock.calls.length }; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function request(id: string, zoneIndex=selectedZoneIndex): Promise<RegionResetRequest> {
    const comparison = await compare(id), context = comparison.variantSamplerSourceContext!, device = context.deviceContext.devices.find(row => row.id === deviceId)!;
    return { action: 'reset-sampler-zone-region', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedSamplerZoneRegionReset: structuredClone(context), expectedDevice: structuredClone(device), zoneIndex, expectedZone: structuredClone(device.sampler?.keyZones?.[zoneIndex] ?? main().devices[deviceId].sampler!.keyZones![0]) };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantSamplerZoneRegionResetDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantSamplerZoneRegionResetDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantSamplerZoneRegionResetRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantSamplerZoneRegionResetRequest; }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), counts = effects(), bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } });
    expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch); expect(effects()).toEqual(counts); expect(await snapshotBytes()).toEqual(bytes);
  }
  function expectedReset(sampler: NonNullable<AIMuseProject['devices'][string]['sampler']>) { return { ...sampler, keyZones:sampler.keyZones!.map((zone,index)=>index===selectedZoneIndex ? Object.fromEntries(Object.entries(zone).filter(([key])=>!['sourceStartSample','sourceDurationSamples'].includes(key))) as typeof zone : zone) }; }
  function preserved(before: AIMuseProject, after: AIMuseProject) {
    for (const key of ['name','lyrics','settings','tracks','trackOrder','clips','takeLanes','compSegments','sends','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables','automationLanes','sidechains'] as const) expect(after[key],key).toEqual(before[key]);
    const devices = structuredClone(before.devices), original = devices[deviceId];
    original.sampler = expectedReset(original.sampler!);
    original.revision++; original.updatedAt = nowIso(); original.updatedBy = HUMAN_ACTOR.id; expect(after.devices).toEqual(devices);
  }
  function sourceReference(project: AIMuseProject) {
    const assetId = project.devices[deviceId].sampler!.keyZones![selectedZoneIndex].assetId, asset = project.assets[assetId];
    const { revision, kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples } = asset;
    return { assetId, reference: { revision, kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples } };
  }
  function drift(project: AIMuseProject, field: string, base=false) {
    const asset = project.assets[base?project.devices[deviceId].sampler!.assetId:project.devices[deviceId].sampler!.keyZones![selectedZoneIndex].assetId];
    if (field === 'revision') asset.revision++; else if (field === 'kind') asset.kind = 'audition';
    else if (field === 'createdAt') asset.createdAt = '2026-10-01T00:00:00.000Z'; else if (field === 'createdBy') asset.createdBy = 'different-source-author';
    else if (field === 'sha256') asset.sha256 = 'f'.repeat(64); else if (field === 'byteLength') asset.byteLength++;
    else if (field === 'sampleRate') asset.sampleRate = 44100; else if (field === 'channels') asset.channels = 1;
    else if (field === 'durationSamples') asset.durationSamples = 4097; else if (field === 'name') asset.name += ' changed';
    else if (field === 'mimeType') asset.mimeType = 'audio/x-wav'; else asset.externalPath = sourceFile + '.changed';
  }

  async function retainedCandidate(before: AIMuseProject, written: number) { const newWrites=writes.mock.calls.slice(written);expect(newWrites).toHaveLength(1);const candidate=JSON.parse((await readFile(newWrites[0][0])).toString())as AIMuseProject;expect(candidate.devices[deviceId].sampler).toEqual(expectedReset(before.devices[deviceId].sampler!));expect(candidate.assets).toEqual(before.assets); }

  it('[466 baseline] admits the strict eight-field captured zone range-reset packet', async () => {
    const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedSamplerZoneRegionReset','expectedDevice','zoneIndex','expectedZone'].sort());
  });
  it('[466 baseline] captures detached original zone bounds and independent reset packets',async()=>{
    const id=await prepared(),l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId,selectedZoneIndex),before=structuredClone(captured),producer=producerFunction(),a=producer(captured,l.project,l.variant),b=producer(captured,l.project,l.variant);
    expect(captured.context).toEqual(l.review.comparison.variantSamplerSourceContext);expect(captured.device.sampler).toEqual(privateBranch(id).current.devices[deviceId].sampler);
    for(const key of ['expectedSamplerZoneRegionReset','expectedDevice','expectedProject','expectedVariant','expectedComparison','expectedZone']as const)expect(a[key]).not.toBe(b[key]);
    a.expectedSamplerZoneRegionReset.sources[0].reference.durationSamples=1;a.expectedSamplerZoneRegionReset.deviceContext.tracks[0].name='caller';a.expectedDevice.sampler!.rootNote=63;a.expectedDevice.sampler!.keyZones![0].name='caller';l.review.comparison.variantSamplerSourceContext!.sources[0].name='caller';expect(captured).toEqual(before);expect(b.expectedSamplerZoneRegionReset).toEqual(before.context);expect(captured.zone).toEqual(before.device.sampler!.keyZones![selectedZoneIndex]);a.expectedZone.sourceStartSample=1;expect(b.expectedZone).toEqual(before.zone);expect(b.expectedZone).not.toBe(b.expectedDevice.sampler!.keyZones![selectedZoneIndex]);
  });
  it('authors one HUMAN bound deletion with exact history and retained originals',async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,mainBefore=structuredClone(main()),bytes=await snapshotBytes(),value=await request(id);
    const dispatcher=projects as unknown as {applyBranchUnlocked:(id:string,transaction:ProjectTransaction,actor:typeof HUMAN_ACTOR,observation:RegionResetRequest)=>Promise<unknown>},spy=vi.spyOn(dispatcher,'applyBranchUnlocked');vi.advanceTimersByTime(1000);
    expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(spy).toHaveBeenCalledTimes(1);const[appliedId,tx,actor,observed]=spy.mock.calls[0];expect(appliedId).toBe(id);expect(actor).toEqual(HUMAN_ACTOR);expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.clientOperationId).toMatch(/^human-variant-sampler-zone-region-reset_/);expect(observed).toEqual(value);
    expect(tx.operations).toEqual([{kind:'device.update',deviceId,changes:{sampler:after.devices[deviceId].sampler},expectedRevision:before.devices[deviceId].revision,expectedDeviceCreatedAt:before.devices[deviceId].createdAt,expectedSamplerSource:sourceReference(before)}]);
    expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![selectedZoneIndex],'sourceStartSample')).toBe(false);expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![selectedZoneIndex],'sourceDurationSamples')).toBe(false);
    for(const key of ['tracks','devices','automationLanes','sidechains','lyrics','settings']as const)expect(main()[key]).toEqual(mainBefore[key]);
    for(const[assetId,asset]of Object.entries(mainBefore.assets))expect(main().assets[assetId]).toEqual(asset);const checkpointIds=Object.keys(main().assets).filter(assetId=>!Object.hasOwn(mainBefore.assets,assetId));expect(checkpointIds).toEqual([main().variants[id].snapshotAssetId]);expect(main().assets[checkpointIds[0]]).toMatchObject({kind:'checkpoint',source:'system',storage:'managed-cache',mimeType:'application/vnd.aimuse.branch+json'});
    for(const[path,sha]of Object.entries(bytes))expect((await snapshotBytes())[path]).toBe(sha);
    await projects.undo(projectId);const undone=(await projects.getBranch(id))!;for(const key of ['devices','tracks','assets','automationLanes','sidechains']as const)expect(undone[key]).toEqual(before[key]);
    await projects.redo(projectId);const redone=(await projects.getBranch(id))!;for(const key of ['devices','tracks','assets','automationLanes','sidechains']as const)expect(redone[key]).toEqual(after[key]);
  });
  for(const bounds of ['start only','duration only','explicit complete','zero start']as const)it('resets '+bounds+' by removing fields instead of authoring defaults',async()=>{
    changeStoredMain(project=>{const sampler=project.devices[deviceId].sampler!.keyZones![selectedZoneIndex];if(bounds==='start only')delete sampler.sourceDurationSamples;else if(bounds==='duration only')delete sampler.sourceStartSample;else if(bounds==='explicit complete'){sampler.sourceStartSample=0;sampler.sourceDurationSamples=4096;}else sampler.sourceStartSample=0;});
    const id=await prepared(),before=(await projects.getBranch(id))!,l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId,selectedZoneIndex),value=producerFunction()(captured,l.project,l.variant);vi.advanceTimersByTime(1000);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  for(const field of ['reverse','loopEnabled','loopCrossfadeSamples','envelope','name','lowerVelocity','upperVelocity','gainDb','tuneSemitones']as const)it('retains optional selected-zone '+field+' absence during reset',async()=>{
    changeStoredMain(project=>{delete project.devices[deviceId].sampler!.keyZones![selectedZoneIndex][field];});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);vi.advanceTimersByTime(1000);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![selectedZoneIndex],field)).toBe(false);
  });
  for(const shape of ['pair','sixteen','shared']as const)it('retains '+shape+' key zones and complete large parameter maps',async()=>{
    changeStoredMain(project=>{const device=project.devices[deviceId],zone=device.sampler!.keyZones![0];if(shape==='pair')device.sampler!.keyZones=[zone,{...structuredClone(zone),name:'Surviving zone',rootNote:80,lowerKey:80,upperKey:90}];else if(shape==='shared')delete zone.envelope;else device.sampler!.keyZones=Array.from({length:16},(_,index)=>({...structuredClone(zone),name:'Complete saved zone '+index,rootNote:64+index,lowerKey:64+index,upperKey:64+index}));for(let index=0;index<130;index++){const key='captured_parameter_'+index;device.parameters[key]={id:key,name:'Literal parameter '+index,value:.1,defaultValue:.1,min:0,max:1,unit:'',automatable:false};}});
    const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);vi.advanceTimersByTime(1000);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it('refuses already absent bounds without substitute or history',async()=>{
    changeStoredMain(project=>{const sampler=project.devices[deviceId].sampler!.keyZones![selectedZoneIndex];delete sampler.sourceStartSample;delete sampler.sourceDurationSamples;});const id=await prepared(),value=await request(id),l=await local(id);expect(common.isHumanVariantSamplerZoneRegionResetEligible(value.expectedSamplerZoneRegionReset,value.expectedDevice,selectedZoneIndex)).toBe(false);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,selectedZoneIndex)).toThrow();await refuse(value,id);
  });
  it('rejects every caller-only authority key before effects', async () => {
    const id = await prepared();
    const keys = ['sourceStartSample', 'sourceDurationSamples', 'reverse', 'loopEnabled', 'loopCrossfadeSamples', 'sampler', 'assetId', 'expectedSamplerSource', 'operations', 'actor', 'path', 'callerOnly'];
    const extras = Object.fromEntries(keys.map(field => [field, field==='operations'?[]:'caller']));
    const packet = withRejectedAuthority(await request(id), extras);
    await refuse(packet, id);
  });
  for(const missing of ['expectedProject','expectedVariant','expectedComparison','expectedSamplerZoneRegionReset','expectedDevice','zoneIndex','expectedZone']as const)it('requires captured '+missing+' guard',async()=>{const id=await prepared(),value={...await request(id)};delete(value as Partial<typeof value>)[missing];await refuse(value,id);});
  for(const field of ['project revision','variant revision','snapshot','hash'] as const)it('refuses stale '+field+' comparison frames',async()=>{
    const id=await prepared(),value=await request(id);if(field==='project revision')value.expectedProject.revision++;else if(field==='variant revision')value.expectedVariant.revision++;else if(field==='snapshot')value.expectedVariant.snapshotAssetId='different-snapshot';else value.expectedComparison.stateSha256='c'.repeat(64);await refuse(value,id);
  });
  for(const missing of ['context','descriptors','rate','channels','frames','base frames'] as const)it('refuses missing '+missing+' without falling back to unguarded metadata',async()=>{
    const id=await prepared(),l=await local(id),copy=structuredClone(l.review);
    if(missing==='context')delete copy.comparison.variantSamplerSourceContext;else if(missing==='descriptors')copy.comparison.variantSamplerSourceContext!.sources=[];
    else {const sources=copy.comparison.variantSamplerSourceContext!.sources,source=sources.find(x=>x.assetId===(missing==='base frames'?l.project.devices[deviceId].sampler!.assetId:l.project.devices[deviceId].sampler!.keyZones![selectedZoneIndex].assetId))!;const reference=source.reference as unknown as Record<string,unknown>;delete reference[missing==='rate'?'sampleRate':missing==='channels'?'channels':'durationSamples'];}
    expect(()=>captureFunction()(copy,l.project,l.variant,deviceId,selectedZoneIndex)).toThrow();
    const value=await request(id),raw={...value,expectedSamplerZoneRegionReset:copy.comparison.variantSamplerSourceContext};await refuse(raw,id);
  });
  for(const original of ['range past WAV','implicit range outside WAV','implicit excessive crossfade'] as const)it('refuses invalid recorded original '+original+' without repairing it',async()=>{
    changeStoredMain(project=>{const z=project.devices[deviceId].sampler!.keyZones![selectedZoneIndex];if(original==='range past WAV'){z.sourceStartSample=4090;z.sourceDurationSamples=100;}else {delete z.sourceDurationSamples;if(original==='implicit range outside WAV')z.sourceStartSample=4096;else z.loopCrossfadeSamples=2048;}});
    const id=await prepared(),l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,selectedZoneIndex)).toThrow();await refuse(await request(id),id);
  });
  for(const subject of ['source descriptor','source name','sampler original','device original','owner order','project name','variant name','contradictory device context'] as const)it('refuses modified detached capture '+subject,async()=>{
    const id=await prepared(),l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,selectedZoneIndex);
    if(subject==='source descriptor')capture.context.sources[0].reference.durationSamples++;else if(subject==='source name')capture.context.sources[0].name+=' changed';else if(subject==='sampler original')capture.device.sampler!.keyZones![selectedZoneIndex].sourceDurationSamples=101;else if(subject==='device original')capture.device.name+=' changed';else if(subject==='owner order')capture.context.deviceContext.tracks.find(x=>x.id===ownerId)!.deviceIds.reverse();else if(subject==='project name')capture.projectName+=' changed';else if(subject==='variant name')capture.variantName+=' changed';else capture.review.comparison.variantDeviceBypassEditContext!.devices.find(x=>x.id===deviceId)!.sampler!.rootNote++;
    expect(()=>producerFunction()(capture,l.project,l.variant)).toThrow();
  });
  // All six region editors compare the same source descriptor. Cover
  // each member once, then vary when the change arrives independently.
  for (const [phase, field] of [
    ['early', 'revision'],
    ['early', 'kind'],
    ['early', 'createdAt'],
    ['early', 'createdBy'],
    ['early', 'sha256'],
    ['early', 'byteLength'],
    ['early', 'sampleRate'],
    ['early', 'channels'],
    ['early', 'durationSamples'],
    ['early', 'name'],
    ['early', 'mimeType'],
    ['early', 'path'],
    ['queued', 'sha256'], ['late', 'sha256'],
  ] as const) it('refuses '+phase+' selected zone source '+field+' drift retaining legitimate changes',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,counts=effects(),bytes=await snapshotBytes();
    if(phase==='early'){changeBranch(id,project=>drift(project,field));await refuse(value,id);return;}
    if(phase==='queued'){
      const queue=projects as unknown as {mutateProject:(key:string,action:()=>Promise<void>)=>Promise<void>};let release!:()=>void,start!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),entered=new Promise<void>(resolve=>{start=resolve;});const blocker=queue.mutateProject('branch:'+id,async()=>{start();await gate;});await entered;
      const pending=projects.manageHumanVariants(value);changeBranch(id,project=>drift(project,field));const retained=structuredClone(privateBranch(id).current);release();await blocker;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.assets).toEqual(retained.assets);expect(effects()).toEqual(counts);
    }else{
      audio.prepareProject.mockImplementationOnce(async()=>{changeBranch(id,project=>drift(project,field));return undefined;});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);expect(audio.commitPreparedProject.mock.calls).toHaveLength(counts.commits);expect(journal.appendTransaction.mock.calls).toHaveLength(counts.transactions);await retainedCandidate(before,counts.writes);
    }
    const after=(await projects.getBranch(id))!;expect(after.devices).toEqual(before.devices);expect(after.tracks).toEqual(before.tracks);expect(after.assets).not.toEqual(before.assets);for(const[path,sha]of Object.entries(bytes))expect((await snapshotBytes())[path]).toBe(sha);
  });
  it('serializes duplicate captured range resets so exactly one commits',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,responses=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(responses.filter(x=>x.kind==='edit'&&x.result.status==='committed')).toHaveLength(1);expect(responses.filter(x=>x.kind==='edit'&&x.result.status==='conflict')).toHaveLength(1);preserved(before,(await projects.getBranch(id))!);
  });

  for(const kind of ['audio','instrument','aux','master']as const)it('resets captured zone bounds on a '+kind+' owner',async()=>{
    changeStoredMain(project=>{if(kind==='master'){const master=Object.values(project.tracks).find(track=>track.kind==='master')!;project.tracks[ownerId].deviceIds=project.tracks[ownerId].deviceIds.filter(id=>id!==deviceId);master.deviceIds.push(deviceId);project.devices[deviceId].trackId=master.id;}else project.tracks[ownerId].kind=kind;});
    const id=await prepared(),before=(await projects.getBranch(id))!;vi.advanceTimersByTime(1000);expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  for(const kind of ['folder','midi']as const)it('refuses reset on an ineligible '+kind+' owner',async()=>{
    const id=await prepared();changeBranch(id,project=>{project.tracks[ownerId].kind=kind;});await refuse(await request(id),id);const l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,selectedZoneIndex)).toThrow();
  });
  for(const mode of ['unconfigured','wrong format','wrong kind']as const)it('refuses '+mode+' Sampler reset without fallback',async()=>{
    const id=await prepared();changeBranch(id,project=>{const device=project.devices[deviceId];if(mode==='unconfigured')delete device.sampler;else if(mode==='wrong format')device.format='vst3';else device.builtinKind='utility';});await refuse(await request(id),id);const l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,selectedZoneIndex)).toThrow();
  });
  for(const original of ['device revision','device creation','base root','zone name','zone gain','parameter','owner order','master']as const)it('rejects changed complete '+original+' original without repairing it',async()=>{
    const id=await prepared(),value=await request(id);if(original==='device revision')value.expectedDevice.revision++;else if(original==='device creation')value.expectedDevice.createdAt='2026-10-01T00:00:00.000Z';else if(original==='base root')value.expectedDevice.sampler!.rootNote++;else if(original==='zone name')value.expectedDevice.sampler!.keyZones![0].name='changed';else if(original==='zone gain')value.expectedDevice.sampler!.keyZones![0].gainDb=1;else if(original==='parameter')value.expectedDevice.parameters.gain.name+=' changed';else if(original==='master')value.expectedSamplerZoneRegionReset.deviceContext.masterId='absent-master';else value.expectedSamplerZoneRegionReset.deviceContext.tracks.find(track=>track.id===ownerId)!.deviceIds.reverse();await refuse(value,id);
  });
  for(const malformed of ['base root','zone gain','zone envelope','overlapping zones','parameter descriptor']as const)it('refuses malformed full '+malformed+' originals in validator and producer',async()=>{
    const id=await prepared(),value=await request(id),l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId,selectedZoneIndex),device=structuredClone(value.expectedDevice);
    if(malformed==='base root')device.sampler!.rootNote=128;else if(malformed==='zone gain')device.sampler!.keyZones![0].gainDb=13;else if(malformed==='zone envelope')device.sampler!.keyZones![0].envelope!.attackSeconds=6;else if(malformed==='overlapping zones')device.sampler!.keyZones!.push(structuredClone(device.sampler!.keyZones![0]));else device.parameters.gain.defaultValue=NaN;
    expect(common.isHumanVariantSamplerZoneRegionResetValid(value.expectedSamplerZoneRegionReset,device,selectedZoneIndex)).toBe(false);value.expectedDevice=device;await refuse(value,id);captured.device=structuredClone(device);expect(()=>producerFunction()(captured,l.project,l.variant)).toThrow();
  });
  for(const scope of ['project creation','variant creation','project name','variant name']as const)it('rejects changed live '+scope+' producer scope',async()=>{
    const id=await prepared(),l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId,selectedZoneIndex);if(scope==='project creation')l.project.createdAt='2026-10-01T00:00:00.000Z';else if(scope==='variant creation')l.variant.createdAt='2026-10-01T00:00:00.000Z';else if(scope==='project name')l.project.name+=' changed';else l.variant.name+=' changed';expect(()=>producerFunction()(captured,l.project,l.variant)).toThrow();
  });


  for(const index of [0,7,15]as const)it('resets only selected slot '+index+' within sixteen mappings',async()=>{
    selectedZoneIndex=index;changeStoredMain(project=>{const device=project.devices[deviceId],zone=device.sampler!.keyZones![0];device.sampler!.keyZones=Array.from({length:16},(_,slot)=>({...structuredClone(zone),name:'Recorded slot '+slot,rootNote:64+slot,lowerKey:64+slot,upperKey:64+slot}));});
    const id=await prepared(),l=await local(id),before=(await projects.getBranch(id))!,capture=captureFunction()(l.review,l.project,l.variant,deviceId,index),value=producerFunction()(capture,l.project,l.variant);expect(value.zoneIndex).toBe(index);expect(value.expectedZone).toEqual(before.devices[deviceId].sampler!.keyZones![index]);vi.advanceTimersByTime(1000);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  for(const badIndex of [-1,.5,16,NaN,'0',null]as const)it('refuses invalid selected zone index '+String(badIndex),async()=>{const id=await prepared(),value=await request(id);await refuse({...value,zoneIndex:badIndex},id);});
  for(const shape of ['absent','empty','missing slot']as const)it('refuses '+shape+' zone mappings without substitute',async()=>{
    const id=await prepared(),value=await request(id);changeBranch(id,project=>{if(shape==='absent')delete project.devices[deviceId].sampler!.keyZones;else if(shape==='empty')project.devices[deviceId].sampler!.keyZones=[];});
    const index=shape==='missing slot'?1:0;await refuse({...value,zoneIndex:index},id);const l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,index)).toThrow();
  });
  for(const field of ['name','sourceStartSample','gainDb','assetId']as const)it('refuses changed captured selected-zone '+field+' record',async()=>{
    const id=await prepared(),value=await request(id);if(field==='name')value.expectedZone.name='changed';else if(field==='sourceStartSample')value.expectedZone.sourceStartSample=18;else if(field==='gainDb')value.expectedZone.gainDb=1;else value.expectedZone.assetId='uncaptured';await refuse(value,id);
    const l=await local(id),capture=captureFunction()(l.review,l.project,l.variant,deviceId,selectedZoneIndex);capture.zone=structuredClone(value.expectedZone);expect(()=>producerFunction()(capture,l.project,l.variant)).toThrow();
  });
  for(const phase of ['early','queued','late'] as const)for(const field of ['sha256'] as const)it('refuses '+phase+' unselected base source '+field+' drift retaining legitimate changes',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,counts=effects(),bytes=await snapshotBytes();
    if(phase==='early'){changeBranch(id,project=>drift(project,field,true));await refuse(value,id);return;}
    if(phase==='queued'){
      const queue=projects as unknown as {mutateProject:(key:string,action:()=>Promise<void>)=>Promise<void>};let release!:()=>void,start!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),entered=new Promise<void>(resolve=>{start=resolve;});const blocker=queue.mutateProject('branch:'+id,async()=>{start();await gate;});await entered;
      const pending=projects.manageHumanVariants(value);changeBranch(id,project=>drift(project,field,true));const retained=structuredClone(privateBranch(id).current);release();await blocker;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.assets).toEqual(retained.assets);expect(effects()).toEqual(counts);
    }else{
      audio.prepareProject.mockImplementationOnce(async()=>{changeBranch(id,project=>drift(project,field,true));return undefined;});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);expect(audio.commitPreparedProject.mock.calls).toHaveLength(counts.commits);expect(journal.appendTransaction.mock.calls).toHaveLength(counts.transactions);await retainedCandidate(before,counts.writes);
    }
    const after=(await projects.getBranch(id))!;expect(after.devices).toEqual(before.devices);expect(after.tracks).toEqual(before.tracks);expect(after.assets).not.toEqual(before.assets);for(const[path,sha]of Object.entries(bytes))expect((await snapshotBytes())[path]).toBe(sha);
  });
});
