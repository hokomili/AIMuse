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
import type { HumanVariantRequest, HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type SamplerLoopRequest = Extract<HumanVariantRequest, { action: 'edit-sampler-loop' }>;
describe('trusted captured variant base Sampler loop with complete saved originals', () => {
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
    evidenceRoot = process.env.AIMUSE_VARIANT_SAMPLER_LOOP_EDIT_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-sampler-loop-')); await mkdir(root, { recursive: true });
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
      keyZones: [{ assetId: zoneAssetId, name: 'Literal <img src=x> zone', rootNote: 60, lowerKey: 50, upperKey: 70, lowerVelocity: .2, upperVelocity: .8, gainDb: -3, tuneSemitones: .5,
        envelope: { attackSeconds: .01, releaseSeconds: .2, decaySeconds: .1, sustainLevel: .6 }, sourceStartSample: 17, sourceDurationSamples: 100, reverse: false, loopEnabled: false, loopCrossfadeSamples: 5 }] };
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
  async function request(id: string, targetDeviceId = deviceId, loopEnabled?: boolean): Promise<SamplerLoopRequest> {
    const comparison = await compare(id), context = comparison.variantDeviceBypassEditContext;
    if (!context) throw new Error('Expected complete recorded device and owner context.');
    const device = context.devices.find(row => row.id === targetDeviceId)!;
    return { action: 'edit-sampler-loop', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedSamplerLoopEdit: structuredClone(context), expectedDevice: structuredClone(device), loopEnabled: loopEnabled ?? !(device.sampler?.loopEnabled ?? false) };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantSamplerLoopEditDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantSamplerLoopEditDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantSamplerLoopEditRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantSamplerLoopEditRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }

  function changeBranch(id: string, change: (project: AIMuseProject) => void) {
    const branch = privateBranch(id), graph = structuredClone(branch.current); change(graph); branch.current = graph;
  }
  function preserved(before: AIMuseProject, after: AIMuseProject, loopEnabled: boolean, targetDeviceId = deviceId) {
    for (const key of ['name','lyrics','settings','tracks','trackOrder','clips','takeLanes','compSegments','sends','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables','automationLanes','sidechains'] as const) expect(after[key],key).toEqual(before[key]);
    const devices = structuredClone(before.devices), original = devices[targetDeviceId];
    original.sampler = { ...original.sampler!, loopEnabled }; original.revision++; original.updatedAt = nowIso(); original.updatedBy = HUMAN_ACTOR.id;
    expect(after.devices).toEqual(devices);
  }
  it('[411 baseline] admits only the strict configured Sampler base loop packet', async () => {
    const id=await prepared(),value=await request(id); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedSamplerLoopEdit','expectedDevice','loopEnabled'].sort());
  });
  it('[411 baseline] captures detached settings and emits independent complete loop packets', async () => {
    const id=await prepared(),{project,variant,review}=await local(id),captured=captureFunction()(review,project,variant,deviceId),before=structuredClone(captured),producer=producerFunction(),a=producer(captured,project,variant,false),b=producer(captured,project,variant,false);
    expect(captured.context).toEqual(review.comparison.variantDeviceBypassEditContext); expect(captured.device.sampler).toEqual(captured.context.devices.find(device=>device.id===deviceId)!.sampler);
    for(const key of ['expectedSamplerLoopEdit','expectedDevice','expectedProject','expectedVariant','expectedComparison'] as const) expect(a[key]).not.toBe(b[key]);
    a.expectedDevice.sampler!.keyZones![0].name='caller zone'; a.expectedSamplerLoopEdit.devices[0].sampler!.assetId='caller reference'; a.expectedSamplerLoopEdit.tracks[0].deviceIds.reverse();
    review.comparison.variantDeviceBypassEditContext!.devices[0].sampler!.loopEnabled=false; expect(captured).toEqual(before); expect(b.expectedSamplerLoopEdit).toEqual(before.context); expect(b.expectedDevice).toEqual(before.device);
  });
  it('edits only base loop through one HUMAN operation with exact history and retained bytes', async () => {
    const id=await prepared(),before=(await projects.getBranch(id))!,mainBefore=structuredClone(main()),bytes=await snapshotBytes(),value=await request(id,deviceId,false);
    const dispatcher=projects as unknown as {applyBranchUnlocked:(id:string,transaction:ProjectTransaction,actor:typeof HUMAN_ACTOR,observation:SamplerLoopRequest)=>Promise<unknown>},applied=vi.spyOn(dispatcher,'applyBranchUnlocked');
    vi.advanceTimersByTime(1000); expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}}); const after=(await projects.getBranch(id))!; preserved(before,after,false);
    expect(applied).toHaveBeenCalledTimes(1); const [appliedId,tx,actor,observed]=applied.mock.calls[0]; expect(appliedId).toBe(id); expect(actor).toEqual(HUMAN_ACTOR); expect(tx.actor).toEqual(HUMAN_ACTOR); expect(tx.clientOperationId).toMatch(/^human-variant-sampler-loop-edit_/);
    expect(tx.operations).toEqual([{kind:'device.update',deviceId,changes:{sampler:{...before.devices[deviceId].sampler!,loopEnabled:false}},expectedRevision:before.devices[deviceId].revision,expectedDeviceCreatedAt:before.devices[deviceId].createdAt}]); expect(observed).toEqual(value);
    for(const field of ['tracks','devices','automationLanes','sidechains','lyrics','settings'] as const) expect(main()[field]).toEqual(mainBefore[field]);
    const snapshotId=main().variants[id].snapshotAssetId!,added=Object.keys(main().assets).filter(key=>!Object.hasOwn(mainBefore.assets,key)); expect(added).toEqual([snapshotId]); expect(main().assets).toEqual({...mainBefore.assets,[snapshotId]:main().assets[snapshotId]});
    for(const [path,sha] of Object.entries(bytes)) expect((await snapshotBytes())[path]).toBe(sha);
    await projects.undo(projectId);const restored=(await projects.getBranch(id))!;for(const key of ['devices','tracks','automationLanes','sidechains','assets'] as const)expect(restored[key]).toEqual(before[key]);
    await projects.redo(projectId);const redone=(await projects.getBranch(id))!;for(const key of ['devices','tracks','automationLanes','sidechains','assets'] as const)expect(redone[key]).toEqual(after[key]);
  });
  for(const original of [false,true]) it('changes recorded base loop from '+original+' without changing zone loop',async()=>{
    changeStoredMain(project=>{project.devices[deviceId].sampler!.loopEnabled=original;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,!original);
  });
  it('admits explicit loopEnabled from an absent optional flag while Undo restores its absence',async()=>{
    changeStoredMain(project=>{delete project.devices[deviceId].sampler!.loopEnabled;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(Object.hasOwn(before.devices[deviceId].sampler!,'loopEnabled')).toBe(false);
    const l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId),producer=producerFunction();expect(()=>producer(captured,l.project,l.variant,false)).toThrow();const value=producer(captured,l.project,l.variant,true);
    expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,true);await projects.undo(projectId);expect((await projects.getBranch(id))!.devices[deviceId]).toEqual(before.devices[deviceId]);
  });
  for(const kind of ['audio', 'master'] as const) it('edits configured Sampler on a captured '+kind+' owner',async()=>{
    changeStoredMain(project=>{if(kind==='master'){project.tracks[ownerId].deviceIds=project.tracks[ownerId].deviceIds.filter(id=>id!==deviceId);project.tracks[masterId].deviceIds.push(deviceId);project.devices[deviceId].trackId=masterId;}else project.tracks[ownerId].kind=kind;});
    const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,false);
  });
  for(const kind of ['folder','midi'] as const) it('refuses configured Sampler on an ineligible '+kind+' captured owner before effects',async()=>{
    const id=await prepared();changeBranch(id,project=>{project.tracks[ownerId].kind=kind;});const value=await request(id);await refuse(value,id);const l=await local(id),capture=captureFunction();expect(()=>capture(l.review,l.project,l.variant,deviceId)).toThrow();
  });
  it('keeps all sixteen key zones and saved parameters beyond one hundred',async()=>{
    changeStoredMain(project=>{const sample=project.devices[deviceId].sampler!,zone=sample.keyZones![0];sample.keyZones=Array.from({length:16},(_,index)=>({...structuredClone(zone),name:'Recorded zone '+index,lowerKey:index,upperKey:index,rootNote:index}));for(let n=0;n<137;n++){const key='complete_parameter_'+n;project.devices[deviceId].parameters[key]={id:key,name:key,value:.25,defaultValue:0,min:0,max:1,automatable:true};}});
    const id=await prepared(),l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId),producer=producerFunction();expect(captured.device.sampler!.keyZones).toHaveLength(16);expect(Object.keys(captured.device.parameters)).toHaveLength(139);
    const before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producer(captured,l.project,l.variant,false))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,false);
  });

  for(const [label,loopEnabled] of [['undefined',undefined],['null',null],['string','false'],['zero',0],['one',1],['object',{}],['NaN',NaN],['positive infinity',Infinity]] as const) it('rejects non boolean loopEnabled '+label+' before effects',async()=>{
    const id=await prepared(),value=await request(id);await refuse({...value,loopEnabled},id);const l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId),producer=producerFunction();expect(()=>producer(captured,l.project,l.variant,loopEnabled as unknown as boolean)).toThrow();
  });
  it('rejects every caller-only authority key before effects', async () => {
    const id = await prepared();
    const keys = ['actor', 'transaction', 'operations', 'device', 'changes', 'sampler', 'assetId', 'keyZones'];
    const extras = Object.fromEntries(keys.map(field => [field, field==='actor'?{kind:'ai',id:'fixture-ai'}:field==='operations'?[{kind:'device.delete',deviceId}]:{loopEnabled:false}]));
    const packet = withRejectedAuthority(await request(id), extras);
    await refuse(packet, id);
  });
  for(const original of [false,true]) it('rejects unchanged recorded loopEnabled '+original+' without effects',async()=>{
    changeStoredMain(project=>{project.devices[deviceId].sampler!.loopEnabled=original;});const id=await prepared(),value=await request(id,deviceId,original);await refuse(value,id);const l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId),producer=producerFunction();expect(()=>producer(captured,l.project,l.variant,original)).toThrow();
  });
  it('rejects unchanged implicit disabled loop from an absent optional loopEnabled',async()=>{
    changeStoredMain(project=>{delete project.devices[deviceId].sampler!.loopEnabled;});const id=await prepared();await refuse(await request(id,deviceId,false),id);
  });
  for(const mode of ['missing settings','wrong builtin kind',...common.HumanVariantDeviceOriginalSchema.shape.format.options.filter(format=>format!=='builtin')]) it('rejects '+mode+' as a configured Sampler without creating settings',async()=>{
    const id=await prepared();changeBranch(id,project=>{const device=project.devices[deviceId];delete device.sampler;if(mode==='wrong builtin kind')device.builtinKind='utility';else if(mode!=='missing settings'){device.format=mode as typeof device.format;delete device.builtinKind;}});
    const value=await request(id);await refuse(value,id);const l=await local(id),capture=captureFunction();expect(()=>capture(l.review,l.project,l.variant,deviceId)).toThrow();
  });
  it('rejects an absent captured device identity',async()=>{const id=await prepared(),value=await request(id);value.expectedDevice.id='absent-device';await refuse(value,id);});
  for(const subject of ['device descriptor', 'base loop', 'owner metadata'] as const) it('rejects altered expected '+subject+' before effects',async()=>{
    const id=await prepared(),value=await request(id);
    if(subject==='device descriptor')value.expectedDevice.parameters.gain.unit='caller unit';else if(subject==='base loop')value.expectedDevice.sampler!.loopEnabled=false;else value.expectedSamplerLoopEdit.tracks[0].createdBy='caller owner';
    await refuse(value,id);
  });
  for(const drift of ['base root', 'base range', 'base reverse', 'zone loop'] as const) it('rejects captured '+drift+' drift before effects',async()=>{
    const id=await prepared(),value=await request(id);changeBranch(id,project=>{
      const device=project.devices[deviceId],sample=device.sampler!;
      if(drift==='base root')sample.rootNote++;else if(drift==='base range')sample.sourceStartSample!++;else if(drift==='base reverse')sample.reverse=false;else sample.keyZones![0].loopEnabled=true;
    });await refuse(value,id);
  });
  for(const subject of ['device settings', 'variant name'] as const) it('rejects altered captured '+subject+' before the producer can emit a packet',async()=>{
    const id=await prepared(),l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId),producer=producerFunction(),calls=journal.appendTransaction.mock.calls.length;
    if(subject==='device settings')captured.device.sampler!.keyZones![0].name='altered';else captured.variantName='another variant';
    expect(()=>producer(captured,l.project,l.variant,false)).toThrow();expect(journal.appendTransaction.mock.calls).toHaveLength(calls);
  });
  for(const field of ['project revision','variant revision','project creation','variant creation','variant status','project name','variant name'] as const) it('rejects changed active '+field+' before producing a loop flag',async()=>{
    const id=await prepared(),l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId),producer=producerFunction(),project=structuredClone(l.project),variant=structuredClone(l.variant);
    if(field==='project revision')project.revision++;else if(field==='variant revision')variant.revision++;else if(field==='project creation')project.createdAt='2026-09-02T03:00:00.000Z';else if(field==='variant creation')variant.createdAt='2026-09-02T03:00:00.000Z';else if(field==='variant status')variant.status='discarded';else if(field==='project name')project.name='changed active project';else variant.name='changed active variant';
    expect(()=>producer(captured,project,variant,false)).toThrow();
  });
  for(const missing of ['context', 'master identity'] as const) it('rejects incomplete '+missing+' model comparison before capture',async()=>{
    const id=await prepared(),l=await local(id),capture=captureFunction(),context=l.review.comparison.variantDeviceBypassEditContext!;
    if(missing==='context')delete l.review.comparison.variantDeviceBypassEditContext;else context.masterId='absent-master';
    expect(()=>capture(l.review,l.project,l.variant,deviceId)).toThrow();
  });

  for(const subject of ['project revision', 'comparison hash'] as const) it('rejects stale '+subject+' observed request without effects',async()=>{
    const id=await prepared(),value=await request(id);if(subject==='project revision')value.expectedProject.revision++;else value.expectedComparison.stateSha256='c'.repeat(64);await refuse(value,id);
  });
  for(const boundary of ['main','branch'] as const) it('rejects queued '+boundary+' drift before installation',async()=>{
    const id=await prepared(),value=await request(id),queue=projects as unknown as {mutateProject:(key:string,action:()=>Promise<void>)=>Promise<void>};
    let release!:()=>void,start!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),entered=new Promise<void>(resolve=>{start=resolve;});
    const blocker=queue.mutateProject('branch:'+id,async()=>{start();await gate;});await entered;
    const pending=projects.manageHumanVariants(value);if(boundary==='main')changeStoredMain(project=>{project.lyrics+=' queued change';});else changeBranch(id,project=>{project.devices[deviceId].sampler!.keyZones![0].name='queued zone change';});
    const before=structuredClone(privateBranch(id).current),calls=journal.appendTransaction.mock.calls.length,written=writes.mock.calls.length,prepares=audio.prepareProject.mock.calls.length;release();await blocker;
    expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.devices).toEqual(before.devices);expect((await projects.getBranch(id))!.tracks).toEqual(before.tracks);
    expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(writes.mock.calls).toHaveLength(written);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);
  });
  it('serializes duplicate captured loop edits so exactly one commits',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,responses=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);
    expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='committed')).toHaveLength(1);expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='conflict')).toHaveLength(1);preserved(before,(await projects.getBranch(id))!,false);
  });
});
