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

type TrackParentRequest = Extract<common.HumanVariantRequest, { action: 'move-track-parent' }>;
const originalAtomicWrite = persistence.atomicWriteFile;
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','clips','takeLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant track parent', () => {
  let root: string, serial = 0, projectId: string, peerId: string, sourceId: string, newSourceId: string, sourceFile: string, deviceId: string, parentId: string | null;
  const evidenceRoot = process.env.AIMUSE_VARIANT_TRACK_PARENT_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T10:00:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-track-parent-')); await mkdir(root, { recursive: true });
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
    const folder=createTrack('folder','Destination folder <img src=x> &🙂','#315b9c',HUMAN_ACTOR);parentId=folder.id;project.tracks[folder.id]=folder;project.trackOrder.push(folder.id);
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
  const prepared = async () => { validateProjectIntegrity(main()); return (await projects.createBranch(projectId, 'Parent move proposal', HUMAN_ACTOR)).variantId; };
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  async function request(id:string):Promise<TrackParentRequest> {
    const comparison=await compare(id),context=common.buildHumanVariantSendCreationContext((await projects.getBranch(id))!);
    if(!context)throw new Error('Expected complete branch routing originals in this fixture.');
    return {action:'move-track-parent',...frame(id),expectedComparison:comparison.comparisonCapture,expectedTrackParentEdit:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedParent:parentId===null?null:structuredClone(context.tracks[parentId])};
  }
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){const fn=model.captureVariantTrackParentEditDraft;expect(typeof fn).toBe('function');return fn;}
  function producerFunction(){const fn=model.variantTrackParentEditRequest;expect(typeof fn).toBe('function');return fn;}
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(main()); change(project); state.projects.set(projectId, project); }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }




  function nested(p:AIMuseProject,which=parentId!){p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);p.tracks[sourceId].parentId=which;p.tracks[which].childTrackIds.push(sourceId);}
  function drift(id:string,mode:'track'|'parent'|'device'|'order'|'sends'|'peer'){const cached=privateBranch(id),p=structuredClone(cached.current);if(mode==='track')p.tracks[sourceId].gainDb++;else if(mode==='parent')p.tracks[parentId!].name+=' drift';else if(mode==='device')p.devices[deviceId].bypassed=!p.devices[deviceId].bypassed;else if(mode==='order')p.trackOrder.reverse();else if(mode==='sends')Object.values(p.sends)[0].gainDb++;else p.sidechains[peerId].busIndex++;cached.current=p;}
  function expectedMoved(before:AIMuseProject,track=sourceId,parent:string|null=parentId){
    const after=structuredClone(before),row=after.tracks[track],oldParent=row.parentId;
    if(oldParent)after.tracks[oldParent].childTrackIds=after.tracks[oldParent].childTrackIds.filter(id=>id!==track);else after.trackOrder=after.trackOrder.filter(id=>id!==track);
    row.parentId=parent??undefined;row.revision++;row.updatedAt=new Date().toISOString();row.updatedBy=HUMAN_ACTOR.id;
    if(parent)after.tracks[parent].childTrackIds.push(track);else after.trackOrder.push(track);
    return after;
  }
  function expectMoved(before:AIMuseProject,after:AIMuseProject,track=sourceId,parent:string|null=parentId){
    const expected=expectedMoved(before,track,parent);expect(JSON.parse(JSON.stringify(after.tracks))).toEqual(JSON.parse(JSON.stringify(expected.tracks)));expect(after.trackOrder).toEqual(expected.trackOrder);
    for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
  }

  it("[599 baseline] admits only complete track parent context packet",async()=>{
const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedTrackParentEdit','expectedTrack','expectedParent'].sort());
  });

  it("[599 baseline] captures detached full track folder and exact producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),before=structuredClone(capture),producer=producerFunction(),value=producer(capture,h.project,h.variant);expect(value).toEqual(await request(id));expect(capture.track).toEqual(capture.context.tracks[sourceId]);expect(capture.parent).toEqual(capture.context.tracks[parentId!]);expect(capture.review.observedProject).toBe(h.project);value.expectedTrackParentEdit.tracks[parentId!].name+=' mutated';value.expectedTrack.name+=' mutated';value.expectedParent!.name+=' mutated';expect(capture).toEqual(before);
  });

  it("[599 baseline] moves one HUMAN track with history persistence and Main retained",async()=>{
const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),oldSnapshot=main().variants[id].snapshotAssetId,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length;
const spy=vi.spyOn(projects as unknown as {applyBranchUnlocked(...args:unknown[]):Promise<unknown>},'applyBranchUnlocked');expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(spy).toHaveBeenCalledTimes(1);const tx=spy.mock.calls[0][1] as ProjectTransaction;expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.operations).toEqual([{kind:'track.move',trackId:sourceId,parentId,index:before.tracks[parentId!].childTrackIds.length,expectedRevision:before.tracks[sourceId].revision,expectedDestinationOrder:before.tracks[parentId!].childTrackIds}]);const after=(await projects.getBranch(id))!;expectMoved(before,after);for(const key of retainedKeys)expect(main()[key],key).toEqual(beforeMain[key]);expect(main().tracks).toEqual(beforeMain.tracks);expect(main().trackOrder).toEqual(beforeMain.trackOrder);expect(main().sends).toEqual(beforeMain.sends);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls+1);
const newSnapshot=main().variants[id].snapshotAssetId,bytes=await snapshotBytes();(projects as unknown as{branches:Map<string,unknown>}).branches.delete(id);expectMoved(before,(await projects.getBranch(id))!);expect((await projects.undo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect((await projects.getBranch(id))!.tracks).toEqual(before.tracks);expect((await projects.getBranch(id))!.trackOrder).toEqual(before.trackOrder);expect((await projects.redo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);expectMoved(before,(await projects.getBranch(id))!);expect(await snapshotBytes()).toEqual(bytes);
  });

  it("moves a complete captured audio track into a folder",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind="audio";});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("moves a complete captured instrument track into a folder",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind="instrument";});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("moves a complete captured midi track into a folder",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind="midi";});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("moves a complete captured aux track into a folder",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind="aux";});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("moves a complete captured folder track into a folder",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind="folder";});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("moves a nested track to explicit literal null Top level with full captured root append order",async()=>{
changeStoredMain(p=>{nested(p);});parentId=null;const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,null),before=(await projects.getBranch(id))!,producer=producerFunction(),value=producer(capture,h.project,h.variant);expect(value.expectedParent).toBeNull();expect(capture.parent).toBeNull();const spy=vi.spyOn(projects as unknown as {applyBranchUnlocked(...args:unknown[]):Promise<unknown>},'applyBranchUnlocked');expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const tx=spy.mock.calls[0][1] as ProjectTransaction;expect(tx.operations).toEqual([{kind:'track.move',trackId:sourceId,parentId:undefined,index:before.trackOrder.length,expectedRevision:before.tracks[sourceId].revision,expectedDestinationOrder:before.trackOrder}]);expectMoved(before,(await projects.getBranch(id))!);expect((await projects.getBranch(id))!.trackOrder.at(-1)).toBe(sourceId);
  });

  it("moves a complete folder subtree and preserves every child track",async()=>{
changeStoredMain(p=>{const track=p.tracks[sourceId];track.kind='folder';track.childTrackIds=[newSourceId];p.tracks[newSourceId].parentId=sourceId;p.trackOrder=p.trackOrder.filter(id=>id!==newSourceId);});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expectMoved(before,after);expect(after.tracks[newSourceId]).toEqual(before.tracks[newSourceId]);
  });

  it("moves between full nested folders without reordering remaining old or new siblings",async()=>{
changeStoredMain(p=>{const old=createTrack('folder','Old parent','#123456',HUMAN_ACTOR),outer=createTrack('folder','Outer parent','#000000',HUMAN_ACTOR);p.tracks[old.id]=old;p.tracks[outer.id]=outer;nested(p,old.id);outer.childTrackIds=[parentId!];p.tracks[parentId!].parentId=outer.id;p.trackOrder=p.trackOrder.filter(id=>id!==parentId);p.trackOrder.push(old.id,outer.id);});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("refuses Master-source parent move without durable or graph effects",async()=>{
changeStoredMain(p=>{sourceId=Object.values(p.tracks).find(row=>row.kind==='master')!.id;});const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,parentId)).toThrow();await refuse(value,id);
  });

  it("refuses self parent move without durable or graph effects",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind='folder';parentId=sourceId;});const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,parentId)).toThrow();await refuse(value,id);
  });

  it("refuses descendant parent move without durable or graph effects",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind='folder';p.tracks[sourceId].childTrackIds=[parentId!];p.tracks[parentId!].parentId=sourceId;p.trackOrder=p.trackOrder.filter(id=>id!==parentId);});const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,parentId)).toThrow();await refuse(value,id);
  });

  it("refuses current-folder parent move without durable or graph effects",async()=>{
changeStoredMain(p=>{nested(p);});const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,parentId)).toThrow();await refuse(value,id);
  });

  it("refuses current-root parent move without durable or graph effects",async()=>{
changeStoredMain(()=>{parentId=null;});const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,parentId)).toThrow();await refuse(value,id);
  });

  it("refuses audio-parent parent move without durable or graph effects",async()=>{
changeStoredMain(p=>{p.tracks[parentId!].kind='audio';});const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,parentId)).toThrow();await refuse(value,id);
  });

  it("refuses aux-parent parent move without durable or graph effects",async()=>{
changeStoredMain(p=>{p.tracks[parentId!].kind='aux';});const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,parentId)).toThrow();await refuse(value,id);
  });

  it("refuses Master-parent parent move without durable or graph effects",async()=>{
changeStoredMain(p=>{parentId=Object.values(p.tracks).find(row=>row.kind==='master')!.id;});const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction();expect(()=>capture(h.review,h.project,h.variant,sourceId,parentId)).toThrow();await refuse(value,id);
  });

  it('rejects every caller-only authority key before effects', async () => {
    const id = await prepared();
    const extras = {
      trackId: 'forged', parentId: 'forged', index: 'forged',
      expectedDestinationOrder: 'forged', destinationOrder: 'forged', trackOrder: 'forged',
      childTrackIds: 'forged', kind: 'forged', armed: 'forged',
      frozen: 'forged', collapsed: 'forged', routing: 'forged',
      operations: 'forged', actor: 'forged', track: 'forged',
      parent: 'forged',
    };
    const packet = withRejectedAuthority(await request(id), extras);
    await refuse(packet, id);
  });
















  it("requires the exact complete original track id",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedTrack;row.id='missing_original';await refuse(value,id);
  });

  it("requires the exact complete original track name",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedTrack;row.name+=' forged';await refuse(value,id);
  });

  it("requires the exact complete original track revision",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedTrack;row.revision++;await refuse(value,id);
  });

  it("requires the exact complete original track kind",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedTrack;row.kind='midi';await refuse(value,id);
  });

  it("requires the exact complete original track gain",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedTrack;row.gainDb++;await refuse(value,id);
  });

  it("requires the exact complete original track routing",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedTrack;row.routing.monitor='on';await refuse(value,id);
  });

  it("requires the exact complete original track parent",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedTrack;row.parentId=parentId!;await refuse(value,id);
  });

  it("requires the exact complete original track children",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedTrack;row.childTrackIds=[newSourceId];await refuse(value,id);
  });

  it("requires the exact complete original folder id",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedParent!;row.id='missing_parent';await refuse(value,id);
  });

  it("requires the exact complete original folder name",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedParent!;row.name+=' forged';await refuse(value,id);
  });

  it("requires the exact complete original folder revision",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedParent!;row.revision++;await refuse(value,id);
  });

  it("requires the exact complete original folder kind",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedParent!;row.kind='aux';await refuse(value,id);
  });

  it("requires the exact complete original folder gain",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedParent!;row.gainDb++;await refuse(value,id);
  });

  it("requires the exact complete original folder routing",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedParent!;row.routing.monitor='on';await refuse(value,id);
  });

  it("requires the exact complete original folder children",async()=>{
const id=await prepared(),value=await request(id),row=value.expectedParent!;row.childTrackIds=[newSourceId];await refuse(value,id);
  });

  it("rejects omitted expectedParent instead of implicit Top level",async()=>{
const id=await prepared(),value=await request(id);await refuse({...value,expectedParent:undefined},id);
  });

  it("rejects string expectedParent instead of implicit Top level",async()=>{
const id=await prepared(),value=await request(id);await refuse({...value,expectedParent:'folder'},id);
  });

  it("rejects Boolean expectedParent instead of implicit Top level",async()=>{
const id=await prepared(),value=await request(id);await refuse({...value,expectedParent:false},id);
  });

  it("rejects array expectedParent instead of implicit Top level",async()=>{
const id=await prepared(),value=await request(id);await refuse({...value,expectedParent:[]},id);
  });

  it("rejects empty-object expectedParent instead of implicit Top level",async()=>{
const id=await prepared(),value=await request(id);await refuse({...value,expectedParent:{}},id);
  });

  it("refuses malformed full parent context missing",async()=>{
const id=await prepared(),value=await request(id);delete (value as unknown as {expectedTrackParentEdit?:unknown}).expectedTrackParentEdit;await refuse(value,id);
  });

  it("refuses malformed full parent context count",async()=>{
const id=await prepared(),value=await request(id),ctx=value.expectedTrackParentEdit;Object.assign(ctx,{count:5});await refuse(value,id);
  });

  it("refuses malformed full parent context extra",async()=>{
const id=await prepared(),value=await request(id),ctx=value.expectedTrackParentEdit;Object.assign(ctx,{operations:[]});await refuse(value,id);
  });

  it("refuses malformed full parent context identity",async()=>{
const id=await prepared(),value=await request(id),ctx=value.expectedTrackParentEdit;ctx.tracks[sourceId].id='dictionary_mismatch';await refuse(value,id);
  });

  it("refuses malformed full parent context order",async()=>{
const id=await prepared(),value=await request(id),ctx=value.expectedTrackParentEdit;ctx.trackOrder.push(sourceId);await refuse(value,id);
  });

  it("refuses malformed full parent context hierarchy",async()=>{
const id=await prepared(),value=await request(id),ctx=value.expectedTrackParentEdit;ctx.tracks[sourceId].parentId=parentId!;await refuse(value,id);
  });

  it("refuses malformed full parent context flag",async()=>{
const id=await prepared(),value=await request(id),ctx=value.expectedTrackParentEdit;Object.assign(ctx.tracks[sourceId],{collapsed:'true'});await refuse(value,id);
  });

  it("refuses malformed full parent context parent",async()=>{
const id=await prepared(),value=await request(id),ctx=value.expectedTrackParentEdit;delete ctx.tracks[parentId!];await refuse(value,id);
  });

  it("withholds changed detached parent capture track",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),producer=producerFunction();capture.track.gainDb++;expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("withholds changed detached parent capture parent",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),producer=producerFunction();capture.parent!.name+=' forged';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("withholds changed detached parent capture context",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),producer=producerFunction();capture.context.tracks[parentId!].name+=' forged';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("withholds changed detached parent capture review",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),producer=producerFunction();capture.review.comparison.variantSendCreationContext!.trackOrder.reverse();expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("withholds changed detached parent capture hash",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),producer=producerFunction();capture.review.comparison.comparisonCapture!.stateSha256='a'.repeat(64);await refuse(producer(capture,h.project,h.variant),id);
  });

  it("withholds changed detached parent capture frames",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),producer=producerFunction();capture.review.expectedProject.revision++;expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("withholds changed detached parent capture projectName",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),producer=producerFunction();capture.projectName+=' forged';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("withholds changed detached parent capture variantName",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),producer=producerFunction();capture.variantName+=' forged';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("withholds parent capture across changed project-id owner",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),producer=producerFunction(),p=structuredClone(h.project),variant=structuredClone(h.variant);p.id='other_project';expect(()=>producer(capture,p,variant)).toThrow();
  });

  it("withholds parent capture across changed project-creation owner",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),producer=producerFunction(),p=structuredClone(h.project),variant=structuredClone(h.variant);p.createdAt='2026-10-15T10:00:00.000Z';expect(()=>producer(capture,p,variant)).toThrow();
  });

  it("withholds parent capture across changed variant-id owner",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),producer=producerFunction(),p=structuredClone(h.project),variant=structuredClone(h.variant);variant.id='other_variant';expect(()=>producer(capture,p,variant)).toThrow();
  });

  it("withholds parent capture across changed variant-creation owner",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),producer=producerFunction(),p=structuredClone(h.project),variant=structuredClone(h.variant);variant.createdAt='2026-10-15T10:00:00.000Z';expect(()=>producer(capture,p,variant)).toThrow();
  });

  it("refuses current complete track drift after parent comparison",async()=>{
const id=await prepared(),value=await request(id);drift(id,"track");await refuse(value,id);
  });

  it("refuses current complete parent drift after parent comparison",async()=>{
const id=await prepared(),value=await request(id);drift(id,"parent");await refuse(value,id);
  });

  it("refuses current complete device drift after parent comparison",async()=>{
const id=await prepared(),value=await request(id);drift(id,"device");await refuse(value,id);
  });

  it("refuses current complete order drift after parent comparison",async()=>{
const id=await prepared(),value=await request(id);drift(id,"order");await refuse(value,id);
  });

  it("refuses current complete sends drift after parent comparison",async()=>{
const id=await prepared(),value=await request(id);drift(id,"sends");await refuse(value,id);
  });

  it("refuses current complete peer drift after parent comparison",async()=>{
const id=await prepared(),value=await request(id);drift(id,"peer");await refuse(value,id);
  });




  it("refuses queued parent drift at parent admission",async()=>{
const id=await prepared(),value=await request(id),beforeMain=structuredClone(main()),beforeBytes=await snapshotBytes(),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,prepareCount=audio.prepareProject.mock.calls.length,queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,"parent");});const pending=projects.manageHumanVariants(value);await Promise.resolve();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.tracks[sourceId].parentId).toBeUndefined();expect(main()).toEqual(beforeMain);expect(writes.mock.calls).toHaveLength(writeCount);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount);expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount);expect(await snapshotBytes()).toEqual(beforeBytes);
  });

  it("refuses queued order drift at parent admission",async()=>{
const id=await prepared(),value=await request(id),beforeMain=structuredClone(main()),beforeBytes=await snapshotBytes(),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,prepareCount=audio.prepareProject.mock.calls.length,queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,"order");});const pending=projects.manageHumanVariants(value);await Promise.resolve();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.tracks[sourceId].parentId).toBeUndefined();expect(main()).toEqual(beforeMain);expect(writes.mock.calls).toHaveLength(writeCount);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount);expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount);expect(await snapshotBytes()).toEqual(beforeBytes);
  });

  it("refuses queued peer drift at parent admission",async()=>{
const id=await prepared(),value=await request(id),beforeMain=structuredClone(main()),beforeBytes=await snapshotBytes(),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,prepareCount=audio.prepareProject.mock.calls.length,queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,"peer");});const pending=projects.manageHumanVariants(value);await Promise.resolve();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.tracks[sourceId].parentId).toBeUndefined();expect(main()).toEqual(beforeMain);expect(writes.mock.calls).toHaveLength(writeCount);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount);expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount);expect(await snapshotBytes()).toEqual(beforeBytes);
  });

  it("preserves late parent snapshot parent drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;
const change=()=>{drift(id,"parent");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectMoved(before,candidate);
  });



  it("preserves late parent graph parent drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;
const change=()=>{drift(id,"parent");};audio.prepareProject.mockImplementationOnce(async()=>{change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectMoved(before,candidate);
  });



  it("allows only one simultaneous captured parent move commit",async()=>{
const id=await prepared(),value=await request(id),results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision+1);
  });

  it("captures all123 complete track originals and retains every peer hierarchy row",async()=>{
changeStoredMain(p=>{for(let i=0;i<118;i++){const row=createTrack('audio','Recorded peer '+i,'#123456',HUMAN_ACTOR);p.tracks[row.id]=row;p.trackOrder.push(row.id);}});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),before=(await projects.getBranch(id))!;expect(Object.keys(capture.context.tracks)).toHaveLength(123);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("uses captured branch folder originals when Main differs",async()=>{
const id=await prepared();changeStoredMain(p=>{p.tracks[sourceId].name+=' Main';p.tracks[parentId!].name+=' Main';});const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,parentId),before=(await projects.getBranch(id))!;expect(capture.track.name).not.toBe(h.project.tracks[sourceId].name);expect(capture.parent!.name).not.toBe(h.project.tracks[parentId!].name);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);expect(main().tracks).toEqual(h.project.tracks);
  });

  it("preserves armed frozen collapse monitor input and MIDI references during parent move",async()=>{
changeStoredMain(p=>{const row=p.tracks[sourceId];row.armed=true;row.frozen=true;row.collapsed=true;row.routing={...row.routing,inputDeviceId:'Recorded input <img src=x> &🙂',inputChannels:[0,7,0],midiInputDeviceId:'Recorded MIDI input',midiOutputDeviceId:'Recorded MIDI output',monitor:'on'};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

});
