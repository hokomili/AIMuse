import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject, type ProjectTransaction, type SamplerKeyZone } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantRequest, HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type SamplerZoneEnvelopeShapeResetRequest = Extract<HumanVariantRequest, { action: 'reset-sampler-zone-envelope-shape' }>;
describe('trusted captured variant recorded Sampler key-zone envelope shape reset with complete saved originals', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, ownerId: string, laneId: string, deviceLaneId: string, deviceId: string, targetId: string, devicePointId: string, routeId: string, peerRouteId: string;
  let originalZone: SamplerKeyZone;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-10T12:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_ENVELOPE_SHAPE_RESET_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-sampler-zone-envelope-shape-reset-')); await mkdir(root, { recursive: true });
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
    const baseAssetId = createId('asset'), zoneAssetId = createId('asset');
    for (const [id, name] of [[baseAssetId, 'Recorded base sample reference'], [zoneAssetId, 'Recorded zone sample reference']]) project.assets[id] = { ...project.assets[stateAssetId], id, kind: 'audio', name, mimeType: 'audio/wav', sampleRate: 48000, channels: 2, durationSamples: 4096 };
    project.devices[deviceId].builtinKind = 'sampler';
    project.devices[deviceId].sampler = { assetId: baseAssetId, rootNote: 61, sourceStartSample: 13, sourceDurationSamples: 2048, reverse: true, loopEnabled: true, loopCrossfadeSamples: 9,
      keyZones: [{ assetId: zoneAssetId, name: 'Literal <img src=x> zone', rootNote: 60, lowerKey: 50, upperKey: 70, lowerVelocity: .2, upperVelocity: .8, gainDb: .5, tuneSemitones: .5,
        envelope: { attackSeconds: .01, releaseSeconds: .2, decaySeconds: .1, sustainLevel: .6 }, sourceStartSample: 17, sourceDurationSamples: 100, reverse: false, loopEnabled: false, loopCrossfadeSamples: 5 }] };
    originalZone = structuredClone(project.devices[deviceId].sampler!.keyZones![0]);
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
  async function request(id: string, targetDeviceId = deviceId, zoneIndex = 0): Promise<SamplerZoneEnvelopeShapeResetRequest> {
    const comparison = await compare(id), context = comparison.variantDeviceBypassEditContext;
    if (!context) throw new Error('Expected complete recorded device and owner context.');
    const device = context.devices.find(row => row.id === targetDeviceId)!, zone = device.sampler?.keyZones?.[zoneIndex] ?? originalZone;
    return { action: 'reset-sampler-zone-envelope-shape', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedSamplerZoneEnvelopeShapeReset: structuredClone(context), expectedDevice: structuredClone(device), zoneIndex, expectedZone: structuredClone(zone) };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantSamplerZoneEnvelopeShapeResetEditDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantSamplerZoneEnvelopeShapeResetEditDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantSamplerZoneEnvelopeShapeResetEditRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantSamplerZoneEnvelopeShapeResetEditRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }




  function changeBranch(id: string, change: (project: AIMuseProject) => void) {
    const branch = privateBranch(id), graph = structuredClone(branch.current); change(graph); branch.current = graph;
  }
  function twoRecordedZones(project: AIMuseProject) {
    const sample = project.devices[deviceId].sampler!, zone = sample.keyZones![0];
    sample.keyZones = [structuredClone(zone), { ...structuredClone(zone), name: 'Second recorded zone', rootNote: 85, lowerKey: 80, upperKey: 90 }];
  }
  function resetZone(zone: SamplerKeyZone): SamplerKeyZone {
    const envelope = { ...zone.envelope! }; delete envelope.decaySeconds; delete envelope.sustainLevel;
    return { ...zone, envelope };
  }
  function preserved(before: AIMuseProject, after: AIMuseProject, targetDeviceId = deviceId, zoneIndex = 0) {
    for (const key of ['name','lyrics','settings','tracks','trackOrder','clips','takeLanes','compSegments','sends','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables','automationLanes','sidechains'] as const) expect(after[key],key).toEqual(before[key]);
    const devices = structuredClone(before.devices), original = devices[targetDeviceId];
    original.sampler = { ...original.sampler!, keyZones: original.sampler!.keyZones!.map((zone, index) => index === zoneIndex ? resetZone(zone) : zone) }; original.revision++; original.updatedAt = nowIso(); original.updatedBy = HUMAN_ACTOR.id;
    expect(after.devices).toEqual(devices);
  }

  it('[444 baseline] admits only the strict configured Sampler key-zone envelope shape reset packet', async () => {
    const id=await prepared(),value=await request(id); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedSamplerZoneEnvelopeShapeReset','expectedDevice','zoneIndex','expectedZone'].sort());
  });

  it('[444 baseline] captures detached settings and emits independent complete key-zone envelope shape reset packets', async () => {
    const id=await prepared(),{project,variant,review}=await local(id),captured=captureFunction()(review,project,variant,deviceId,0),before=structuredClone(captured),producer=producerFunction(),a=producer(captured,project,variant),b=producer(captured,project,variant);
    expect(captured.context).toEqual(review.comparison.variantDeviceBypassEditContext); expect(captured.device.sampler).toEqual(captured.context.devices.find(device=>device.id===deviceId)!.sampler); expect(captured.zoneIndex).toBe(0); expect(captured.zone).toEqual(captured.device.sampler!.keyZones![0]);
    for(const key of ['expectedSamplerZoneEnvelopeShapeReset','expectedDevice','expectedZone','expectedProject','expectedVariant','expectedComparison'] as const) expect(a[key]).not.toBe(b[key]);
    a.expectedZone.name='caller detached zone'; a.expectedDevice.sampler!.keyZones![0].name='caller zone'; a.expectedSamplerZoneEnvelopeShapeReset.devices[0].sampler!.assetId='caller reference'; a.expectedSamplerZoneEnvelopeShapeReset.tracks[0].deviceIds.reverse();
    review.comparison.variantDeviceBypassEditContext!.devices[0].sampler!.rootNote=0; expect(captured).toEqual(before); expect(b.expectedSamplerZoneEnvelopeShapeReset).toEqual(before.context); expect(b.expectedDevice).toEqual(before.device); expect(b.expectedZone).toEqual(before.zone);
  });

  it('resets only the selected zone envelope shape through one HUMAN operation with exact history and retained bytes', async () => {
    const id=await prepared(),before=(await projects.getBranch(id))!,mainBefore=structuredClone(main()),bytes=await snapshotBytes(),value=await request(id,deviceId);
    const dispatcher=projects as unknown as {applyBranchUnlocked:(id:string,transaction:ProjectTransaction,actor:typeof HUMAN_ACTOR,observation:SamplerZoneEnvelopeShapeResetRequest)=>Promise<unknown>},applied=vi.spyOn(dispatcher,'applyBranchUnlocked');
    vi.advanceTimersByTime(1000); expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}}); const after=(await projects.getBranch(id))!; preserved(before,after);
    expect(applied).toHaveBeenCalledTimes(1); const [appliedId,tx,actor,observed]=applied.mock.calls[0]; expect(appliedId).toBe(id); expect(actor).toEqual(HUMAN_ACTOR); expect(tx.actor).toEqual(HUMAN_ACTOR); expect(tx.clientOperationId).toMatch(/^human-variant-sampler-zone-envelope-shape-reset_/);
    expect(tx.operations).toEqual([{kind:'device.update',deviceId,changes:{sampler:{...before.devices[deviceId].sampler!,keyZones:before.devices[deviceId].sampler!.keyZones!.map((zone,index)=>index===0?resetZone(zone):zone)}},expectedRevision:before.devices[deviceId].revision,expectedDeviceCreatedAt:before.devices[deviceId].createdAt}]); expect(observed).toEqual(value);
    for(const field of ['tracks','devices','automationLanes','sidechains','lyrics','settings'] as const) expect(main()[field]).toEqual(mainBefore[field]);
    const snapshotId=main().variants[id].snapshotAssetId!,added=Object.keys(main().assets).filter(key=>!Object.hasOwn(mainBefore.assets,key)); expect(added).toEqual([snapshotId]); expect(main().assets).toEqual({...mainBefore.assets,[snapshotId]:main().assets[snapshotId]});
    for(const [path,sha] of Object.entries(bytes)) expect((await snapshotBytes())[path]).toBe(sha);
    await projects.undo(projectId);const restored=(await projects.getBranch(id))!;for(const key of ['devices','tracks','automationLanes','sidechains','assets'] as const)expect(restored[key]).toEqual(before[key]);
    await projects.redo(projectId);const redone=(await projects.getBranch(id))!;for(const key of ['devices','tracks','automationLanes','sidechains','assets'] as const)expect(redone[key]).toEqual(after[key]);
  });

  for(const kind of ['audio','instrument','aux','master'] as const) it('edits configured Sampler on a captured '+kind+' owner',async()=>{
    changeStoredMain(project=>{if(kind==='master'){project.tracks[ownerId].deviceIds=project.tracks[ownerId].deviceIds.filter(id=>id!==deviceId);project.tracks[masterId].deviceIds.push(deviceId);project.devices[deviceId].trackId=masterId;}else project.tracks[ownerId].kind=kind;});
    const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  for(const kind of ['folder','midi'] as const) it('refuses configured Sampler on an ineligible '+kind+' captured owner before effects',async()=>{
    const id=await prepared();changeBranch(id,project=>{project.tracks[ownerId].kind=kind;});const value=await request(id);await refuse(value,id);const l=await local(id),capture=captureFunction();expect(()=>capture(l.review,l.project,l.variant,deviceId,0)).toThrow();
  });

  it('keeps all sixteen key zones and saved parameters beyond one hundred',async()=>{
    changeStoredMain(project=>{const sample=project.devices[deviceId].sampler!,zone=sample.keyZones![0];sample.keyZones=Array.from({length:16},(_,index)=>({...structuredClone(zone),name:'Recorded zone '+index,lowerKey:64+2*index,upperKey:65+2*index,rootNote:64+2*index}));for(let n=0;n<137;n++){const key='complete_parameter_'+n;project.devices[deviceId].parameters[key]={id:key,name:key,value:.25,defaultValue:0,min:0,max:1,automatable:true};}});
    const id=await prepared(),l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId,0),producer=producerFunction();expect(captured.device.sampler!.keyZones).toHaveLength(16);expect(Object.keys(captured.device.parameters)).toHaveLength(139);
    const before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producer(captured,l.project,l.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });



  it('rejects every caller-only authority key before effects', async () => {
    const id = await prepared();
    const keys = ['name', 'envelope', 'attackSeconds', 'releaseSeconds', 'decaySeconds', 'sustainLevel', 'actor', 'transaction', 'operations', 'device', 'changes', 'sampler', 'assetId', 'keyZones', 'reverse', 'loopEnabled', 'rootNote', 'tuneSemitones', 'gainDb', 'lowerVelocity', 'upperVelocity', 'lowerKey', 'upperKey'];
    const extras = Object.fromEntries(keys.map(field => [field, field==='actor'?{kind:'ai',id:'fixture-ai'}:field==='operations'?[{kind:'device.delete',deviceId}]:{rootNote:0}]));
    const packet = withRejectedAuthority(await request(id), extras);
    await refuse(packet, id);
  });

  for(const mode of ['missing settings','wrong builtin kind',...common.HumanVariantDeviceOriginalSchema.shape.format.options.filter(format=>format!=='builtin')]) it('rejects '+mode+' as a configured Sampler without creating settings',async()=>{
    const id=await prepared();changeBranch(id,project=>{const device=project.devices[deviceId];delete device.sampler;if(mode==='wrong builtin kind')device.builtinKind='utility';else if(mode!=='missing settings'){device.format=mode as typeof device.format;delete device.builtinKind;}});
    const value=await request(id);await refuse(value,id);const l=await local(id),capture=captureFunction();expect(()=>capture(l.review,l.project,l.variant,deviceId,0)).toThrow();
  });

  it('rejects an absent captured device identity',async()=>{const id=await prepared(),value=await request(id);value.expectedDevice.id='absent-device';await refuse(value,id);});

  for(const subject of ['device descriptor','base root MIDI note','base reference','zone reference','zone envelope','owner metadata'] as const) it('rejects altered expected '+subject+' before effects',async()=>{
    const id=await prepared(),value=await request(id);
    if(subject==='device descriptor')value.expectedDevice.parameters.gain.unit='caller unit';else if(subject==='base root MIDI note')value.expectedDevice.sampler!.rootNote=0;else if(subject==='base reference')value.expectedDevice.sampler!.assetId='caller-base';
    else if(subject==='zone reference')value.expectedDevice.sampler!.keyZones![0].assetId='caller-zone';else if(subject==='zone envelope')value.expectedDevice.sampler!.keyZones![0].envelope!.sustainLevel=.3;else value.expectedSamplerZoneEnvelopeShapeReset.tracks[0].createdBy='caller owner';
    await refuse(value,id);
  });

  for(const drift of ['base root MIDI note','base loop','base range','base reverse','base reference','zone root MIDI note','zone envelope','device creator','saved parameter','owner chain','owner creator','root order','asset metadata','automation point','sidechain'] as const) it('rejects captured '+drift+' drift before effects',async()=>{
    const id=await prepared(),value=await request(id);changeBranch(id,project=>{
      const device=project.devices[deviceId],sample=device.sampler!;
      if(drift==='base root MIDI note')sample.rootNote=0;else if(drift==='base loop')sample.loopEnabled=!sample.loopEnabled;else if(drift==='base range')sample.sourceStartSample!++;else if(drift==='base reverse')sample.reverse=false;else if(drift==='base reference')sample.assetId=sample.keyZones![0].assetId;
      else if(drift==='zone root MIDI note')sample.keyZones![0].rootNote++;else if(drift==='zone envelope')sample.keyZones![0].envelope!.sustainLevel=.3;else if(drift==='device creator')device.createdBy='changed creator';else if(drift==='saved parameter')device.parameters.gain.defaultValue=1;
      else if(drift==='owner chain')project.tracks[ownerId].deviceIds.reverse();else if(drift==='owner creator')project.tracks[ownerId].createdBy='changed owner';else if(drift==='root order')project.trackOrder.reverse();
      else if(drift==='asset metadata')project.assets[sample.assetId].createdBy='changed source';else if(drift==='automation point')project.automationLanes[deviceLaneId].points[devicePointId].value=3;else project.sidechains[routeId].enabled=true;
    });await refuse(value,id);
  });

  for(const subject of ['device settings','context settings','context owner','project name','variant name'] as const) it('rejects altered captured '+subject+' before the producer can emit a packet',async()=>{
    const id=await prepared(),l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId,0),producer=producerFunction(),calls=journal.appendTransaction.mock.calls.length;
    if(subject==='device settings')captured.device.sampler!.keyZones![0].name='altered';else if(subject==='context settings')captured.context.devices[0].sampler!.reverse=false;else if(subject==='context owner')captured.context.tracks[0].name='altered';else if(subject==='project name')captured.projectName='another project';else captured.variantName='another variant';
    expect(()=>producer(captured,l.project,l.variant)).toThrow();expect(journal.appendTransaction.mock.calls).toHaveLength(calls);
  });

  for(const field of ['project revision','variant revision','project creation','variant creation','variant status','project name','variant name'] as const) it('rejects changed active '+field+' before producing zone envelope shape',async()=>{
    const id=await prepared(),l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId,0),producer=producerFunction(),project=structuredClone(l.project),variant=structuredClone(l.variant);
    if(field==='project revision')project.revision++;else if(field==='variant revision')variant.revision++;else if(field==='project creation')project.createdAt='2026-09-02T03:00:00.000Z';else if(field==='variant creation')variant.createdAt='2026-09-02T03:00:00.000Z';else if(field==='variant status')variant.status='discarded';else if(field==='project name')project.name='changed active project';else variant.name='changed active variant';
    expect(()=>producer(captured,project,variant)).toThrow();
  });

  for(const missing of ['context','sampler base reference','sampler base root','device creator','owner membership','master identity','zone root','zone mapping','zone source'] as const) it('rejects incomplete '+missing+' model comparison before capture',async()=>{
    const id=await prepared(),l=await local(id),capture=captureFunction(),context=l.review.comparison.variantDeviceBypassEditContext!;
    if(missing==='context')delete l.review.comparison.variantDeviceBypassEditContext;else if(missing==='sampler base reference')delete(context.devices[0].sampler as Partial<NonNullable<AIMuseProject['devices'][string]['sampler']>>).assetId;
    else if(missing==='sampler base root')delete(context.devices[0].sampler as Partial<NonNullable<AIMuseProject['devices'][string]['sampler']>>).rootNote;else if(missing==='zone root')delete(context.devices[0].sampler!.keyZones![0] as Partial<SamplerKeyZone>).rootNote;else if(missing==='zone mapping')delete(context.devices[0].sampler!.keyZones![0] as Partial<SamplerKeyZone>).lowerKey;else if(missing==='zone source')delete(context.devices[0].sampler!.keyZones![0] as Partial<SamplerKeyZone>).assetId;else if(missing==='device creator')delete(context.devices[0] as Partial<AIMuseProject['devices'][string]>).createdBy;else if(missing==='owner membership')context.tracks.find(owner=>owner.id===ownerId)!.deviceIds.pop();else context.masterId='absent-master';
    expect(()=>capture(l.review,l.project,l.variant,deviceId,0)).toThrow();
  });



  for(const subject of ['project revision','variant revision','variant snapshot','comparison hash'] as const) it('rejects stale '+subject+' observed request without effects',async()=>{
    const id=await prepared(),value=await request(id);if(subject==='project revision')value.expectedProject.revision++;else if(subject==='variant revision')value.expectedVariant.revision++;else if(subject==='variant snapshot')value.expectedVariant.snapshotAssetId='another-snapshot';else value.expectedComparison.stateSha256='c'.repeat(64);await refuse(value,id);
  });

  for(const boundary of ['main','branch'] as const) it('rejects queued '+boundary+' drift before installation',async()=>{
    const id=await prepared(),value=await request(id),queue=projects as unknown as {mutateProject:(key:string,action:()=>Promise<void>)=>Promise<void>};
    let sustain!:()=>void,start!:()=>void;const gate=new Promise<void>(resolve=>{sustain=resolve;}),entered=new Promise<void>(resolve=>{start=resolve;});
    const blocker=queue.mutateProject('branch:'+id,async()=>{start();await gate;});await entered;
    const pending=projects.manageHumanVariants(value);if(boundary==='main')changeStoredMain(project=>{project.lyrics+=' queued change';});else changeBranch(id,project=>{project.devices[deviceId].sampler!.keyZones![0].name='queued zone change';});
    const before=structuredClone(privateBranch(id).current),calls=journal.appendTransaction.mock.calls.length,written=writes.mock.calls.length,prepares=audio.prepareProject.mock.calls.length;sustain();await blocker;
    expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.devices).toEqual(before.devices);expect((await projects.getBranch(id))!.tracks).toEqual(before.tracks);
    expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(writes.mock.calls).toHaveLength(written);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);
  });


  it('serializes duplicate captured key-zone envelope shape resets so exactly one commits',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,responses=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);
    expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='committed')).toHaveLength(1);expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='conflict')).toHaveLength(1);preserved(before,(await projects.getBranch(id))!);
  });


  for(const zoneIndex of [0,1]) it('edits explicitly selected recorded zone slot '+zoneIndex+' with every other setting exact',async()=>{
    changeStoredMain(twoRecordedZones);const id=await prepared(),l=await local(id),before=(await projects.getBranch(id))!,captured=captureFunction()(l.review,l.project,l.variant,deviceId,zoneIndex),value=producerFunction()(captured,l.project,l.variant);
    expect(value.zoneIndex).toBe(zoneIndex);expect(value.expectedZone).toEqual(before.devices[deviceId].sampler!.keyZones![zoneIndex]);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,deviceId,zoneIndex);
  });

  it('edits the final sixteenth recorded slot without replacing any other zone',async()=>{
    changeStoredMain(project=>{const sample=project.devices[deviceId].sampler!,zone=sample.keyZones![0];sample.keyZones=Array.from({length:16},(_,index)=>({...structuredClone(zone),name:'Recorded zone '+index,lowerKey:64+2*index,upperKey:65+2*index,rootNote:64+2*index}));});
    const id=await prepared(),l=await local(id),before=(await projects.getBranch(id))!,captured=captureFunction()(l.review,l.project,l.variant,deviceId,15),value=producerFunction()(captured,l.project,l.variant);expect(value.zoneIndex).toBe(15);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,deviceId,15);
  });

  for(const [label,zoneIndex] of [['undefined',undefined],['null',null],['string','0'],['negative',-1],['sixteen',16],['fraction',.5],['true',true],['false',false],['object',{}],['NaN',NaN],['infinity',Infinity]] as const) it('rejects invalid recorded zone slot '+label+' without effects or fallback',async()=>{
    const id=await prepared(),value=await request(id);await refuse({...value,zoneIndex},id);const l=await local(id),capture=captureFunction(),captured=capture(l.review,l.project,l.variant,deviceId,0);expect(()=>capture(l.review,l.project,l.variant,deviceId,zoneIndex as number)).toThrow();captured.zoneIndex=zoneIndex as number;expect(()=>producerFunction()(captured,l.project,l.variant)).toThrow();
  });

  for(const mode of ['absent zones','empty zones','missing selected slot'] as const) it('rejects '+mode+' without creating or substituting a recorded zone',async()=>{
    const id=await prepared(),zoneIndex=mode==='missing selected slot'?1:0;changeBranch(id,project=>{const sample=project.devices[deviceId].sampler!;if(mode==='absent zones')delete sample.keyZones;else if(mode==='empty zones')sample.keyZones=[];});const value=await request(id,deviceId,zoneIndex);await refuse(value,id);const l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,zoneIndex)).toThrow();
  });

  for(const tuneSemitones of [-38,38]) it('retains tuning '+tuneSemitones+' at its mapped limit when changing zone envelope shape',async()=>{
    changeStoredMain(project=>{project.devices[deviceId].sampler!.keyZones![0].tuneSemitones=tuneSemitones;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id,deviceId);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  for(const upperKey of [12,80]) it('retains an asymmetric saved mapping and its tuning boundary while resetting shape at saved upper key '+upperKey,async()=>{
    changeStoredMain(project=>{const zone=project.devices[deviceId].sampler!.keyZones![0];zone.lowerKey=12;zone.upperKey=upperKey;zone.tuneSemitones=28;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id,deviceId);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });


  for(const field of ['name','reference','root','key bounds','velocity','envelope'] as const) it('rejects altered full expected zone '+field+' in both Main and detached producer',async()=>{
    const id=await prepared(),value=await request(id),l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId,0);
    const alter=(zone:SamplerKeyZone)=>{if(field==='name')zone.name='Changed original name';else if(field==='reference')zone.assetId='changed_original_reference';else if(field==='root')zone.rootNote++;else if(field==='key bounds')zone.upperKey++;else if(field==='velocity')zone.upperVelocity=.7;else zone.envelope!.sustainLevel=.02;};
    alter(value.expectedZone);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);alter(captured.zone);expect(()=>producerFunction()(captured,l.project,l.variant)).toThrow();
  });

  for(const drift of ['zone order','zone name','zone keys','zone velocity','zone tuning','zone gain','zone reverse','zone loop','other zone root'] as const) it('rejects captured recorded mapping '+drift+' drift without retargeting a slot',async()=>{
    changeStoredMain(twoRecordedZones);const id=await prepared(),value=await request(id);changeBranch(id,project=>{const zones=project.devices[deviceId].sampler!.keyZones!,zone=zones[0];
      if(drift==='zone order')zones.reverse();else if(drift==='zone name')zone.name='Changed saved zone';else if(drift==='zone keys')zone.upperKey++;else if(drift==='zone velocity')zone.upperVelocity=.7;else if(drift==='zone tuning')zone.tuneSemitones=.75;else if(drift==='zone gain')zone.gainDb=.75;else if(drift==='zone reverse')zone.reverse=!zone.reverse;else if(drift==='zone loop')zone.loopEnabled=!zone.loopEnabled;else zones[1].rootNote++;
    });await refuse(value,id);
  });

  it('rejects unknown fields inside a supplied full zone original before effects',async()=>{
    const id=await prepared(),value=await request(id);await refuse({...value,expectedZone:{...value.expectedZone,injected:true}},id);const l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId,0);Object.assign(captured.zone,{injected:true});expect(()=>producerFunction()(captured,l.project,l.variant)).toThrow();
  });



  for(const shape of ['both saved','decay only','sustain only','explicit playback defaults','zero shape'] as const) it('removes '+shape+' shape fields while retaining required times and exact history',async()=>{
    changeStoredMain(project=>{const envelope=project.devices[deviceId].sampler!.keyZones![0].envelope!;if(shape==='decay only')delete envelope.sustainLevel;else if(shape==='sustain only')delete envelope.decaySeconds;else if(shape==='explicit playback defaults'){envelope.decaySeconds=0;envelope.sustainLevel=1;}else if(shape==='zero shape'){envelope.decaySeconds=0;envelope.sustainLevel=0;}});
    const id=await prepared(),before=(await projects.getBranch(id))!,l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId,0),value=producerFunction()(captured,l.project,l.variant);
    expect(captured.zone.envelope).toEqual(before.devices[deviceId].sampler!.keyZones![0].envelope);expect(value.expectedZone.envelope).toEqual(captured.zone.envelope);
    expect(Object.hasOwn(captured.zone.envelope!,'decaySeconds')).toBe(shape!=='sustain only');expect(Object.hasOwn(captured.zone.envelope!,'sustainLevel')).toBe(shape!=='decay only');
    expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);
    expect(after.devices[deviceId].sampler!.keyZones![0].envelope).toEqual({attackSeconds:.01,releaseSeconds:.2});expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![0].envelope!,'decaySeconds')).toBe(false);expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![0].envelope!,'sustainLevel')).toBe(false);
    await projects.undo(projectId);expect((await projects.getBranch(id))!.devices).toEqual(before.devices);await projects.redo(projectId);expect((await projects.getBranch(id))!.devices).toEqual(after.devices);
  });
  for(const field of ['name','tuneSemitones','gainDb','lowerVelocity','upperVelocity','reverse','loopEnabled'] as const) it('preserves absent unrelated zone '+field+' while resetting shape',async()=>{
    changeStoredMain(project=>{delete project.devices[deviceId].sampler!.keyZones![0][field];});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id,deviceId);expect(Object.hasOwn(value.expectedZone,field)).toBe(false);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  for(const zoneIndex of [0,1]) it('refuses shape reset for Shared envelope in explicit recorded slot '+zoneIndex+' without initializing it',async()=>{
    changeStoredMain(project=>{twoRecordedZones(project);delete project.devices[deviceId].sampler!.keyZones![zoneIndex].envelope;});const id=await prepared(),value=await request(id,deviceId,zoneIndex),l=await local(id);expect(Object.hasOwn(value.expectedZone,'envelope')).toBe(false);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,zoneIndex)).toThrow();expect(common.isHumanVariantSamplerZoneEnvelopeShapeResetValid(value.expectedDevice,zoneIndex)).toBe(false);
  });
  it('keeps a Shared peer absent while resetting shape on the selected Zone slot',async()=>{
    changeStoredMain(project=>{twoRecordedZones(project);delete project.devices[deviceId].sampler!.keyZones![1].envelope;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id,deviceId);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);expect(Object.hasOwn((await projects.getBranch(id))!.devices[deviceId].sampler!.keyZones![1],'envelope')).toBe(false);
  });


  for(const malformed of ['missing attack','missing release','attack negative','attack above limit','release above limit','decay above limit','sustain above limit'] as const) it('refuses malformed original envelope '+malformed+' without repairing it through shape deletion',async()=>{
    const id=await prepared(),value=await request(id,deviceId),l=await local(id);const alter=(zone:SamplerKeyZone)=>{const envelope=zone.envelope!;if(malformed==='missing attack')delete (envelope as Partial<typeof envelope>).attackSeconds;else if(malformed==='missing release')delete (envelope as Partial<typeof envelope>).releaseSeconds;else if(malformed==='attack negative')envelope.attackSeconds=-.001;else if(malformed==='attack above limit')envelope.attackSeconds=5.001;else if(malformed==='release above limit')envelope.releaseSeconds=10.001;else if(malformed==='decay above limit')envelope.decaySeconds=10.001;else envelope.sustainLevel=1.001;};
    const badDevice=structuredClone(value.expectedDevice);alter(badDevice.sampler!.keyZones![0]);expect(common.isHumanVariantSamplerZoneEnvelopeShapeResetValid(badDevice,0)).toBe(false);alter(l.review.comparison.variantDeviceBypassEditContext!.devices.find(row=>row.id===deviceId)!.sampler!.keyZones![0]);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,0)).toThrow();changeBranch(id,project=>alter(project.devices[deviceId].sampler!.keyZones![0]));await refuse(value,id);
  });

  for(const shared of ['absent shared times','shared attack beyond Zone limit','shared release beyond Zone limit'] as const) it('changes static Zone shape with '+shared+' without inserting or replacing shared parameters',async()=>{
    changeStoredMain(project=>{const device=project.devices[deviceId];if(shared!=='absent shared times'){const key=shared==='shared attack beyond Zone limit'?'attack':'release',value=key==='attack'?6:11;device.parameters[key]={id:key,name:'Captured shared '+key,value,defaultValue:.1,min:-1,max:12,unit:'s',automatable:true};}});
    const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id,deviceId);expect(common.isHumanVariantSamplerZoneEnvelopeShapeResetValid(value.expectedDevice,0)).toBe(true);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);expect((await projects.getBranch(id))!.devices[deviceId].parameters).toEqual(before.devices[deviceId].parameters);
  });
  for(const drift of ['attack','release','decay','sustain','mode'] as const) it('rejects captured envelope '+drift+' drift before installation',async()=>{
    const id=await prepared(),value=await request(id,deviceId);changeBranch(id,project=>{const zone=project.devices[deviceId].sampler!.keyZones![0];if(drift==='mode')delete zone.envelope;else if(drift==='attack')zone.envelope!.attackSeconds=.03;else if(drift==='release')zone.envelope!.releaseSeconds=.4;else if(drift==='decay')zone.envelope!.decaySeconds=.3;else zone.envelope!.sustainLevel=.7;});await refuse(value,id);
  });

  for(const drift of ['attack','mode'] as const) it('keeps legitimate late envelope '+drift+' drift and candidate bytes without installing the reset shape',async()=>{
    const id=await prepared(),value=await request(id,deviceId),before=(await projects.getBranch(id))!,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,count=writes.mock.calls.length,bytes=await snapshotBytes();
    audio.prepareProject.mockImplementationOnce(async()=>{changeBranch(id,project=>{const zone=project.devices[deviceId].sampler!.keyZones![0];if(drift==='mode')delete zone.envelope;else zone.envelope!.attackSeconds=.4;});return undefined;});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});
    const expected=structuredClone(before.devices);if(drift==='mode')delete expected[deviceId].sampler!.keyZones![0].envelope;else expected[deviceId].sampler!.keyZones![0].envelope!.attackSeconds=.4;expect((await projects.getBranch(id))!.devices).toEqual(expected);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);expect(writes.mock.calls.length).toBeGreaterThan(count);for(const [path,sha] of Object.entries(bytes))expect((await snapshotBytes())[path]).toBe(sha);
  });


  for(const zoneIndex of [0,1]) it('refuses already reset Zone slot '+zoneIndex+' without effects or recreating shape fields',async()=>{
    changeStoredMain(project=>{twoRecordedZones(project);const envelope=project.devices[deviceId].sampler!.keyZones![zoneIndex].envelope!;delete envelope.decaySeconds;delete envelope.sustainLevel;});
    const id=await prepared(),value=await request(id,deviceId,zoneIndex),l=await local(id);
    expect(value.expectedZone.envelope).toEqual({attackSeconds:.01,releaseSeconds:.2});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(common.isHumanVariantSamplerZoneEnvelopeShapeResetValid(value.expectedDevice,zoneIndex)).toBe(false);await refuse(value,id);
    expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,zoneIndex)).toThrow();
    const captured={review:l.review,context:structuredClone(value.expectedSamplerZoneEnvelopeShapeReset),device:structuredClone(value.expectedDevice),zoneIndex,zone:structuredClone(value.expectedZone),projectName:l.project.name,variantName:l.variant.name};
    expect(()=>producerFunction()(captured,l.project,l.variant)).toThrow();
  });

});
