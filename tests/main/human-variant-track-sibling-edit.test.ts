import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { validateProjectIntegrity, createProject, entityBase, HUMAN_ACTOR, createTrack, type AIMuseProject, type ProjectTransaction, type Send, type SidechainRoute } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type TrackSiblingRequest = Extract<common.HumanVariantRequest, { action: 'move-track-sibling' }>;
const originalAtomicWrite = persistence.atomicWriteFile;
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','clips','takeLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant track sibling', () => {
  let root: string, serial = 0, projectId: string, peerId: string, sourceId: string, newSourceId: string, sourceFile: string, deviceId: string, parentId: string | null, direction: common.HumanVariantTrackSiblingDirection;
  const evidenceRoot = process.env.AIMUSE_VARIANT_TRACK_SIBLING_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T10:00:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-track-sibling-')); await mkdir(root, { recursive: true });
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
    const folder=createTrack('folder','Destination folder <img src=x> &🙂','#315b9c',HUMAN_ACTOR);parentId=folder.id;direction='later';project.tracks[folder.id]=folder;project.trackOrder.push(folder.id);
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
  const prepared = async () => { validateProjectIntegrity(main()); return (await projects.createBranch(projectId, 'Sibling move proposal', HUMAN_ACTOR)).variantId; };
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  async function request(id:string):Promise<TrackSiblingRequest> {
    const comparison=await compare(id),context=common.buildHumanVariantSendCreationContext((await projects.getBranch(id))!);
    if(!context)throw new Error('Expected complete branch routing originals in this fixture.');
    return {action:'move-track-sibling',...frame(id),expectedComparison:comparison.comparisonCapture,expectedTrackSiblingEdit:context,expectedTrack:structuredClone(context.tracks[sourceId]),direction};
  }
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){const fn=model.captureVariantTrackSiblingEditDraft;expect(typeof fn).toBe('function');return fn;}
  function producerFunction(){const fn=model.variantTrackSiblingEditRequest;expect(typeof fn).toBe('function');return fn;}
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(main()); change(project); state.projects.set(projectId, project); }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }




  function nested(p:AIMuseProject,children=[sourceId,newSourceId]){
    p.tracks[parentId!].childTrackIds=[...children];for(const id of children)p.tracks[id].parentId=parentId!;p.trackOrder=p.trackOrder.filter(id=>!children.includes(id));
  }
  function drift(id:string,mode:'track'|'parent'|'device'|'order'|'sends'|'peer'){
    const cached=privateBranch(id),p=structuredClone(cached.current);if(mode==='track')p.tracks[sourceId].gainDb++;else if(mode==='parent')p.tracks[parentId!].name+=' drift';else if(mode==='device')p.devices[deviceId].bypassed=!p.devices[deviceId].bypassed;else if(mode==='order')p.trackOrder.reverse();else if(mode==='sends')Object.values(p.sends)[0].gainDb++;else p.sidechains[peerId].busIndex++;cached.current=p;
  }
  function expectedMoved(before:AIMuseProject,track=sourceId,chosen:common.HumanVariantTrackSiblingDirection=direction){
    const after=structuredClone(before),row=after.tracks[track],siblings=row.parentId?after.tracks[row.parentId].childTrackIds:after.trackOrder,index=siblings.indexOf(track),next=index+(chosen==='earlier'?-1:1);
    siblings.splice(index,1);siblings.splice(next,0,track);row.revision++;row.updatedAt=new Date().toISOString();row.updatedBy=HUMAN_ACTOR.id;return after;
  }
  function expectMoved(before:AIMuseProject,after:AIMuseProject,track=sourceId,chosen:common.HumanVariantTrackSiblingDirection=direction){
    const expected=expectedMoved(before,track,chosen);expect(JSON.parse(JSON.stringify(after.tracks))).toEqual(JSON.parse(JSON.stringify(expected.tracks)));expect(after.trackOrder).toEqual(expected.trackOrder);
    for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);expect(after.tracks[track].parentId).toBe(before.tracks[track].parentId);
  }

  it("[601 baseline] admits only complete track sibling context and explicit direction packet",async()=>{
const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedTrackSiblingEdit','expectedTrack','direction'].sort());
  });

  it("[601 baseline] captures detached full track order and exact producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),before=structuredClone(capture),producer=producerFunction(),value=producer(capture,h.project,h.variant);expect(value).toEqual(await request(id));expect(capture.track).toEqual(capture.context.tracks[sourceId]);expect(capture.direction).toBe('later');expect(capture.review.observedProject).toBe(h.project);value.expectedTrackSiblingEdit.trackOrder.reverse();value.expectedTrack.name+=' mutated';expect(capture).toEqual(before);
  });

  it("[601 baseline] moves one HUMAN sibling with derived order history persistence and Main retained",async()=>{
const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),oldSnapshot=main().variants[id].snapshotAssetId,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length;const spy=vi.spyOn(projects as unknown as {applyBranchUnlocked(...args:unknown[]):Promise<unknown>},'applyBranchUnlocked');expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(spy).toHaveBeenCalledTimes(1);const tx=spy.mock.calls[0][1] as ProjectTransaction;expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.operations).toEqual([{kind:'track.move',trackId:sourceId,parentId:before.tracks[sourceId].parentId,index:before.trackOrder.indexOf(sourceId)+1,expectedRevision:before.tracks[sourceId].revision,expectedDestinationOrder:before.trackOrder}]);const after=(await projects.getBranch(id))!;expectMoved(before,after);for(const key of retainedKeys)expect(main()[key],key).toEqual(beforeMain[key]);expect(main().tracks).toEqual(beforeMain.tracks);expect(main().trackOrder).toEqual(beforeMain.trackOrder);expect(main().sends).toEqual(beforeMain.sends);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls+1);
const newSnapshot=main().variants[id].snapshotAssetId,bytes=await snapshotBytes();(projects as unknown as{branches:Map<string,unknown>}).branches.delete(id);expectMoved(before,(await projects.getBranch(id))!);expect((await projects.undo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect((await projects.getBranch(id))!.tracks).toEqual(before.tracks);expect((await projects.getBranch(id))!.trackOrder).toEqual(before.trackOrder);expect((await projects.redo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);expectMoved(before,(await projects.getBranch(id))!);expect(await snapshotBytes()).toEqual(bytes);
  });

  it("moves a captured audio track exactly one position earlier",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind="audio";p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);p.trackOrder.splice(1,0,sourceId);});direction="earlier";const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("moves a captured audio track exactly one position later",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind="audio";p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);p.trackOrder.splice(1,0,sourceId);});direction="later";const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("moves a captured instrument track exactly one position earlier",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind="instrument";p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);p.trackOrder.splice(1,0,sourceId);});direction="earlier";const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("moves a captured instrument track exactly one position later",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind="instrument";p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);p.trackOrder.splice(1,0,sourceId);});direction="later";const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("moves a captured midi track exactly one position earlier",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind="midi";p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);p.trackOrder.splice(1,0,sourceId);});direction="earlier";const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("moves a captured midi track exactly one position later",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind="midi";p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);p.trackOrder.splice(1,0,sourceId);});direction="later";const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("moves a captured aux track exactly one position earlier",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind="aux";p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);p.trackOrder.splice(1,0,sourceId);});direction="earlier";const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("moves a captured aux track exactly one position later",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind="aux";p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);p.trackOrder.splice(1,0,sourceId);});direction="later";const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("moves a captured folder track exactly one position earlier",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind="folder";p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);p.trackOrder.splice(1,0,sourceId);});direction="earlier";const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("moves a captured folder track exactly one position later",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind="folder";p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);p.trackOrder.splice(1,0,sourceId);});direction="later";const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("moves a captured master track exactly one position earlier",async()=>{
changeStoredMain(p=>{sourceId=Object.values(p.tracks).find(row=>row.kind==='master')!.id;});direction="earlier";const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("moves a captured master track exactly one position later",async()=>{
changeStoredMain(p=>{sourceId=Object.values(p.tracks).find(row=>row.kind==='master')!.id;});direction="later";const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("moves a nested track one sibling position earlier",async()=>{
changeStoredMain(p=>{nested(p,[newSourceId,sourceId]);});direction="earlier";const id=await prepared(),before=(await projects.getBranch(id))!,siblings=before.tracks[parentId!].childTrackIds,spy=vi.spyOn(projects as unknown as {applyBranchUnlocked(...args:unknown[]):Promise<unknown>},'applyBranchUnlocked');expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const tx=spy.mock.calls[0][1] as ProjectTransaction;expect(tx.operations).toEqual([{kind:'track.move',trackId:sourceId,parentId,index:siblings.indexOf(sourceId)+-1,expectedRevision:before.tracks[sourceId].revision,expectedDestinationOrder:siblings}]);expectMoved(before,(await projects.getBranch(id))!);
  });

  it("moves a nested track one sibling position later",async()=>{
changeStoredMain(p=>{nested(p,[sourceId,newSourceId]);});direction="later";const id=await prepared(),before=(await projects.getBranch(id))!,siblings=before.tracks[parentId!].childTrackIds,spy=vi.spyOn(projects as unknown as {applyBranchUnlocked(...args:unknown[]):Promise<unknown>},'applyBranchUnlocked');expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const tx=spy.mock.calls[0][1] as ProjectTransaction;expect(tx.operations).toEqual([{kind:'track.move',trackId:sourceId,parentId,index:siblings.indexOf(sourceId)+1,expectedRevision:before.tracks[sourceId].revision,expectedDestinationOrder:siblings}]);expectMoved(before,(await projects.getBranch(id))!);
  });

  it("moves a complete folder subtree without moving any descendant",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind='folder';p.tracks[sourceId].childTrackIds=[newSourceId];p.tracks[newSourceId].parentId=sourceId;p.trackOrder=p.trackOrder.filter(id=>id!==newSourceId);});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expectMoved(before,after);expect(after.tracks[newSourceId]).toEqual(before.tracks[newSourceId]);
  });

  it("refuses unavailable root-first-earlier boundary without effects",async()=>{
changeStoredMain(()=>{direction='earlier';});const id=await prepared(),h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId,direction)).toThrow();await refuse(value,id);
  });

  it("refuses unavailable root-last-later boundary without effects",async()=>{
changeStoredMain(p=>{p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);p.trackOrder.push(sourceId);direction='later';});const id=await prepared(),h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId,direction)).toThrow();await refuse(value,id);
  });

  it("refuses unavailable nested-first-earlier boundary without effects",async()=>{
changeStoredMain(p=>{nested(p,[sourceId,newSourceId]);direction='earlier';});const id=await prepared(),h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId,direction)).toThrow();await refuse(value,id);
  });

  it("refuses unavailable nested-last-later boundary without effects",async()=>{
changeStoredMain(p=>{nested(p,[newSourceId,sourceId]);direction='later';});const id=await prepared(),h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId,direction)).toThrow();await refuse(value,id);
  });

  it("refuses unavailable sole-nested-earlier boundary without effects",async()=>{
changeStoredMain(p=>{nested(p,[sourceId]);direction="earlier";});const id=await prepared(),h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId,direction)).toThrow();await refuse(value,id);
  });

  it("refuses unavailable sole-nested-later boundary without effects",async()=>{
changeStoredMain(p=>{nested(p,[sourceId]);direction="later";});const id=await prepared(),h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId,direction)).toThrow();await refuse(value,id);
  });

  it("refuses omitted sibling direction with no implicit Later",async()=>{
const id=await prepared(),value=await request(id),invalid:unknown=undefined;await refuse({...value,direction:invalid},id);
  });

  it("refuses empty sibling direction with no implicit Later",async()=>{
const id=await prepared(),value=await request(id),invalid:unknown='';await refuse({...value,direction:invalid},id);
  });

  it("refuses uppercase sibling direction with no implicit Later",async()=>{
const id=await prepared(),value=await request(id),invalid:unknown='Later';await refuse({...value,direction:invalid},id);
  });

  it("refuses whitespace sibling direction with no implicit Later",async()=>{
const id=await prepared(),value=await request(id),invalid:unknown=' later ';await refuse({...value,direction:invalid},id);
  });

  it("refuses sideways sibling direction with no implicit Later",async()=>{
const id=await prepared(),value=await request(id),invalid:unknown='sideways';await refuse({...value,direction:invalid},id);
  });

  it("refuses zero sibling direction with no implicit Later",async()=>{
const id=await prepared(),value=await request(id),invalid:unknown=0;await refuse({...value,direction:invalid},id);
  });

  it("refuses Boolean sibling direction with no implicit Later",async()=>{
const id=await prepared(),value=await request(id),invalid:unknown=false;await refuse({...value,direction:invalid},id);
  });

  it("refuses null sibling direction with no implicit Later",async()=>{
const id=await prepared(),value=await request(id),invalid:unknown=null;await refuse({...value,direction:invalid},id);
  });

  it("refuses array sibling direction with no implicit Later",async()=>{
const id=await prepared(),value=await request(id),invalid:unknown=[];await refuse({...value,direction:invalid},id);
  });

  it("refuses object sibling direction with no implicit Later",async()=>{
const id=await prepared(),value=await request(id),invalid:unknown={};await refuse({...value,direction:invalid},id);
  });

  it('rejects every caller-only authority key before effects', async () => {
    const id = await prepared();
    const extras = {
      trackId: 'forged', parentId: 'forged', parent: 'forged',
      index: 'forged', expectedDestinationOrder: 'forged', destinationOrder: 'forged',
      trackOrder: 'forged', childTrackIds: 'forged', kind: 'forged',
      armed: 'forged', frozen: 'forged', collapsed: 'forged',
      routing: 'forged', operations: 'forged', actor: 'forged',
      track: 'forged',
    };
    const packet = withRejectedAuthority(await request(id), extras);
    await refuse(packet, id);
  });
















  it("requires the exact full sibling track id",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedTrack;row.id='missing_track';await refuse(value,id);
  });

  it("requires the exact full sibling track name",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedTrack;row.name+=' forged';await refuse(value,id);
  });

  it("requires the exact full sibling track revision",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedTrack;row.revision++;await refuse(value,id);
  });

  it("requires the exact full sibling track kind",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedTrack;row.kind='midi';await refuse(value,id);
  });

  it("requires the exact full sibling track gain",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedTrack;row.gainDb++;await refuse(value,id);
  });

  it("requires the exact full sibling track routing",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedTrack;row.routing.monitor='on';await refuse(value,id);
  });

  it("requires the exact full sibling track parent",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedTrack;row.parentId=parentId!;await refuse(value,id);
  });

  it("requires the exact full sibling track children",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedTrack;row.childTrackIds=[newSourceId];await refuse(value,id);
  });

  it("refuses malformed full sibling context missing",async()=>{
const id=await prepared(),value=await request(id);delete (value as unknown as {expectedTrackSiblingEdit?:unknown}).expectedTrackSiblingEdit;await refuse(value,id);
  });

  it("refuses malformed full sibling context count",async()=>{
const id=await prepared(),value=await request(id),ctx=value.expectedTrackSiblingEdit;Object.assign(ctx,{count:5});await refuse(value,id);
  });

  it("refuses malformed full sibling context extra",async()=>{
const id=await prepared(),value=await request(id),ctx=value.expectedTrackSiblingEdit;Object.assign(ctx,{operations:[]});await refuse(value,id);
  });

  it("refuses malformed full sibling context identity",async()=>{
const id=await prepared(),value=await request(id),ctx=value.expectedTrackSiblingEdit;ctx.tracks[sourceId].id='dictionary_mismatch';await refuse(value,id);
  });

  it("refuses malformed full sibling context order",async()=>{
const id=await prepared(),value=await request(id),ctx=value.expectedTrackSiblingEdit;ctx.trackOrder.push(sourceId);await refuse(value,id);
  });

  it("refuses malformed full sibling context hierarchy",async()=>{
const id=await prepared(),value=await request(id),ctx=value.expectedTrackSiblingEdit;ctx.tracks[sourceId].parentId=parentId!;await refuse(value,id);
  });

  it("refuses malformed full sibling context flag",async()=>{
const id=await prepared(),value=await request(id),ctx=value.expectedTrackSiblingEdit;Object.assign(ctx.tracks[sourceId],{collapsed:'true'});await refuse(value,id);
  });

  it("refuses malformed full sibling context parent",async()=>{
const id=await prepared(),value=await request(id),ctx=value.expectedTrackSiblingEdit;delete ctx.tracks[parentId!];await refuse(value,id);
  });

  it("withholds changed detached sibling capture track",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),producer=producerFunction();capture.track.gainDb++;expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("withholds changed detached sibling capture context",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),producer=producerFunction();capture.context.trackOrder.reverse();expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("withholds changed detached sibling capture review",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),producer=producerFunction();capture.review.comparison.variantSendCreationContext!.trackOrder.reverse();expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("withholds changed detached sibling capture direction",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),producer=producerFunction();Object.assign(capture,{direction:'sideways'});expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("withholds changed detached sibling capture boundary",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),producer=producerFunction();capture.direction='earlier';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("withholds changed detached sibling capture frames",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),producer=producerFunction();capture.review.expectedProject.revision++;expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("withholds changed detached sibling capture projectName",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),producer=producerFunction();capture.projectName+=' forged';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("withholds changed detached sibling capture variantName",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),producer=producerFunction();capture.variantName+=' forged';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("refuses an altered well-formed captured sibling state digest",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),producer=producerFunction();capture.review.comparison.comparisonCapture!.stateSha256='a'.repeat(64);await refuse(producer(capture,h.project,h.variant),id);
  });

  it("withholds sibling capture across changed project-id ownership",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),producer=producerFunction(),p=structuredClone(h.project),variant=structuredClone(h.variant);p.id='other_project';expect(()=>producer(capture,p,variant)).toThrow();
  });

  it("withholds sibling capture across changed project-creation ownership",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),producer=producerFunction(),p=structuredClone(h.project),variant=structuredClone(h.variant);p.createdAt='2026-10-15T10:00:00.000Z';expect(()=>producer(capture,p,variant)).toThrow();
  });

  it("withholds sibling capture across changed variant-id ownership",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),producer=producerFunction(),p=structuredClone(h.project),variant=structuredClone(h.variant);variant.id='other_variant';expect(()=>producer(capture,p,variant)).toThrow();
  });

  it("withholds sibling capture across changed variant-creation ownership",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),producer=producerFunction(),p=structuredClone(h.project),variant=structuredClone(h.variant);variant.createdAt='2026-10-15T10:00:00.000Z';expect(()=>producer(capture,p,variant)).toThrow();
  });

  it("refuses current complete track drift after sibling comparison",async()=>{
const id=await prepared(),value=await request(id);drift(id,"track");await refuse(value,id);
  });

  it("refuses current complete parent drift after sibling comparison",async()=>{
const id=await prepared(),value=await request(id);drift(id,"parent");await refuse(value,id);
  });

  it("refuses current complete device drift after sibling comparison",async()=>{
const id=await prepared(),value=await request(id);drift(id,"device");await refuse(value,id);
  });

  it("refuses current complete order drift after sibling comparison",async()=>{
const id=await prepared(),value=await request(id);drift(id,"order");await refuse(value,id);
  });

  it("refuses current complete sends drift after sibling comparison",async()=>{
const id=await prepared(),value=await request(id);drift(id,"sends");await refuse(value,id);
  });

  it("refuses current complete peer drift after sibling comparison",async()=>{
const id=await prepared(),value=await request(id);drift(id,"peer");await refuse(value,id);
  });




  it("refuses queued parent drift at sibling admission",async()=>{
const id=await prepared(),value=await request(id),beforeMain=structuredClone(main()),beforeBytes=await snapshotBytes(),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,prepareCount=audio.prepareProject.mock.calls.length,queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,"parent");});const pending=projects.manageHumanVariants(value);await Promise.resolve();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);expect(main()).toEqual(beforeMain);expect(writes.mock.calls).toHaveLength(writeCount);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount);expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount);expect(await snapshotBytes()).toEqual(beforeBytes);
  });



  it("preserves late sibling snapshot parent drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"parent");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectMoved(before,candidate);
  });



  it("preserves late sibling graph parent drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"parent");};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectMoved(before,candidate);
  });



  it("allows only one simultaneous captured sibling move commit",async()=>{
const id=await prepared(),value=await request(id),results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision+1);
  });

  it("captures all123 complete track originals and retains every peer",async()=>{
changeStoredMain(p=>{for(let i=0;i<118;i++){const row=createTrack('audio','Recorded peer '+i,'#123456',HUMAN_ACTOR);p.tracks[row.id]=row;p.trackOrder.push(row.id);}});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),before=(await projects.getBranch(id))!;expect(Object.keys(capture.context.tracks)).toHaveLength(123);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("uses captured branch sibling order when Main differs",async()=>{
const id=await prepared();changeStoredMain(p=>{p.trackOrder.reverse();p.tracks[sourceId].name+=' Main';});const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,direction),before=(await projects.getBranch(id))!;expect(capture.context.trackOrder).not.toEqual(h.project.trackOrder);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);expect(main().tracks).toEqual(h.project.tracks);expect(main().trackOrder).toEqual(h.project.trackOrder);
  });

  it("preserves armed frozen collapse monitor input and MIDI references while reordering",async()=>{
changeStoredMain(p=>{const row=p.tracks[sourceId];row.armed=true;row.frozen=true;row.collapsed=true;row.routing={...row.routing,inputDeviceId:'Recorded input <img src=x> &🙂',inputChannels:[0,7,0],midiInputDeviceId:'Recorded MIDI input',midiOutputDeviceId:'Recorded MIDI output',monitor:'on'};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("does not treat an invalid predicate direction as Later",async()=>{
const id=await prepared(),value=await request(id),predicate=common.isHumanVariantTrackSiblingEditEligible;expect(typeof predicate).toBe('function');expect(predicate(value.expectedTrackSiblingEdit,value.expectedTrack,'sideways' as common.HumanVariantTrackSiblingDirection)).toBe(false);
  });

});
