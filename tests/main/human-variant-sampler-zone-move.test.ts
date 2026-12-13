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

type SamplerZoneMoveRequest = Extract<HumanVariantRequest, { action: 'move-sampler-zone' }>;
describe('trusted captured variant recorded Sampler key-zone movement with complete saved originals', () => {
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
    evidenceRoot = process.env.AIMUSE_VARIANT_SAMPLER_ZONE_MOVE_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-sampler-zone-move-')); await mkdir(root, { recursive: true });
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
    project.devices[deviceId].sampler = { assetId: baseAssetId, rootNote: 61, sourceStartSample: 13, sourceDurationSamples: 2048, loopEnabled: true, reverse: true, loopCrossfadeSamples: 9,
      keyZones: [{ assetId: zoneAssetId, name: 'Literal <img src=x> zone', rootNote: 60, lowerKey: 50, upperKey: 70, lowerVelocity: .2, upperVelocity: .8, gainDb: .5, tuneSemitones: .5,
        envelope: { attackSeconds: .01, releaseSeconds: .2, decaySeconds: .1, sustainLevel: .6 }, sourceStartSample: 17, sourceDurationSamples: 100, loopEnabled: false, reverse: false, loopCrossfadeSamples: 5 }] };
    twoRecordedZones(project);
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
  async function request(id: string, targetDeviceId = deviceId, direction?: -1 | 1, zoneIndex = 0): Promise<SamplerZoneMoveRequest> {
    const comparison = await compare(id), context = comparison.variantDeviceBypassEditContext;
    if (!context) throw new Error('Expected complete recorded device and owner context.');
    const device = context.devices.find(row => row.id === targetDeviceId)!, zone = device.sampler?.keyZones?.[zoneIndex] ?? originalZone;
    return { action: 'move-sampler-zone', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedSamplerZoneMoveEdit: structuredClone(context), expectedDevice: structuredClone(device), zoneIndex, expectedZone: structuredClone(zone), direction: direction ?? (zoneIndex > 0 ? -1 : 1) };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantSamplerZoneMoveEditDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantSamplerZoneMoveEditDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantSamplerZoneMoveEditRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantSamplerZoneMoveEditRequest; }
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
  function preserved(before: AIMuseProject, after: AIMuseProject, direction: -1 | 1, targetDeviceId = deviceId, zoneIndex = 0) {
    for (const key of ['name','lyrics','settings','tracks','trackOrder','clips','takeLanes','compSegments','sends','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables','automationLanes','sidechains'] as const) expect(after[key],key).toEqual(before[key]);
    const devices = structuredClone(before.devices), original = devices[targetDeviceId];
    const zones=original.sampler!.keyZones!,target=zoneIndex+direction,keyZones=zones.map((zone,index)=>index===zoneIndex?zones[target]:index===target?zones[zoneIndex]:zone);original.sampler={...original.sampler!,keyZones}; original.revision++; original.updatedAt = nowIso(); original.updatedBy = HUMAN_ACTOR.id;
    expect(after.devices).toEqual(devices);
  }
  function sourceDrift(project: AIMuseProject, assetId: string, field: string) {
    const asset=project.assets[assetId];
    if(field==='revision')asset.revision++;else if(field==='kind')asset.kind='audition';else if(field==='createdAt')asset.createdAt='2026-10-01T00:00:00.000Z';else if(field==='createdBy')asset.createdBy='changed-source-creator';else if(field==='sha256')asset.sha256='f'.repeat(64);else if(field==='byteLength')asset.byteLength++;else if(field==='sampleRate')asset.sampleRate=44100;else if(field==='channels')asset.channels=1;else asset.durationSamples=4097;
  }

  it('[460 baseline] admits only the strict nine-field configured Sampler key-zone move packet', async () => {
    const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedSamplerZoneMoveEdit','expectedDevice','zoneIndex','expectedZone','direction'].sort());
  });
  it('[460 baseline] captures detached settings and emits independent complete zone-move packets', async () => {
    const id=await prepared(),{project,variant,review}=await local(id),captured=captureFunction()(review,project,variant,deviceId,0),before=structuredClone(captured),producer=producerFunction(),a=producer(captured,project,variant,1),b=producer(captured,project,variant,1);
    expect(captured.context).toEqual(review.comparison.variantDeviceBypassEditContext);expect(captured.device.sampler).toEqual(captured.context.devices.find(device=>device.id===deviceId)!.sampler);expect(captured.zoneIndex).toBe(0);expect(captured.zone).toEqual(captured.device.sampler!.keyZones![0]);
    for(const key of ['expectedSamplerZoneMoveEdit','expectedDevice','expectedZone','expectedProject','expectedVariant','expectedComparison'] as const)expect(a[key]).not.toBe(b[key]);
    a.expectedZone.name='caller detached zone';a.expectedDevice.sampler!.keyZones![0].name='caller zone';a.expectedSamplerZoneMoveEdit.devices[0].sampler!.assetId='caller reference';a.expectedSamplerZoneMoveEdit.tracks[0].deviceIds.reverse();
    review.comparison.variantDeviceBypassEditContext!.devices[0].sampler!.rootNote=0;expect(captured).toEqual(before);expect(b.expectedSamplerZoneMoveEdit).toEqual(before.context);expect(b.expectedDevice).toEqual(before.device);expect(b.expectedZone).toEqual(before.zone);
  });
  for(const direction of [-1,1] as const)it('moves one recorded zone '+direction+' through one HUMAN operation with exact history and retained bytes',async()=>{
    const zoneIndex=direction===1?0:1,id=await prepared(),before=(await projects.getBranch(id))!,mainBefore=structuredClone(main()),bytes=await snapshotBytes(),value=await request(id,deviceId,direction,zoneIndex);
    const dispatcher=projects as unknown as {applyBranchUnlocked:(id:string,transaction:ProjectTransaction,actor:typeof HUMAN_ACTOR,observation:SamplerZoneMoveRequest)=>Promise<unknown>},applied=vi.spyOn(dispatcher,'applyBranchUnlocked');
    vi.advanceTimersByTime(1000);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after,direction,deviceId,zoneIndex);
    expect(after.devices[deviceId].sampler!.keyZones).toEqual([before.devices[deviceId].sampler!.keyZones![1],before.devices[deviceId].sampler!.keyZones![0]]);
    expect(applied).toHaveBeenCalledTimes(1);const [appliedId,tx,actor,observed]=applied.mock.calls[0];expect(appliedId).toBe(id);expect(actor).toEqual(HUMAN_ACTOR);expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.clientOperationId).toMatch(/^human-variant-sampler-zone-move_/);
    expect(tx.operations).toEqual([{kind:'device.update',deviceId,changes:{sampler:after.devices[deviceId].sampler},expectedRevision:before.devices[deviceId].revision,expectedDeviceCreatedAt:before.devices[deviceId].createdAt}]);expect(observed).toEqual(value);
    for(const field of ['tracks','devices','automationLanes','sidechains','lyrics','settings'] as const)expect(main()[field]).toEqual(mainBefore[field]);
    const snapshotId=main().variants[id].snapshotAssetId!,added=Object.keys(main().assets).filter(key=>!Object.hasOwn(mainBefore.assets,key));expect(added).toEqual([snapshotId]);expect(main().assets).toEqual({...mainBefore.assets,[snapshotId]:main().assets[snapshotId]});
    for(const[path,sha]of Object.entries(bytes))expect((await snapshotBytes())[path]).toBe(sha);
    await projects.undo(projectId);const restored=(await projects.getBranch(id))!;for(const key of ['devices','tracks','automationLanes','sidechains','assets'] as const)expect(restored[key]).toEqual(before[key]);
    await projects.redo(projectId);const redone=(await projects.getBranch(id))!;for(const key of ['devices','tracks','automationLanes','sidechains','assets'] as const)expect(redone[key]).toEqual(after[key]);
  });
  for(const kind of ['audio','instrument','aux','master'] as const)it('moves a configured Sampler zone on a captured '+kind+' owner',async()=>{
    changeStoredMain(project=>{if(kind==='master'){project.tracks[ownerId].deviceIds=project.tracks[ownerId].deviceIds.filter(id=>id!==deviceId);project.tracks[masterId].deviceIds.push(deviceId);project.devices[deviceId].trackId=masterId;}else project.tracks[ownerId].kind=kind;});
    const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,1);
  });
  for(const kind of ['folder','midi'] as const)it('refuses zone movement on an ineligible '+kind+' owner',async()=>{
    const id=await prepared();changeBranch(id,project=>{project.tracks[ownerId].kind=kind;});await refuse(await request(id),id);const l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,0)).toThrow();
  });
  for(const mode of ['unconfigured','wrong format','wrong kind'] as const)it('refuses '+mode+' Sampler movement without fallback',async()=>{
    const id=await prepared();changeBranch(id,project=>{const device=project.devices[deviceId];if(mode==='unconfigured')delete device.sampler;else if(mode==='wrong format')device.format='vst3';else device.builtinKind='utility';});await refuse(await request(id),id);const l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,0)).toThrow();
  });
  for(const mode of ['absent','empty','single'] as const)it('refuses '+mode+' zone list without creating a slot',async()=>{
    const id=await prepared();changeBranch(id,project=>{const sampler=project.devices[deviceId].sampler!;if(mode==='absent')delete sampler.keyZones;else sampler.keyZones=mode==='empty'?[]:[sampler.keyZones![0]];});await refuse(await request(id),id);const l=await local(id);expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,0)).toThrow();
  });
  for(const[zoneIndex,direction]of [[0,-1],[1,1]] as const)it('refuses edge slot '+zoneIndex+' direction '+direction+' without clipping',async()=>{
    const id=await prepared();await refuse(await request(id,deviceId,direction,zoneIndex),id);const l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId,zoneIndex);expect(()=>producerFunction()(captured,l.project,l.variant,direction)).toThrow();
  });

  for(const[label,direction]of [['zero',0],['two',2],['minus two',-2],['fraction',.5],['true',true],['false',false],['string','1'],['null',null],['undefined',undefined],['NaN',NaN],['infinity',Infinity],['object',{}]] as const)it('rejects invalid direction '+label+' without effects or conversion',async()=>{
    const id=await prepared(),value=await request(id);await refuse({...value,direction},id);expect(common.isHumanVariantSamplerZoneMoveValid(value.expectedDevice,0,direction as -1|1)).toBe(false);const l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId,0);expect(()=>producerFunction()(captured,l.project,l.variant,direction as -1|1)).toThrow();
  });
  for(const[label,zoneIndex]of [['undefined',undefined],['null',null],['string','0'],['negative',-1],['sixteen',16],['fraction',.5],['true',true],['false',false],['object',{}],['NaN',NaN],['infinity',Infinity]] as const)it('rejects invalid zone slot '+label+' without fallback',async()=>{
    const id=await prepared(),value=await request(id);await refuse({...value,zoneIndex},id);const l=await local(id),capture=captureFunction(),captured=capture(l.review,l.project,l.variant,deviceId,0);expect(()=>capture(l.review,l.project,l.variant,deviceId,zoneIndex as number)).toThrow();captured.zoneIndex=zoneIndex as number;expect(()=>producerFunction()(captured,l.project,l.variant,1)).toThrow();
  });
  it('rejects every caller-only authority key before effects', async () => {
    const id = await prepared();
    const keys = ['sampler', 'changes', 'operations', 'actor', 'sourcePath', 'assetId', 'expectedSamplerSource', 'targetIndex', 'loopEnabled', 'reverse', 'rootNote', 'name'];
    const extras = Object.fromEntries(keys.map(extra => [extra, {}]));
    const packet = withRejectedAuthority(await request(id), extras);
    await refuse(packet, id);
  });
  for(const missing of ['expectedSamplerZoneMoveEdit','expectedDevice','expectedZone','zoneIndex','direction','expectedComparison'] as const)it('rejects missing '+missing+' guard before effects',async()=>{
    const id=await prepared(),value=await request(id),raw:Record<string,unknown>={...value};delete raw[missing];await refuse(raw,id);
  });
  for(const original of ['device id','device revision','device creation','device name','base source','zone name','zone root','zone mapping','zone order','owner membership','owner order','master'])it('rejects changed captured '+original+' originals without repair',async()=>{
    const id=await prepared(),value=await request(id);if(original==='device id')value.expectedDevice.id='absent-device';else if(original==='device revision')value.expectedDevice.revision++;else if(original==='device creation')value.expectedDevice.createdAt='2026-10-01T00:00:00.000Z';else if(original==='device name')value.expectedDevice.name+=' changed';else if(original==='base source')value.expectedDevice.sampler!.assetId='changed-reference';else if(original==='zone name')value.expectedZone.name=(value.expectedZone.name??'')+' changed';else if(original==='zone root')value.expectedZone.rootNote++;else if(original==='zone mapping')value.expectedZone.lowerKey++;else if(original==='zone order')value.expectedSamplerZoneMoveEdit.devices.find(device=>device.id===deviceId)!.sampler!.keyZones!.reverse();else if(original==='master')value.expectedSamplerZoneMoveEdit.masterId='absent-master';else {const owner=value.expectedSamplerZoneMoveEdit.tracks.find(row=>row.id===ownerId)!;if(original==='owner membership')owner.deviceIds=owner.deviceIds.filter(id=>id!==deviceId);else owner.deviceIds.reverse();}await refuse(value,id);
  });
  for(const subject of ['context','device','zone','slot','project name','variant name','project creation','variant creation'] as const)it('rejects changed detached '+subject+' producer capture',async()=>{
    const id=await prepared(),l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId,0);
    if(subject==='context')captured.context.devices.find(device=>device.id===deviceId)!.sampler!.keyZones!.reverse();else if(subject==='device')captured.device.name+=' changed';else if(subject==='zone')captured.zone.name=(captured.zone.name??'')+' changed';else if(subject==='slot')captured.zoneIndex=1;else if(subject==='project name')l.project.name+=' changed';else if(subject==='variant name')l.variant.name+=' changed';else if(subject==='project creation')l.project.createdAt='2026-10-01T00:00:00.000Z';else l.variant.createdAt='2026-10-01T00:00:00.000Z';
    expect(()=>producerFunction()(captured,l.project,l.variant,1)).toThrow();
  });
  for(const field of ['name','lowerVelocity','upperVelocity','gainDb','tuneSemitones','envelope','sourceStartSample','sourceDurationSamples','loopEnabled','reverse','loopCrossfadeSamples'] as const)it('preserves saved zone '+field+' absence after movement',async()=>{
    changeStoredMain(project=>{delete project.devices[deviceId].sampler!.keyZones![0][field];});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(Object.hasOwn(value.expectedZone,field)).toBe(false);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after,1);expect(Object.hasOwn(after.devices[deviceId].sampler!.keyZones![1],field)).toBe(false);
  });
  for(const field of ['sourceStartSample','sourceDurationSamples','loopEnabled','reverse','loopCrossfadeSamples'] as const)it('preserves saved base '+field+' absence after movement',async()=>{
    changeStoredMain(project=>{delete project.devices[deviceId].sampler![field];});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after,1);expect(Object.hasOwn(after.devices[deviceId].sampler!,field)).toBe(false);
  });

  for(const field of ['revision','kind','createdAt','createdBy','sha256','byteLength','sampleRate','channels','durationSamples'])it('rejects same-revision captured zone source '+field+' drift before effects',async()=>{
    const id=await prepared(),value=await request(id),assetId=value.expectedZone.assetId;changeBranch(id,project=>sourceDrift(project,assetId,field));await refuse(value,id);
  });
  for(const boundary of ['main','branch'] as const)for(const field of ['revision','kind','createdAt','createdBy','sha256','byteLength','sampleRate','channels','durationSamples'])it('retains legitimate late '+boundary+' source '+field+' and candidate bytes without installation',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,assetId=value.expectedZone.assetId,bytes=await snapshotBytes(),written=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length;
    audio.prepareProject.mockImplementationOnce(async()=>{if(boundary==='main')changeStoredMain(project=>sourceDrift(project,assetId,field));else changeBranch(id,project=>sourceDrift(project,assetId,field));return undefined;});
    expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});const after=(await projects.getBranch(id))!;expect(after.devices).toEqual(before.devices);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);const changed=structuredClone(before);sourceDrift(changed,assetId,field);expect(boundary==='branch'?after.assets[assetId]:main().assets[assetId]).toEqual(changed.assets[assetId]);
    const newWrites=writes.mock.calls.slice(written);expect(newWrites).toHaveLength(1);const candidate=JSON.parse((await readFile(newWrites[0][0])).toString()) as AIMuseProject;expect(candidate.devices[deviceId].sampler!.keyZones).toEqual([before.devices[deviceId].sampler!.keyZones![1],before.devices[deviceId].sampler!.keyZones![0]]);expect(candidate.assets[assetId]).toEqual(before.assets[assetId]);for(const[path,sha]of Object.entries(bytes))expect((await snapshotBytes())[path]).toBe(sha);
  });
  it('serializes duplicate captures so exactly one move commits',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,responses=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='committed')).toHaveLength(1);expect(responses.filter(response=>response.kind==='edit'&&response.result.status==='conflict')).toHaveLength(1);preserved(before,(await projects.getBranch(id))!,1);
  });

  for(const[zoneIndex,direction]of [[0,1],[15,-1],[7,-1],[7,1]] as const)it('moves sixteen-zone slot '+zoneIndex+' direction '+direction+' retaining complete settings and large parameter maps',async()=>{
    changeStoredMain(project=>{const device=project.devices[deviceId],zone=device.sampler!.keyZones![0];device.sampler!.keyZones=Array.from({length:16},(_,index)=>({...structuredClone(zone),name:'Complete recorded zone '+index,rootNote:64+index,lowerKey:64+index,upperKey:64+index}));for(let index=0;index<130;index++){const key='captured_parameter_'+index;device.parameters[key]={id:key,name:'Literal parameter '+index,value:.1,defaultValue:.1,min:0,max:1,unit:'',automatable:false};}});
    const id=await prepared(),before=(await projects.getBranch(id))!,l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId,zoneIndex),value=producerFunction()(captured,l.project,l.variant,direction);expect(value.expectedZone).toEqual(before.devices[deviceId].sampler!.keyZones![zoneIndex]);expect(value.expectedDevice.parameters).toEqual(before.devices[deviceId].parameters);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,direction,deviceId,zoneIndex);
  });
  for(const mode of ['zone gain invalid','zone tuning invalid','envelope attack invalid','overlapping peers','parameter invalid','missing base root','missing zone source','zone loop invalid'])it('refuses malformed full original '+mode+' without repair',async()=>{
    const id=await prepared(),value=await request(id),l=await local(id),captured=captureFunction()(l.review,l.project,l.variant,deviceId,0),malformed=structuredClone(value.expectedDevice),zone=malformed.sampler!.keyZones![0];
    if(mode==='zone gain invalid')zone.gainDb=13;else if(mode==='zone tuning invalid')zone.tuneSemitones=49;else if(mode==='envelope attack invalid')zone.envelope!.attackSeconds=6;else if(mode==='overlapping peers')malformed.sampler!.keyZones!.push(structuredClone(zone));else if(mode==='parameter invalid')malformed.parameters.gain.defaultValue=NaN;else if(mode==='missing base root')delete(malformed.sampler as Partial<NonNullable<AIMuseProject['devices'][string]['sampler']>>).rootNote;else if(mode==='missing zone source')delete(zone as Partial<SamplerKeyZone>).assetId;else Object.assign(zone,{loopEnabled:'false'});
    expect(common.isHumanVariantSamplerZoneMoveValid(malformed,0,1)).toBe(false);value.expectedDevice=malformed;value.expectedZone=structuredClone(zone);value.expectedSamplerZoneMoveEdit.devices=value.expectedSamplerZoneMoveEdit.devices.map(device=>device.id===deviceId?structuredClone(malformed):device);await refuse(value,id);captured.device=structuredClone(malformed);expect(()=>producerFunction()(captured,l.project,l.variant,1)).toThrow();
  });
  for(const missing of ['context','device creator','base source','base root','zone source','zone root','zone mapping','owner membership','master'] as const)it('rejects incomplete '+missing+' model originals before capture',async()=>{
    const id=await prepared(),l=await local(id),context=l.review.comparison.variantDeviceBypassEditContext!,device=context.devices.find(row=>row.id===deviceId)!,sampler=device.sampler!,zone=sampler.keyZones![0];
    if(missing==='context')delete l.review.comparison.variantDeviceBypassEditContext;else if(missing==='device creator')delete(device as Partial<AIMuseProject['devices'][string]>).createdBy;else if(missing==='base source')delete(sampler as Partial<NonNullable<AIMuseProject['devices'][string]['sampler']>>).assetId;else if(missing==='base root')delete(sampler as Partial<NonNullable<AIMuseProject['devices'][string]['sampler']>>).rootNote;else if(missing==='zone source')delete(zone as Partial<SamplerKeyZone>).assetId;else if(missing==='zone root')delete(zone as Partial<SamplerKeyZone>).rootNote;else if(missing==='zone mapping')delete(zone as Partial<SamplerKeyZone>).upperKey;else if(missing==='owner membership')context.tracks.find(row=>row.id===ownerId)!.deviceIds=context.tracks.find(row=>row.id===ownerId)!.deviceIds.filter(id=>id!==deviceId);else context.masterId='absent-master';
    expect(()=>captureFunction()(l.review,l.project,l.variant,deviceId,0)).toThrow();
  });
  it('rejects unknown fields inside the supplied complete zone original',async()=>{
    const id=await prepared(),value=await request(id);await refuse({...value,expectedZone:{...value.expectedZone,callerOnly:'not recorded'}},id);
  });

});
