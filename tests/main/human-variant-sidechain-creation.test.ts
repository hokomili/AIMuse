import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { validateProjectIntegrity, createProject, entityBase, HUMAN_ACTOR, createTrack, type AIMuseProject, type Send, type SidechainRoute } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type SidechainCreationRequest = Extract<common.HumanVariantRequest, { action: 'add-sidechain' }>;
const originalAtomicWrite = persistence.atomicWriteFile;
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','clips','takeLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant Compressor key creation', () => {
  let root: string, serial = 0, projectId: string, peerId: string, sourceId: string, newSourceId: string, sourceFile: string, deviceId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_SIDECHAIN_CREATION_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T09:20:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-sidechain-creation-')); await mkdir(root, { recursive: true });
    sourceFile = join(root, 'retained-synthetic-source.dat'); await writeFile(sourceFile, Uint8Array.from([0,1,2,255]));
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]);
    state = projects as unknown as typeof state; const project = createProject('song'); project.name = 'Main send project'; project.lyrics = 'Literal Main text <img src=x> &🙂\n';
    const source=project.tracks[project.trackOrder[0]],bus=createTrack('aux','Return <img src=x> &🙂','#abcdef',HUMAN_ACTOR);source.kind='audio';project.tracks[bus.id]=bus;project.trackOrder.push(bus.id);
    const target: Send={...entityBase('send',HUMAN_ACTOR),sourceTrackId:source.id,destinationTrackId:bus.id,gainDb:-6,preFader:false,enabled:false},peer:Send={...structuredClone(target),...entityBase('send',HUMAN_ACTOR),gainDb:-12.123456789,preFader:true,enabled:false};
    const available=createTrack('aux','Unused return','#123456',HUMAN_ACTOR);project.tracks[available.id]=available;project.trackOrder.push(available.id);sourceId=source.id;newSourceId=available.id;
    project.sends={[target.id]:target,[peer.id]:peer};
    const device={...entityBase('device',HUMAN_ACTOR),trackId:bus.id,format:'builtin' as const,builtinKind:'compressor' as const,name:'Recorded key compressor <img src=x> &🙂',bypassed:false,degraded:false,latencySamples:0,parameters:{}};deviceId=device.id;project.devices[device.id]=device;bus.deviceIds=[device.id];
    const routePeer:SidechainRoute={...entityBase('sidechain',HUMAN_ACTOR),sourceTrackId:available.id,destinationDeviceId:device.id,busIndex:1,enabled:false};peerId=routePeer.id;project.sidechains={[routePeer.id]:routePeer};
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
  function frame(id: string) { const project = main(); return { expectedProject: model.variantProjectFrame(project), expectedVariant: model.activeVariantFrame(project.variants[id])! }; }
  const prepared = async () => { validateProjectIntegrity(main()); return (await projects.createBranch(projectId, 'Send routing proposal', HUMAN_ACTOR)).variantId; };
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  async function request(id:string):Promise<SidechainCreationRequest> {
    const comparison=await compare(id),context=common.buildHumanVariantSendCreationContext((await projects.getBranch(id))!);
    if(!context)throw new Error('Expected complete branch routing originals in this fixture.');
    return {action:'add-sidechain',...frame(id),expectedComparison:comparison.comparisonCapture,expectedSidechainCreation:context,expectedDevice:structuredClone(context.devices[deviceId]),expectedSource:structuredClone(context.tracks[sourceId])};
  }
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){const fn=model.captureVariantSidechainCreationDraft;expect(typeof fn).toBe('function');return fn;}
  function producerFunction(){const fn=model.variantSidechainCreationRequest;expect(typeof fn).toBe('function');return fn;}
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(main()); change(project); state.projects.set(projectId, project); }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }





  type UnsafeCreation='folder'|'Master'|'self'|'output'|'send'|'detector'|'bus0-disabled'|'bus0-enabled'|'enabled-other-bus';
  function unsafe(p:AIMuseProject,mode:UnsafeCreation){
    const owner=p.devices[deviceId].trackId;
    if(mode==='folder')p.tracks[sourceId].kind='folder';
    else if(mode==='Master')sourceId=Object.values(p.tracks).find(row=>row.kind==='master')!.id;
    else if(mode==='self')sourceId=owner;
    else if(mode==='output')p.tracks[owner].routing.outputTrackId=sourceId;
    else if(mode==='send'){const send=Object.values(p.sends)[0];send.sourceTrackId=owner;send.destinationTrackId=sourceId;send.enabled=true;}
    else if(mode==='detector'){const device={...structuredClone(p.devices[deviceId]),...entityBase('device',HUMAN_ACTOR),trackId:newSourceId,bypassed:true};p.devices[device.id]=device;p.tracks[newSourceId].deviceIds.push(device.id);p.sidechains[peerId]={...p.sidechains[peerId],sourceTrackId:owner,destinationDeviceId:device.id,enabled:true};p.tracks[newSourceId].routing.outputTrackId=sourceId;}
    else {p.sidechains[peerId].busIndex=mode==='enabled-other-bus'?2:0;p.sidechains[peerId].enabled=mode!=='bus0-disabled';}
  }
  function drift(id:string,mode:'source'|'device'|'owner'|'order'|'sends'|'peer'){
    const cached=privateBranch(id),p=structuredClone(cached.current);
    if(mode==='source')p.tracks[sourceId].gainDb++;else if(mode==='device')p.devices[deviceId].bypassed=!p.devices[deviceId].bypassed;else if(mode==='owner')p.tracks[p.devices[deviceId].trackId].gainDb++;else if(mode==='order')p.trackOrder.reverse();else if(mode==='sends')Object.values(p.sends)[0].gainDb++;else p.sidechains[peerId].busIndex++;
    cached.current=p;
  }

  it("[593 baseline] admits only full routing Compressor and source packet",async()=>{
const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedSidechainCreation','expectedDevice','expectedSource'].sort());
  });

  it("[593 baseline] captures detached original insert source routing and exact producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,deviceId,sourceId),before=structuredClone(capture),producer=producerFunction(),value=producer(capture,h.project,h.variant);expect(value).toEqual(await request(id));expect(capture.source).toEqual(capture.context.tracks[sourceId]);expect(capture.device).toEqual(capture.context.devices[deviceId]);expect(capture.review.observedProject).toBe(h.project);value.expectedSidechainCreation.tracks[sourceId].gainDb++;value.expectedDevice.name+=' mutated';expect(capture).toEqual(before);
  });

  it("[593 baseline] creates one bus0 enabled HUMAN key with history persistence and Main retained",async()=>{
const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),oldSnapshot=main().variants[id].snapshotAssetId,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length;
expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!,added=Object.values(after.sidechains).filter(row=>!before.sidechains[row.id]);expect(added).toHaveLength(1);const route=added[0];expect(route).toEqual({id:route.id,revision:0,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),createdBy:HUMAN_ACTOR.id,updatedBy:HUMAN_ACTOR.id,sourceTrackId:sourceId,destinationDeviceId:deviceId,busIndex:0,enabled:true});expect(route.id).not.toBe(peerId);expect(after.sidechains).toEqual({...before.sidechains,[route.id]:route});expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls+1);for(const key of retainedKeys){if(key!=='sidechains')expect(after[key],key).toEqual(before[key]);expect(main()[key],key).toEqual(beforeMain[key]);}expect(after.tracks).toEqual(before.tracks);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);expect(main().tracks).toEqual(beforeMain.tracks);expect(main().trackOrder).toEqual(beforeMain.trackOrder);expect(main().sends).toEqual(beforeMain.sends);
const newSnapshot=main().variants[id].snapshotAssetId,bytes=await snapshotBytes();(projects as unknown as{branches:Map<string,unknown>}).branches.delete(id);expect((await projects.getBranch(id))!.sidechains).toEqual(after.sidechains);expect((await projects.undo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect((await projects.getBranch(id))!.sidechains).toEqual(before.sidechains);expect((await projects.redo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);expect((await projects.getBranch(id))!.sidechains).toEqual(after.sidechains);expect(await snapshotBytes()).toEqual(bytes);
  });

  it("chooses full captured audio key source",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind='audio';});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,deviceId,sourceId);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(Object.values((await projects.getBranch(id))!.sidechains).filter(row=>row.busIndex===0)).toMatchObject([{sourceTrackId:sourceId,destinationDeviceId:deviceId,enabled:true}]);
  });

  it("chooses full captured instrument key source",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind='instrument';});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,deviceId,sourceId);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(Object.values((await projects.getBranch(id))!.sidechains).filter(row=>row.busIndex===0)).toMatchObject([{sourceTrackId:sourceId,destinationDeviceId:deviceId,enabled:true}]);
  });

  it("chooses full captured midi key source",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind='midi';});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,deviceId,sourceId);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(Object.values((await projects.getBranch(id))!.sidechains).filter(row=>row.busIndex===0)).toMatchObject([{sourceTrackId:sourceId,destinationDeviceId:deviceId,enabled:true}]);
  });

  it("chooses full captured aux key source",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind='aux';});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,deviceId,sourceId);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(Object.values((await projects.getBranch(id))!.sidechains).filter(row=>row.busIndex===0)).toMatchObject([{sourceTrackId:sourceId,destinationDeviceId:deviceId,enabled:true}]);
  });

  it('rejects every caller-only authority key before effects', async () => {
    const id = await prepared();
    const extras = {
      actor: 'forged', operations: 'forged', sourceTrackId: 'forged',
      destinationDeviceId: 'forged', busIndex: 'forged', enabled: 'forged',
      route: 'forged', device: 'forged', id: 'forged',
      projectId: 'forged', expectedRevision: 'forged', provider: 'forged',
    };
    const packet = withRejectedAuthority(await request(id), extras);
    await refuse(packet, id);
  });












  it("refuses altered full device original before effects",async()=>{
const id=await prepared(),value=await request(id);value.expectedDevice.name+=' forged';await refuse(value,id);
  });

  it("refuses altered full source original before effects",async()=>{
const id=await prepared(),value=await request(id);value.expectedSource.gainDb++;await refuse(value,id);
  });

  it("refuses additional device original authority",async()=>{
const id=await prepared(),value=await request(id);Object.assign(value.expectedDevice,{actor:'forged'});await refuse(value,id);
  });

  it("refuses additional source original authority",async()=>{
const id=await prepared(),value=await request(id);Object.assign(value.expectedSource,{actor:'forged'});await refuse(value,id);
  });

  it("refuses additional context original authority",async()=>{
const id=await prepared(),value=await request(id);Object.assign(value.expectedSidechainCreation,{actor:'forged'});await refuse(value,id);
  });

  it("withholds creation capture missing-context",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)};delete review.comparison.variantSendCreationContext;const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,deviceId,sourceId)).toThrow();
  });

  it("withholds creation capture counts-only",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)};Object.assign(review.comparison,{variantSendCreationContext:{trackCount:4}});const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,deviceId,sourceId)).toThrow();
  });

  it("withholds creation capture extra-context",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)},ctx=review.comparison.variantSendCreationContext!;Object.assign(ctx,{actor:'forged'});const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,deviceId,sourceId)).toThrow();
  });

  it("withholds creation capture missing-source",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)},ctx=review.comparison.variantSendCreationContext!;delete ctx.tracks[sourceId];const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,deviceId,sourceId)).toThrow();
  });

  it("withholds creation capture missing-device",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)},ctx=review.comparison.variantSendCreationContext!;delete ctx.devices[deviceId];const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,deviceId,sourceId)).toThrow();
  });

  it("withholds creation capture bad-capture",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)};Object.assign(review.comparison.comparisonCapture,{version:2});const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,deviceId,sourceId)).toThrow();
  });

  it("withholds creation capture Main-fallback",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)},ctx=review.comparison.variantSendCreationContext!;ctx.tracks[sourceId].kind='master';const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,deviceId,sourceId)).toThrow();
  });

  it("refuses altered creation capture context with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,deviceId,sourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),device:structuredClone(capture.device),source:structuredClone(capture.source),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();forged.context.sidechains[peerId].busIndex++;expect(()=>producer(forged,h.project,h.variant)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses altered creation capture device with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,deviceId,sourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),device:structuredClone(capture.device),source:structuredClone(capture.source),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();forged.device.bypassed=!forged.device.bypassed;expect(()=>producer(forged,h.project,h.variant)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses altered creation capture source with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,deviceId,sourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),device:structuredClone(capture.device),source:structuredClone(capture.source),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();forged.source.gainDb++;expect(()=>producer(forged,h.project,h.variant)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses altered creation capture projectName with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,deviceId,sourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),device:structuredClone(capture.device),source:structuredClone(capture.source),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();forged.projectName+=' forged';expect(()=>producer(forged,h.project,h.variant)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses altered creation capture variantName with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,deviceId,sourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),device:structuredClone(capture.device),source:structuredClone(capture.source),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();forged.variantName+=' forged';expect(()=>producer(forged,h.project,h.variant)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses altered creation capture private-frame with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,deviceId,sourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),device:structuredClone(capture.device),source:structuredClone(capture.source),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();Object.assign(forged.review.comparison.comparisonCapture,{operations:[]});expect(()=>producer(forged,h.project,h.variant)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses altered creation capture owner-frame with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,deviceId,sourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),device:structuredClone(capture.device),source:structuredClone(capture.source),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();Object.assign(forged.review.expectedProject,{actor:'forged'});expect(()=>producer(forged,h.project,h.variant)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses stale creation owner object",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,deviceId,sourceId),producer=producerFunction(),variant={...h.variant};expect(()=>producer(capture,structuredClone(h.project),variant)).toThrow(/Compare/);
  });

  it("refuses stale creation owner revision",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,deviceId,sourceId),producer=producerFunction(),variant={...h.variant};variant.revision++;expect(()=>producer(capture,h.project,variant)).toThrow(/Compare/);
  });

  it("refuses stale creation owner creation",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,deviceId,sourceId),producer=producerFunction(),variant={...h.variant};variant.createdAt='2000-01-01T00:00:00.000Z';expect(()=>producer(capture,h.project,variant)).toThrow(/Compare/);
  });

  it("refuses stale creation owner status",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,deviceId,sourceId),producer=producerFunction(),variant={...h.variant};variant.status='discarded';expect(()=>producer(capture,h.project,variant)).toThrow(/Compare/);
  });

  it("refuses unavailable or feedback key creation folder before effects",async()=>{
changeStoredMain(p=>unsafe(p,'folder'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,deviceId,sourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback key creation Master before effects",async()=>{
changeStoredMain(p=>unsafe(p,'Master'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,deviceId,sourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback key creation self before effects",async()=>{
changeStoredMain(p=>unsafe(p,'self'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,deviceId,sourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback key creation output before effects",async()=>{
changeStoredMain(p=>unsafe(p,'output'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,deviceId,sourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback key creation send before effects",async()=>{
changeStoredMain(p=>unsafe(p,'send'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,deviceId,sourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback key creation detector before effects",async()=>{
changeStoredMain(p=>unsafe(p,'detector'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,deviceId,sourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback key creation bus0-disabled before effects",async()=>{
changeStoredMain(p=>unsafe(p,'bus0-disabled'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,deviceId,sourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback key creation bus0-enabled before effects",async()=>{
changeStoredMain(p=>unsafe(p,'bus0-enabled'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,deviceId,sourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback key creation enabled-other-bus before effects",async()=>{
changeStoredMain(p=>unsafe(p,'enabled-other-bus'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,deviceId,sourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses current creation drift source before effects",async()=>{
const id=await prepared(),value=await request(id);drift(id,'source');await refuse(value,id);
  });

  it("refuses current creation drift device before effects",async()=>{
const id=await prepared(),value=await request(id);drift(id,'device');await refuse(value,id);
  });

  it("refuses current creation drift owner before effects",async()=>{
const id=await prepared(),value=await request(id);drift(id,'owner');await refuse(value,id);
  });

  it("refuses current creation drift order before effects",async()=>{
const id=await prepared(),value=await request(id);drift(id,'order');await refuse(value,id);
  });

  it("refuses current creation drift sends before effects",async()=>{
const id=await prepared(),value=await request(id);drift(id,'sends');await refuse(value,id);
  });

  it("refuses current creation drift peer before effects",async()=>{
const id=await prepared(),value=await request(id);drift(id,'peer');await refuse(value,id);
  });

  it("refuses current creation drift Main before effects",async()=>{
const id=await prepared(),value=await request(id);changeStoredMain(p=>{p.lyrics+=' drift';});await refuse(value,id);
  });

  it("refuses current creation drift hash before effects",async()=>{
const id=await prepared(),value=await request(id);value.expectedComparison.stateSha256='a'.repeat(64);await refuse(value,id);
  });

  it("refuses current creation drift discard before effects",async()=>{
const id=await prepared(),value=await request(id);await projects.manageHumanVariants({action:'discard',...frame(id)});await refuse(value,id);
  });

  it("rechecks queued creation source drift before effects",async()=>{
const id=await prepared(),value=await request(id),gate=projects as unknown as{mutateProject:<T>(key:string,action:()=>Promise<T>)=>Promise<T>};let release!:()=>void,entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),held=gate.mutateProject('branch:'+id,async()=>{entered();await new Promise<void>(resolve=>{release=resolve;});});await started;const pending=projects.manageHumanVariants(value);drift(id,'source');const before=(await projects.getBranch(id))!,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(await projects.getBranch(id)).toEqual(before);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });

  it("rechecks queued creation device drift before effects",async()=>{
const id=await prepared(),value=await request(id),gate=projects as unknown as{mutateProject:<T>(key:string,action:()=>Promise<T>)=>Promise<T>};let release!:()=>void,entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),held=gate.mutateProject('branch:'+id,async()=>{entered();await new Promise<void>(resolve=>{release=resolve;});});await started;const pending=projects.manageHumanVariants(value);drift(id,'device');const before=(await projects.getBranch(id))!,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(await projects.getBranch(id)).toEqual(before);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });

  it("rechecks queued creation Main drift before effects",async()=>{
const id=await prepared(),value=await request(id),gate=projects as unknown as{mutateProject:<T>(key:string,action:()=>Promise<T>)=>Promise<T>};let release!:()=>void,entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),held=gate.mutateProject('branch:'+id,async()=>{entered();await new Promise<void>(resolve=>{release=resolve;});});await started;const pending=projects.manageHumanVariants(value);changeStoredMain(p=>{p.lyrics+=' queued';});const before=(await projects.getBranch(id))!,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(await projects.getBranch(id)).toEqual(before);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });

  it("preserves late key creation candidate source drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,'source');};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(Object.keys(after.sidechains)).toEqual(Object.keys(before.sidechains));expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);expect(after.tracks[sourceId].gainDb).toBe(before.tracks[sourceId].gainDb+1);expect(after.sends).toEqual(before.sends);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),added=Object.values(candidate.sidechains as Record<string,SidechainRoute>).filter(row=>!before.sidechains[row.id]);expect(added).toHaveLength(1);expect(added[0]).toMatchObject({sourceTrackId:sourceId,destinationDeviceId:deviceId,busIndex:0,enabled:true,createdBy:HUMAN_ACTOR.id,updatedBy:HUMAN_ACTOR.id});expect(candidate.sidechains).toEqual({...before.sidechains,[added[0].id]:added[0]});
  });

  it("preserves late key creation candidate peer drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,'peer');};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(Object.keys(after.sidechains)).toEqual(Object.keys(before.sidechains));expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+1);expect(after.tracks[sourceId].gainDb).toBe(before.tracks[sourceId].gainDb+0);expect(after.sends).toEqual(before.sends);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),added=Object.values(candidate.sidechains as Record<string,SidechainRoute>).filter(row=>!before.sidechains[row.id]);expect(added).toHaveLength(1);expect(added[0]).toMatchObject({sourceTrackId:sourceId,destinationDeviceId:deviceId,busIndex:0,enabled:true,createdBy:HUMAN_ACTOR.id,updatedBy:HUMAN_ACTOR.id});expect(candidate.sidechains).toEqual({...before.sidechains,[added[0].id]:added[0]});
  });

  it("preserves late key creation candidate Main drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(Object.keys(after.sidechains)).toEqual(Object.keys(before.sidechains));expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);expect(after.tracks[sourceId].gainDb).toBe(before.tracks[sourceId].gainDb+0);expect(after.sends).toEqual(before.sends);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),added=Object.values(candidate.sidechains as Record<string,SidechainRoute>).filter(row=>!before.sidechains[row.id]);expect(added).toHaveLength(1);expect(added[0]).toMatchObject({sourceTrackId:sourceId,destinationDeviceId:deviceId,busIndex:0,enabled:true,createdBy:HUMAN_ACTOR.id,updatedBy:HUMAN_ACTOR.id});expect(candidate.sidechains).toEqual({...before.sidechains,[added[0].id]:added[0]});
  });

  it("preserves late key creation graph source drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,'source');};audio.prepareProject.mockImplementationOnce(async()=>{change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(Object.keys(after.sidechains)).toEqual(Object.keys(before.sidechains));expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);expect(after.tracks[sourceId].gainDb).toBe(before.tracks[sourceId].gainDb+1);expect(after.sends).toEqual(before.sends);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),added=Object.values(candidate.sidechains as Record<string,SidechainRoute>).filter(row=>!before.sidechains[row.id]);expect(added).toHaveLength(1);expect(added[0]).toMatchObject({sourceTrackId:sourceId,destinationDeviceId:deviceId,busIndex:0,enabled:true,createdBy:HUMAN_ACTOR.id,updatedBy:HUMAN_ACTOR.id});expect(candidate.sidechains).toEqual({...before.sidechains,[added[0].id]:added[0]});
  });

  it("preserves late key creation graph peer drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,'peer');};audio.prepareProject.mockImplementationOnce(async()=>{change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(Object.keys(after.sidechains)).toEqual(Object.keys(before.sidechains));expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+1);expect(after.tracks[sourceId].gainDb).toBe(before.tracks[sourceId].gainDb+0);expect(after.sends).toEqual(before.sends);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),added=Object.values(candidate.sidechains as Record<string,SidechainRoute>).filter(row=>!before.sidechains[row.id]);expect(added).toHaveLength(1);expect(added[0]).toMatchObject({sourceTrackId:sourceId,destinationDeviceId:deviceId,busIndex:0,enabled:true,createdBy:HUMAN_ACTOR.id,updatedBy:HUMAN_ACTOR.id});expect(candidate.sidechains).toEqual({...before.sidechains,[added[0].id]:added[0]});
  });

  it("preserves late key creation graph Main drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};audio.prepareProject.mockImplementationOnce(async()=>{change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(Object.keys(after.sidechains)).toEqual(Object.keys(before.sidechains));expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);expect(after.tracks[sourceId].gainDb).toBe(before.tracks[sourceId].gainDb+0);expect(after.sends).toEqual(before.sends);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),added=Object.values(candidate.sidechains as Record<string,SidechainRoute>).filter(row=>!before.sidechains[row.id]);expect(added).toHaveLength(1);expect(added[0]).toMatchObject({sourceTrackId:sourceId,destinationDeviceId:deviceId,busIndex:0,enabled:true,createdBy:HUMAN_ACTOR.id,updatedBy:HUMAN_ACTOR.id});expect(candidate.sidechains).toEqual({...before.sidechains,[added[0].id]:added[0]});
  });

  it("allows only one simultaneous captured key creation commit",async()=>{
const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);expect(Object.keys((await projects.getBranch(id))!.sidechains)).toHaveLength(Object.keys(before.sidechains).length+1);
  });

  it("captures all123 complete old route originals and retains every peer",async()=>{
changeStoredMain(p=>{for(let i=0;i<122;i++){const row={...p.sidechains[peerId],...entityBase('sidechain',HUMAN_ACTOR)};p.sidechains[row.id]=row;}});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,deviceId,sourceId),before=(await projects.getBranch(id))!;expect(Object.keys(capture.context.sidechains)).toHaveLength(123);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;for(const[key,row]of Object.entries(before.sidechains))expect(after.sidechains[key]).toEqual(row);expect(Object.keys(after.sidechains)).toHaveLength(124);
  });

  it("uses captured branch Compressor and source when Main differs",async()=>{
const id=await prepared();changeStoredMain(p=>{p.tracks[sourceId].kind='folder';p.devices[deviceId].bypassed=true;});const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,deviceId,sourceId);expect(capture.source.kind).toBe('audio');expect(capture.device.bypassed).toBe(false);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(main().tracks[sourceId].kind).toBe('folder');expect(main().devices[deviceId].bypassed).toBe(true);
  });

  it("adds a key to the bypassed original Compressor without changing it",async()=>{
changeStoredMain(p=>{p.devices[deviceId].bypassed=true;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.devices).toEqual(before.devices);
  });

  it("accepts the recorded Master as Compressor owner",async()=>{
changeStoredMain(p=>{const device=p.devices[deviceId],master=Object.values(p.tracks).find(row=>row.kind==='master')!;p.tracks[device.trackId].deviceIds=[];device.trackId=master.id;master.deviceIds=[device.id];});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.tracks).toEqual(before.tracks);expect((await projects.getBranch(id))!.devices).toEqual(before.devices);
  });

  it("accepts complete nested source and Compressor owner originals",async()=>{
changeStoredMain(p=>{const folder=createTrack('folder','Recorded group','#000000',HUMAN_ACTOR),owner=p.devices[deviceId].trackId;folder.childTrackIds=[sourceId,owner];p.tracks[sourceId].parentId=folder.id;p.tracks[owner].parentId=folder.id;p.tracks[folder.id]=folder;p.trackOrder=p.trackOrder.filter(id=>id!==sourceId&&id!==owner);p.trackOrder.push(folder.id);});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,deviceId,sourceId),before=(await projects.getBranch(id))!;expect(capture.source.parentId).toBeDefined();expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.tracks).toEqual(before.tracks);expect((await projects.getBranch(id))!.trackOrder).toEqual(before.trackOrder);
  });

  it("allows an enabled key on another insert while retaining it",async()=>{
changeStoredMain(p=>{const device={...p.devices[deviceId],...entityBase('device',HUMAN_ACTOR),trackId:newSourceId};p.devices[device.id]=device;p.tracks[newSourceId].deviceIds=[device.id];const row={...p.sidechains[peerId],...entityBase('sidechain',HUMAN_ACTOR),destinationDeviceId:device.id,sourceTrackId:sourceId,busIndex:0,enabled:true};p.sidechains[row.id]=row;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;for(const[key,row]of Object.entries(before.sidechains))expect(after.sidechains[key]).toEqual(row);
  });

  it("retains disabled unsupported-bus keys on the original insert",async()=>{
changeStoredMain(p=>{p.sidechains[peerId].busIndex=27;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.sidechains[peerId]).toEqual(before.sidechains[peerId]);
  });

  it("withholds recorded sampler creation target",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)},ctx=review.comparison.variantSendCreationContext!,device=ctx.devices[deviceId];device.builtinKind='sampler';const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,deviceId,sourceId)).toThrow();
  });

  it("withholds recorded plugin creation target",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)},ctx=review.comparison.variantSendCreationContext!,device=ctx.devices[deviceId];device.format='clap';delete device.builtinKind;const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,deviceId,sourceId)).toThrow();
  });

  it("withholds recorded folder-owner creation target",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)},ctx=review.comparison.variantSendCreationContext!,device=ctx.devices[deviceId];ctx.tracks[device.trackId].kind='folder';const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,deviceId,sourceId)).toThrow();
  });

  it("withholds recorded membership creation target",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)},ctx=review.comparison.variantSendCreationContext!,device=ctx.devices[deviceId];ctx.tracks[device.trackId].deviceIds=[];const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,deviceId,sourceId)).toThrow();
  });

  it("requires whole recorded device revision before creation",async()=>{
const id=await prepared(),value=await request(id);value.expectedDevice.revision++;await refuse(value,id);
  });

  it("requires whole recorded source revision before creation",async()=>{
const id=await prepared(),value=await request(id);value.expectedSource.revision++;await refuse(value,id);
  });

  it("terminates conservative cyclic originals with reachable-source=false",async()=>{
const id=await prepared(),h=await local(id),ctx=structuredClone(h.review.comparison.variantSendCreationContext!),owner=ctx.devices[deviceId].trackId;ctx.tracks[owner].routing.outputTrackId=newSourceId;ctx.tracks[newSourceId].routing.outputTrackId=owner;const predicate=common.isHumanVariantSidechainCreationEligible;expect(typeof predicate).toBe('function');expect(predicate(ctx,ctx.devices[deviceId],ctx.tracks[sourceId])).toBe(true);
  });

  it("terminates conservative cyclic originals with reachable-source=true",async()=>{
const id=await prepared(),h=await local(id),ctx=structuredClone(h.review.comparison.variantSendCreationContext!),owner=ctx.devices[deviceId].trackId;ctx.tracks[owner].routing.outputTrackId=newSourceId;ctx.tracks[newSourceId].routing.outputTrackId=owner;const send=Object.values(ctx.sends)[0];send.sourceTrackId=newSourceId;send.destinationTrackId=sourceId;send.enabled=true;const predicate=common.isHumanVariantSidechainCreationEligible;expect(typeof predicate).toBe('function');expect(predicate(ctx,ctx.devices[deviceId],ctx.tracks[sourceId])).toBe(false);
  });

});
