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

type TrackOutputRequest = Extract<common.HumanVariantRequest, { action: 'edit-track-output' }>;
const originalAtomicWrite = persistence.atomicWriteFile;
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','clips','takeLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant track output', () => {
  let root: string, serial = 0, projectId: string, peerId: string, sourceId: string, newSourceId: string, sourceFile: string, deviceId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_TRACK_OUTPUT_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T09:20:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-track-output-')); await mkdir(root, { recursive: true });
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
  const prepared = async () => { validateProjectIntegrity(main()); return (await projects.createBranch(projectId, 'Output routing proposal', HUMAN_ACTOR)).variantId; };
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  async function request(id:string):Promise<TrackOutputRequest> {
    const comparison=await compare(id),context=common.buildHumanVariantSendCreationContext((await projects.getBranch(id))!);
    if(!context)throw new Error('Expected complete branch routing originals in this fixture.');
    return {action:'edit-track-output',...frame(id),expectedComparison:comparison.comparisonCapture,expectedTrackOutputEdit:context,expectedSource:structuredClone(context.tracks[sourceId]),expectedDestination:structuredClone(context.tracks[newSourceId])};
  }
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){const fn=model.captureVariantTrackOutputEditDraft;expect(typeof fn).toBe('function');return fn;}
  function producerFunction(){const fn=model.variantTrackOutputEditRequest;expect(typeof fn).toBe('function');return fn;}
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(main()); change(project); state.projects.set(projectId, project); }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }





  type UnsafeOutput='folder-source'|'Master-source'|'folder-destination'|'audio-destination'|'instrument-destination'|'midi-destination'|'self'|'output'|'send'|'detector'|'mixed'|'implicit-noop'|'explicit-noop';
  function unsafe(p:AIMuseProject,mode:UnsafeOutput){
    const owner=p.devices[deviceId].trackId;
    if(mode==='folder-source')p.tracks[sourceId].kind='folder';
    else if(mode==='Master-source')sourceId=Object.values(p.tracks).find(row=>row.kind==='master')!.id;
    else if(mode==='folder-destination')p.tracks[newSourceId].kind='folder';
    else if(mode==='audio-destination')p.tracks[newSourceId].kind='audio';
    else if(mode==='instrument-destination')p.tracks[newSourceId].kind='instrument';
    else if(mode==='midi-destination')p.tracks[newSourceId].kind='midi';
    else if(mode==='self')newSourceId=sourceId;
    else if(mode==='output')p.tracks[newSourceId].routing.outputTrackId=sourceId;
    else if(mode==='send'){const send=Object.values(p.sends)[0];send.sourceTrackId=newSourceId;send.destinationTrackId=sourceId;send.enabled=true;}
    else if(mode==='detector'){const device={...structuredClone(p.devices[deviceId]),...entityBase('device',HUMAN_ACTOR),trackId:sourceId,bypassed:true};p.devices[device.id]=device;p.tracks[sourceId].deviceIds.push(device.id);p.sidechains[peerId]={...p.sidechains[peerId],sourceTrackId:newSourceId,destinationDeviceId:device.id,busIndex:0,enabled:true};}
    else if(mode==='mixed'){p.tracks[newSourceId].routing.outputTrackId=owner;const send=Object.values(p.sends)[0];send.sourceTrackId=owner;send.destinationTrackId=sourceId;send.enabled=true;}
    else if(mode==='implicit-noop')newSourceId=Object.values(p.tracks).find(row=>row.kind==='master')!.id;
    else p.tracks[sourceId].routing.outputTrackId=newSourceId;
  }
  function drift(id:string,mode:'source'|'destination'|'device'|'order'|'sends'|'peer'){
    const cached=privateBranch(id),p=structuredClone(cached.current);
    if(mode==='source')p.tracks[sourceId].gainDb++;else if(mode==='destination')p.tracks[newSourceId].gainDb++;else if(mode==='device')p.devices[deviceId].bypassed=!p.devices[deviceId].bypassed;else if(mode==='order')p.trackOrder.reverse();else if(mode==='sends')Object.values(p.sends)[0].gainDb++;else p.sidechains[peerId].busIndex++;
    cached.current=p;
  }

  it("[595 baseline] admits only full routing source and output destination packet",async()=>{
const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedTrackOutputEdit','expectedSource','expectedDestination'].sort());
  });

  it("[595 baseline] captures detached full source destination routing and exact producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,newSourceId),before=structuredClone(capture),producer=producerFunction(),value=producer(capture,h.project,h.variant);expect(value).toEqual(await request(id));expect(capture.source).toEqual(capture.context.tracks[sourceId]);expect(capture.destination).toEqual(capture.context.tracks[newSourceId]);expect(capture.review.observedProject).toBe(h.project);value.expectedTrackOutputEdit.tracks[newSourceId].gainDb++;value.expectedSource.name+=' mutated';expect(capture).toEqual(before);
  });

  it("[595 baseline] changes only output with HUMAN history persistence and Main retained",async()=>{
const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),oldSnapshot=main().variants[id].snapshotAssetId,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!,source=before.tracks[sourceId];expect(after.tracks).toEqual({...before.tracks,[sourceId]:{...source,routing:{...source.routing,outputTrackId:newSourceId},revision:source.revision+1,updatedAt:new Date().toISOString(),updatedBy:HUMAN_ACTOR.id}});for(const key of retainedKeys){expect(after[key],key).toEqual(before[key]);expect(main()[key],key).toEqual(beforeMain[key]);}expect(after.trackOrder).toEqual(before.trackOrder);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);expect(main().tracks).toEqual(beforeMain.tracks);expect(main().trackOrder).toEqual(beforeMain.trackOrder);expect(main().sends).toEqual(beforeMain.sends);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls+1);
const newSnapshot=main().variants[id].snapshotAssetId,bytes=await snapshotBytes();(projects as unknown as{branches:Map<string,unknown>}).branches.delete(id);expect((await projects.getBranch(id))!.tracks).toEqual(after.tracks);expect((await projects.undo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect((await projects.getBranch(id))!.tracks).toEqual(before.tracks);expect((await projects.redo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);expect((await projects.getBranch(id))!.tracks).toEqual(after.tracks);expect(await snapshotBytes()).toEqual(bytes);
  });

  it("routes full captured audio source",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind='audio';});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,newSourceId);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.tracks[sourceId].routing.outputTrackId).toBe(newSourceId);
  });

  it("routes full captured instrument source",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind='instrument';});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,newSourceId);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.tracks[sourceId].routing.outputTrackId).toBe(newSourceId);
  });

  it("routes full captured midi source",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind='midi';});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,newSourceId);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.tracks[sourceId].routing.outputTrackId).toBe(newSourceId);
  });

  it("routes full captured aux source",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind='aux';});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,newSourceId);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.tracks[sourceId].routing.outputTrackId).toBe(newSourceId);
  });

  it('rejects every caller-only authority key before effects', async () => {
    const id = await prepared();
    const extras = {
      actor: 'forged', operations: 'forged', sourceTrackId: 'forged',
      destinationTrackId: 'forged', outputTrackId: 'forged', routing: 'forged',
      trackId: 'forged', track: 'forged', source: 'forged',
      destination: 'forged', id: 'forged', projectId: 'forged',
      expectedRevision: 'forged', provider: 'forged',
    };
    const packet = withRejectedAuthority(await request(id), extras);
    await refuse(packet, id);
  });














  it("refuses altered whole source original before effects",async()=>{
const id=await prepared(),value=await request(id);value.expectedSource.gainDb++;await refuse(value,id);
  });

  it("refuses altered whole destination original before effects",async()=>{
const id=await prepared(),value=await request(id);value.expectedDestination.gainDb++;await refuse(value,id);
  });

  it("refuses additional source original authority",async()=>{
const id=await prepared(),value=await request(id);Object.assign(value.expectedSource,{actor:'forged'});await refuse(value,id);
  });

  it("refuses additional destination original authority",async()=>{
const id=await prepared(),value=await request(id);Object.assign(value.expectedDestination,{actor:'forged'});await refuse(value,id);
  });

  it("refuses additional context original authority",async()=>{
const id=await prepared(),value=await request(id);Object.assign(value.expectedTrackOutputEdit,{actor:'forged'});await refuse(value,id);
  });

  it("withholds output capture missing-context",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)};delete review.comparison.variantSendCreationContext;const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,sourceId,newSourceId)).toThrow();
  });

  it("withholds output capture counts-only",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)};Object.assign(review.comparison,{variantSendCreationContext:{trackCount:4}});const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,sourceId,newSourceId)).toThrow();
  });

  it("withholds output capture extra-context",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)};Object.assign(review.comparison.variantSendCreationContext!,{actor:'forged'});const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,sourceId,newSourceId)).toThrow();
  });

  it("withholds output capture missing-source",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)};delete review.comparison.variantSendCreationContext!.tracks[sourceId];const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,sourceId,newSourceId)).toThrow();
  });

  it("withholds output capture missing-destination",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)};delete review.comparison.variantSendCreationContext!.tracks[newSourceId];const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,sourceId,newSourceId)).toThrow();
  });

  it("withholds output capture bad-capture",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)};Object.assign(review.comparison.comparisonCapture,{version:2});const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,sourceId,newSourceId)).toThrow();
  });

  it("withholds output capture Main-fallback",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)};review.comparison.variantSendCreationContext!.tracks[newSourceId].kind='audio';const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,sourceId,newSourceId)).toThrow();
  });

  it("refuses altered output capture context with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,newSourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),source:structuredClone(capture.source),destination:structuredClone(capture.destination),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();forged.context.sidechains[peerId].busIndex++;expect(()=>producer(forged,h.project,h.variant)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses altered output capture source with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,newSourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),source:structuredClone(capture.source),destination:structuredClone(capture.destination),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();forged.source.routing.monitor='off';expect(()=>producer(forged,h.project,h.variant)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses altered output capture destination with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,newSourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),source:structuredClone(capture.source),destination:structuredClone(capture.destination),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();forged.destination.name+=' forged';expect(()=>producer(forged,h.project,h.variant)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses altered output capture projectName with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,newSourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),source:structuredClone(capture.source),destination:structuredClone(capture.destination),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();forged.projectName+=' forged';expect(()=>producer(forged,h.project,h.variant)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses altered output capture variantName with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,newSourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),source:structuredClone(capture.source),destination:structuredClone(capture.destination),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();forged.variantName+=' forged';expect(()=>producer(forged,h.project,h.variant)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses altered output capture private-frame with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,newSourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),source:structuredClone(capture.source),destination:structuredClone(capture.destination),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();Object.assign(forged.review.comparison.comparisonCapture,{operations:[]});expect(()=>producer(forged,h.project,h.variant)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses altered output capture owner-frame with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,newSourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),source:structuredClone(capture.source),destination:structuredClone(capture.destination),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();Object.assign(forged.review.expectedProject,{actor:'forged'});expect(()=>producer(forged,h.project,h.variant)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses stale output owner object",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,newSourceId),producer=producerFunction(),variant={...h.variant};expect(()=>producer(capture,structuredClone(h.project),variant)).toThrow(/Compare/);
  });

  it("refuses stale output owner revision",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,newSourceId),producer=producerFunction(),variant={...h.variant};variant.revision++;expect(()=>producer(capture,h.project,variant)).toThrow(/Compare/);
  });

  it("refuses stale output owner creation",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,newSourceId),producer=producerFunction(),variant={...h.variant};variant.createdAt='2000-01-01T00:00:00.000Z';expect(()=>producer(capture,h.project,variant)).toThrow(/Compare/);
  });

  it("refuses stale output owner status",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,newSourceId),producer=producerFunction(),variant={...h.variant};variant.status='discarded';expect(()=>producer(capture,h.project,variant)).toThrow(/Compare/);
  });

  it("refuses unavailable or feedback output folder-source before effects",async()=>{
changeStoredMain(p=>unsafe(p,'folder-source'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,newSourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback output Master-source before effects",async()=>{
changeStoredMain(p=>unsafe(p,'Master-source'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,newSourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback output folder-destination before effects",async()=>{
changeStoredMain(p=>unsafe(p,'folder-destination'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,newSourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback output audio-destination before effects",async()=>{
changeStoredMain(p=>unsafe(p,'audio-destination'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,newSourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback output instrument-destination before effects",async()=>{
changeStoredMain(p=>unsafe(p,'instrument-destination'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,newSourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback output midi-destination before effects",async()=>{
changeStoredMain(p=>unsafe(p,'midi-destination'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,newSourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback output self before effects",async()=>{
changeStoredMain(p=>unsafe(p,'self'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,newSourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback output output before effects",async()=>{
changeStoredMain(p=>unsafe(p,'output'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,newSourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback output send before effects",async()=>{
changeStoredMain(p=>unsafe(p,'send'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,newSourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback output detector before effects",async()=>{
changeStoredMain(p=>unsafe(p,'detector'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,newSourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback output mixed before effects",async()=>{
changeStoredMain(p=>unsafe(p,'mixed'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,newSourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback output implicit-noop before effects",async()=>{
changeStoredMain(p=>unsafe(p,'implicit-noop'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,newSourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses unavailable or feedback output explicit-noop before effects",async()=>{
changeStoredMain(p=>unsafe(p,'explicit-noop'));const id=await prepared(),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,newSourceId)).toThrow();await refuse(await request(id),id);
  });

  it("refuses current output drift source before effects",async()=>{
const id=await prepared(),value=await request(id);drift(id,'source');await refuse(value,id);
  });

  it("refuses current output drift destination before effects",async()=>{
const id=await prepared(),value=await request(id);drift(id,'destination');await refuse(value,id);
  });

  it("refuses current output drift device before effects",async()=>{
const id=await prepared(),value=await request(id);drift(id,'device');await refuse(value,id);
  });

  it("refuses current output drift order before effects",async()=>{
const id=await prepared(),value=await request(id);drift(id,'order');await refuse(value,id);
  });

  it("refuses current output drift sends before effects",async()=>{
const id=await prepared(),value=await request(id);drift(id,'sends');await refuse(value,id);
  });

  it("refuses current output drift peer before effects",async()=>{
const id=await prepared(),value=await request(id);drift(id,'peer');await refuse(value,id);
  });

  it("refuses current output drift Main before effects",async()=>{
const id=await prepared(),value=await request(id);changeStoredMain(p=>{p.lyrics+=' drift';});await refuse(value,id);
  });

  it("refuses current output drift hash before effects",async()=>{
const id=await prepared(),value=await request(id);value.expectedComparison.stateSha256='a'.repeat(64);await refuse(value,id);
  });

  it("refuses current output drift discard before effects",async()=>{
const id=await prepared(),value=await request(id);await projects.manageHumanVariants({action:'discard',...frame(id)});await refuse(value,id);
  });


  it("rechecks queued output destination drift before effects",async()=>{
const id=await prepared(),value=await request(id),gate=projects as unknown as{mutateProject:<T>(key:string,action:()=>Promise<T>)=>Promise<T>};let release!:()=>void,entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),held=gate.mutateProject('branch:'+id,async()=>{entered();await new Promise<void>(resolve=>{release=resolve;});});await started;const pending=projects.manageHumanVariants(value);drift(id,'destination');const before=(await projects.getBranch(id))!,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(await projects.getBranch(id)).toEqual(before);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });


  it("preserves late output candidate destination drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,'destination');};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.tracks[newSourceId].gainDb).toBe(before.tracks[newSourceId].gainDb+1);expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);expect(after.sends).toEqual(before.sends);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),source=before.tracks[sourceId];expect(candidate.tracks).toEqual({...before.tracks,[sourceId]:{...source,routing:{...source.routing,outputTrackId:newSourceId},revision:source.revision+1,updatedAt:new Date().toISOString(),updatedBy:HUMAN_ACTOR.id}});expect(candidate.sidechains).toEqual(before.sidechains);
  });

  it("preserves late output candidate peer drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,'peer');};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.tracks[newSourceId].gainDb).toBe(before.tracks[newSourceId].gainDb+0);expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+1);expect(after.sends).toEqual(before.sends);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),source=before.tracks[sourceId];expect(candidate.tracks).toEqual({...before.tracks,[sourceId]:{...source,routing:{...source.routing,outputTrackId:newSourceId},revision:source.revision+1,updatedAt:new Date().toISOString(),updatedBy:HUMAN_ACTOR.id}});expect(candidate.sidechains).toEqual(before.sidechains);
  });

  it("preserves late output candidate Main drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.tracks[newSourceId].gainDb).toBe(before.tracks[newSourceId].gainDb+0);expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);expect(after.sends).toEqual(before.sends);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),source=before.tracks[sourceId];expect(candidate.tracks).toEqual({...before.tracks,[sourceId]:{...source,routing:{...source.routing,outputTrackId:newSourceId},revision:source.revision+1,updatedAt:new Date().toISOString(),updatedBy:HUMAN_ACTOR.id}});expect(candidate.sidechains).toEqual(before.sidechains);
  });

  it("preserves late output graph destination drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,'destination');};audio.prepareProject.mockImplementationOnce(async()=>{change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.tracks[newSourceId].gainDb).toBe(before.tracks[newSourceId].gainDb+1);expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);expect(after.sends).toEqual(before.sends);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),source=before.tracks[sourceId];expect(candidate.tracks).toEqual({...before.tracks,[sourceId]:{...source,routing:{...source.routing,outputTrackId:newSourceId},revision:source.revision+1,updatedAt:new Date().toISOString(),updatedBy:HUMAN_ACTOR.id}});expect(candidate.sidechains).toEqual(before.sidechains);
  });

  it("preserves late output graph peer drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,'peer');};audio.prepareProject.mockImplementationOnce(async()=>{change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.tracks[newSourceId].gainDb).toBe(before.tracks[newSourceId].gainDb+0);expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+1);expect(after.sends).toEqual(before.sends);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),source=before.tracks[sourceId];expect(candidate.tracks).toEqual({...before.tracks,[sourceId]:{...source,routing:{...source.routing,outputTrackId:newSourceId},revision:source.revision+1,updatedAt:new Date().toISOString(),updatedBy:HUMAN_ACTOR.id}});expect(candidate.sidechains).toEqual(before.sidechains);
  });

  it("preserves late output graph Main drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};audio.prepareProject.mockImplementationOnce(async()=>{change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.tracks[newSourceId].gainDb).toBe(before.tracks[newSourceId].gainDb+0);expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);expect(after.sends).toEqual(before.sends);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),source=before.tracks[sourceId];expect(candidate.tracks).toEqual({...before.tracks,[sourceId]:{...source,routing:{...source.routing,outputTrackId:newSourceId},revision:source.revision+1,updatedAt:new Date().toISOString(),updatedBy:HUMAN_ACTOR.id}});expect(candidate.sidechains).toEqual(before.sidechains);
  });

  it("allows only one simultaneous captured output edit commit",async()=>{
const id=await prepared(),value=await request(id),results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedSource.revision+1);
  });

  it("captures all123 complete track originals and retains every peer",async()=>{
changeStoredMain(p=>{for(let i=0;i<119;i++){const row=createTrack('audio','Recorded peer '+i,'#123456',HUMAN_ACTOR);p.tracks[row.id]=row;p.trackOrder.push(row.id);}});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,newSourceId),before=(await projects.getBranch(id))!;expect(Object.keys(capture.context.tracks)).toHaveLength(123);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;for(const[key,row]of Object.entries(before.tracks))if(key!==sourceId)expect(after.tracks[key]).toEqual(row);expect(after.trackOrder).toEqual(before.trackOrder);
  });

  it("uses captured branch endpoints when Main differs",async()=>{
const id=await prepared();changeStoredMain(p=>{p.tracks[sourceId].kind='folder';p.tracks[newSourceId].kind='audio';});const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,newSourceId);expect(capture.source.kind).toBe('audio');expect(capture.destination.kind).toBe('aux');expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(main().tracks[sourceId].kind).toBe('folder');expect(main().tracks[newSourceId].kind).toBe('audio');
  });

  it("routes to the recorded Master after an explicit aux output",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].routing.outputTrackId=p.devices[deviceId].trackId;newSourceId=Object.values(p.tracks).find(row=>row.kind==='master')!.id;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId].routing.outputTrackId).toBe(newSourceId);expect(after.tracks[newSourceId]).toEqual(before.tracks[newSourceId]);
  });

  it("captures nested source and destination without changing hierarchy",async()=>{
changeStoredMain(p=>{const folder=createTrack('folder','Recorded group','#000000',HUMAN_ACTOR);folder.childTrackIds=[sourceId,newSourceId];p.tracks[sourceId].parentId=folder.id;p.tracks[newSourceId].parentId=folder.id;p.tracks[folder.id]=folder;p.trackOrder=p.trackOrder.filter(id=>id!==sourceId&&id!==newSourceId);p.trackOrder.push(folder.id);});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,newSourceId),before=(await projects.getBranch(id))!;expect(capture.source.parentId).toBe(capture.destination.parentId);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[newSourceId]).toEqual(before.tracks[newSourceId]);expect(after.tracks[sourceId].parentId).toBe(before.tracks[sourceId].parentId);
  });

  it("preserves monitor input channels and literal MIDI device references",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].routing={...p.tracks[sourceId].routing,inputDeviceId:'Recorded input <img src=x> &🙂',inputChannels:[0,7,0],midiInputDeviceId:'Recorded MIDI input',midiOutputDeviceId:'Recorded MIDI output',monitor:'on'};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.tracks[sourceId].routing).toEqual({...before.tracks[sourceId].routing,outputTrackId:newSourceId});
  });

  it("retains existing enabled keys while changing ordinary output",async()=>{
changeStoredMain(p=>{p.sidechains[peerId].busIndex=0;p.sidechains[peerId].enabled=true;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.sidechains).toEqual(before.sidechains);
  });

  it("requires whole recorded source revision before output editing",async()=>{
const id=await prepared(),value=await request(id);value.expectedSource.revision++;await refuse(value,id);
  });

  it("requires whole recorded destination revision before output editing",async()=>{
const id=await prepared(),value=await request(id);value.expectedDestination.revision++;await refuse(value,id);
  });

  it("terminates conservative cyclic routing with reachable-source=false",async()=>{
const id=await prepared(),h=await local(id),ctx=structuredClone(h.review.comparison.variantSendCreationContext!),owner=ctx.devices[deviceId].trackId;ctx.tracks[newSourceId].routing.outputTrackId=owner;ctx.tracks[owner].routing.outputTrackId=newSourceId;const predicate=common.isHumanVariantTrackOutputEditEligible;expect(typeof predicate).toBe('function');expect(predicate(ctx,ctx.tracks[sourceId],ctx.tracks[newSourceId])).toBe(true);
  });

  it("terminates conservative cyclic routing with reachable-source=true",async()=>{
const id=await prepared(),h=await local(id),ctx=structuredClone(h.review.comparison.variantSendCreationContext!),owner=ctx.devices[deviceId].trackId;ctx.tracks[newSourceId].routing.outputTrackId=owner;ctx.tracks[owner].routing.outputTrackId=newSourceId;const send=Object.values(ctx.sends)[0];send.sourceTrackId=owner;send.destinationTrackId=sourceId;send.enabled=true;const predicate=common.isHumanVariantTrackOutputEditEligible;expect(typeof predicate).toBe('function');expect(predicate(ctx,ctx.tracks[sourceId],ctx.tracks[newSourceId])).toBe(false);
  });

});
