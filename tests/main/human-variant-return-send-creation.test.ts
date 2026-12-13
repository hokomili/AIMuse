import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedKeys } from '../fixtures/variant-request';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { validateProjectIntegrity, createProject, entityBase, HUMAN_ACTOR, createTrack, type AIMuseProject, type Send } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type ReturnSendRequest = Extract<common.HumanVariantRequest, { action: 'add-return-send' }>;
type Context = Pick<AIMuseProject,'tracks'|'trackOrder'|'devices'|'sends'|'sidechains'>;
const originalAtomicWrite = persistence.atomicWriteFile;
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','clips','takeLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant return and send creation', () => {
  let root: string, serial = 0, projectId: string, targetId: string, peerId: string, sourceId: string, destinationId: string, sourceFile: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_RETURN_SEND_CREATION_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T09:20:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-return-send-')); await mkdir(root, { recursive: true });
    sourceFile = join(root, 'retained-synthetic-source.dat'); await writeFile(sourceFile, Uint8Array.from([0,1,2,255]));
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]);
    state = projects as unknown as typeof state; const project = createProject('song'); project.name = 'Main send project'; project.lyrics = 'Literal Main text <img src=x> &🙂\n';
    const source=project.tracks[project.trackOrder[0]],bus=createTrack('aux','Return <img src=x> &🙂','#abcdef',HUMAN_ACTOR);source.kind='audio';project.tracks[bus.id]=bus;project.trackOrder.push(bus.id);
    const target: Send={...entityBase('send',HUMAN_ACTOR),sourceTrackId:source.id,destinationTrackId:bus.id,gainDb:-6,preFader:false,enabled:false},peer:Send={...structuredClone(target),...entityBase('send',HUMAN_ACTOR),gainDb:-12.123456789,preFader:true,enabled:false};
    const available=createTrack('aux','Unused return','#123456',HUMAN_ACTOR);project.tracks[available.id]=available;project.trackOrder.push(available.id);sourceId=source.id;destinationId=available.id;
    targetId=target.id;peerId=peer.id;project.sends={[targetId]:target,[peerId]:peer};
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
  function originals(project:AIMuseProject):Context { return structuredClone({tracks:project.tracks,trackOrder:project.trackOrder,devices:project.devices,sends:project.sends,sidechains:project.sidechains}); }
  async function request(id:string):Promise<ReturnSendRequest> {
    const comparison=await compare(id),context=originals((await projects.getBranch(id))!);
    return {action:'add-return-send',...frame(id),expectedComparison:comparison.comparisonCapture,expectedReturnSendCreation:context,expectedSource:structuredClone(context.tracks[sourceId])};
  }
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){const fn=model.captureVariantReturnSendCreationDraft;expect(typeof fn).toBe('function');return fn;}
  function producerFunction(){const fn=model.variantReturnSendCreationRequest;expect(typeof fn).toBe('function');return fn;}
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(main()); change(project); state.projects.set(projectId, project); }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }



  it('[585 baseline] admits only the whole routing and source packet',async()=>{
    const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedReturnSendCreation','expectedSource'].sort());
  });
  it('[585 baseline] captures detached source Master routing and fixed defaults',async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=structuredClone(capture),value=producerFunction()(capture,h.project,h.variant);
    expect(value).toEqual(await request(id));expect(capture.context).toEqual(originals((await projects.getBranch(id))!));expect(capture.source).toEqual(capture.context.tracks[sourceId]);expect(capture.defaults).toMatchObject({name:'Return 3',color:'#4f8cff',master:{kind:'master'}});expect(capture.review.observedProject).toBe(h.project);
    value.expectedReturnSendCreation.tracks[sourceId].gainDb++;value.expectedSource.name+=' mutated';expect(capture).toEqual(before);
  });
  it('[585 baseline] atomically adds one empty HUMAN aux and one default send with history and Main retained',async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),oldSnapshot=main().variants[id].snapshotAssetId;
    expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!,ids=Object.keys(after.tracks).filter(id=>!before.tracks[id]),sendIds=Object.keys(after.sends).filter(id=>!before.sends[id]);expect(ids).toHaveLength(1);expect(sendIds).toHaveLength(1);
    const master=Object.values(before.tracks).find(t=>t.kind==='master')!,track=after.tracks[ids[0]],send=after.sends[sendIds[0]],expected=createTrack('aux','Return 3','#4f8cff',HUMAN_ACTOR);expected.id=track.id;expected.routing.outputTrackId=master.id;
    expect(track).toEqual(expected);expect(send).toEqual({...entityBase('send',HUMAN_ACTOR),id:send.id,sourceTrackId:sourceId,destinationTrackId:track.id,gainDb:-12,preFader:false,enabled:true});expect(after.trackOrder).toEqual([...before.trackOrder,track.id]);
    for(const[id,row]of Object.entries(before.tracks))expect(after.tracks[id]).toEqual(row);for(const[id,row]of Object.entries(before.sends))expect(after.sends[id]).toEqual(row);
    for(const key of retainedKeys){expect(after[key],key).toEqual(before[key]);expect(main()[key],key).toEqual(beforeMain[key]);}expect(main().tracks).toEqual(beforeMain.tracks);expect(main().trackOrder).toEqual(beforeMain.trackOrder);expect(main().sends).toEqual(beforeMain.sends);expect(after.assets).toEqual(before.assets);
    const newSnapshot=main().variants[id].snapshotAssetId,bytes=await snapshotBytes();(projects as unknown as{branches:Map<string,unknown>}).branches.delete(id);expect((await projects.getBranch(id))!.tracks).toEqual(after.tracks);
    expect((await projects.undo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);const undone=(await projects.getBranch(id))!;expect(undone.tracks).toEqual(before.tracks);expect(undone.trackOrder).toEqual(before.trackOrder);expect(undone.sends).toEqual(before.sends);
    expect((await projects.redo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);const redone=(await projects.getBranch(id))!;expect(redone.tracks).toEqual(after.tracks);expect(redone.trackOrder).toEqual(after.trackOrder);expect(redone.sends).toEqual(after.sends);expect(await snapshotBytes()).toEqual(bytes);
  });


  it.each(['audio','instrument','midi','aux']as const)('adds a fresh return from captured %s source',async kind=>{
    changeStoredMain(p=>{p.tracks[sourceId].kind=kind;});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});
    const after=(await projects.getBranch(id))!,send=Object.values(after.sends).find(s=>s.destinationTrackId!==main().sends[targetId].destinationTrackId&&s.id!==peerId)!;expect(send).toMatchObject({sourceTrackId:sourceId,gainDb:-12,enabled:true,preFader:false});expect(after.tracks[send.destinationTrackId].kind).toBe('aux');
  });
  it.each(['folder','master']as const)('refuses captured %s source before effects',async kind=>{
    changeStoredMain(p=>{if(kind==='master')sourceId=Object.values(p.tracks).find(t=>t.kind==='master')!.id;else p.tracks[sourceId].kind=kind;});const id=await prepared(),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId)).toThrow();await refuse(await request(id),id);
  });


  it('rejects every undeclared request key before effects', async () => {
    const id = await prepared();
    const packet = withRejectedKeys(await request(id), {
      actor: 'forged', operations: [], track: 'forged', send: 'forged', trackId: 'forged', sendId: 'forged',
      parentId: 'forged', index: 'forged', name: 'forged', color: 'forged', gainDb: 'forged', preFader: 'forged',
      enabled: 'forged', destinationTrackId: 'forged', defaults: 'forged', provider: 'forged',
    });
    await refuse(packet, id);
  });


  for(const field of['id','createdAt','createdBy','revision','updatedAt','updatedBy','name','kind','routing']as const)it('refuses forged full source '+field,async()=>{
    const id=await prepared(),value=await request(id),row=value.expectedSource;
    if(field==='id')row.id+='forged';else if(field==='createdAt'||field==='updatedAt')row[field]='2000-01-01T00:00:00.000Z';else if(field==='createdBy'||field==='updatedBy')row[field]='forged';else if(field==='revision')row.revision++;else if(field==='name')row.name+='forged';else if(field==='kind')row.kind='folder';else row.routing.outputTrackId='forged';await refuse(value,id);
  });


  it.each(['missing','extra','map-key','track-order','missing-master','missing-device','missing-peer']as const)('withholds malformed full routing %s',async mode=>{
    const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)},ctx=review.comparison.variantSendCreationContext!;
    if(mode==='missing')delete review.comparison.variantSendCreationContext;else if(mode==='extra')Object.assign(ctx,{operations:[]});else if(mode==='map-key')ctx.tracks[sourceId].id+='forged';else if(mode==='track-order')ctx.trackOrder.push(sourceId);else if(mode==='missing-master')delete ctx.tracks[Object.values(ctx.tracks).find(t=>t.kind==='master')!.id];else if(mode==='missing-device')ctx.tracks[sourceId].deviceIds.push('missing');else delete ctx.tracks[ctx.sends[peerId].destinationTrackId];
    expect(()=>captureFunction()(review,h.project,h.variant,sourceId)).toThrow();
  });


  it.each(['context','source','defaults-name','defaults-color','defaults-master','projectName','variantName','private-frame']as const)('refuses altered compound capture %s with actual producer',async mode=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),source:structuredClone(capture.source),defaults:structuredClone(capture.defaults),review:{...capture.review,comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();
    if(mode==='context')forged.context.sends[peerId].preFader=!forged.context.sends[peerId].preFader;else if(mode==='source')forged.source.gainDb++;else if(mode==='defaults-name')forged.defaults.name+=' forged';else if(mode==='defaults-color')forged.defaults.color='#000000';else if(mode==='defaults-master')forged.defaults.master.gainDb++;else if(mode==='projectName')forged.projectName+=' forged';else if(mode==='variantName')forged.variantName+=' forged';else Object.assign(forged.review.comparison.comparisonCapture,{operations:[]});
    expect(()=>producer(forged,h.project,h.variant)).toThrow();expect(capture).toEqual(before);
  });
  it.each(['object','revision','creation','status']as const)('refuses stale pure compound owner %s',async mode=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),variant={...h.variant};if(mode==='revision')variant.revision++;else if(mode==='creation')variant.createdAt='2000-01-01T00:00:00.000Z';else if(mode==='status')variant.status='discarded';expect(()=>producer(capture,mode==='object'?structuredClone(h.project):h.project,variant)).toThrow(/Compare/);
  });


  function drift(id:string,mode:'source'|'master'|'order'|'aux-count'|'peer'){
    const cached=privateBranch(id),changed=structuredClone(cached.current);if(mode==='source')changed.tracks[sourceId].gainDb++;else if(mode==='master')Object.values(changed.tracks).find(t=>t.kind==='master')!.gainDb++;else if(mode==='order')changed.trackOrder.reverse();else if(mode==='aux-count'){const track=createTrack('aux','Peer return','#000000',HUMAN_ACTOR);changed.tracks[track.id]=track;changed.trackOrder.push(track.id);}else changed.sends[peerId].preFader=!changed.sends[peerId].preFader;cached.current=changed;
  }
  it.each(['source','master','order','aux-count','peer','Main','hash','creation','discard']as const)('refuses current compound drift %s without effects',async mode=>{
    const id=await prepared(),value=await request(id);if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' drift';});else if(mode==='hash')value.expectedComparison.stateSha256='a'.repeat(64);else if(mode==='creation')value.expectedVariant.createdAt='2000-01-01T00:00:00.000Z';else if(mode==='discard')await projects.manageHumanVariants({action:'discard',...frame(id)});else drift(id,mode);await refuse(value,id);
  });
  it.each(['source','order','Main']as const)('rechecks queued compound %s drift before effects',async mode=>{
    const id=await prepared(),value=await request(id),gate=projects as unknown as{mutateProject:<T>(key:string,action:()=>Promise<T>)=>Promise<T>};let release!:()=>void,entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),held=gate.mutateProject('branch:'+id,async()=>{entered();await new Promise<void>(resolve=>{release=resolve;});});await started;const pending=projects.manageHumanVariants(value);if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' queued';});else drift(id,mode);
    const before=(await projects.getBranch(id))!,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(await projects.getBranch(id)).toEqual(before);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });


  for (const [stage, mode] of [['candidate', 'source'], ['graph', 'order'], ['candidate', 'Main']] as const) it('preserves late compound '+stage+' '+mode+' drift and whole attempted pair',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;
    const change=()=>{if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' late';});else drift(id,mode);};if(stage==='candidate')writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});else audio.prepareProject.mockImplementationOnce(async()=>{change();});
    expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+(stage==='graph'?1:0));
    const after=(await projects.getBranch(id))!;expect(Object.keys(after.tracks)).toEqual(Object.keys(before.tracks));expect(after.sends).toEqual(before.sends);
    const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),trackIds=Object.keys(candidate.tracks).filter(key=>!before.tracks[key]),sendIds=Object.keys(candidate.sends).filter(key=>!before.sends[key]);expect(trackIds).toHaveLength(1);expect(sendIds).toHaveLength(1);expect(candidate.sends[sendIds[0]]).toMatchObject({sourceTrackId:sourceId,destinationTrackId:trackIds[0],gainDb:-12,enabled:true,preFader:false});expect(candidate.tracks[trackIds[0]]).toMatchObject({kind:'aux',name:'Return 3',routing:{outputTrackId:Object.values(before.tracks).find(t=>t.kind==='master')!.id}});
  });


  it('allows one simultaneous captured compound commit with no partial pair',async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);const after=(await projects.getBranch(id))!;expect(Object.keys(after.tracks)).toHaveLength(Object.keys(before.tracks).length+1);expect(Object.keys(after.sends)).toHaveLength(Object.keys(before.sends).length+1);
  });
  it('retains all123 complete old send records around the new pair',async()=>{
    changeStoredMain(p=>{for(let i=0;i<121;i++){const row={...p.sends[targetId],...entityBase('send',HUMAN_ACTOR)};p.sends[row.id]=row;}});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=(await projects.getBranch(id))!;expect(Object.keys(capture.context.sends)).toHaveLength(123);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;for(const[sendId,row]of Object.entries(before.sends))expect(after.sends[sendId]).toEqual(row);
  });
  it('uses captured branch source Master and naming count when Main differs',async()=>{
    const id=await prepared();changeStoredMain(p=>{p.tracks[sourceId].kind='folder';p.tracks[destinationId].name='Different Main';});const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId);expect(capture.source.kind).toBe('audio');expect(capture.defaults.name).toBe('Return 3');expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(main().tracks).toEqual(h.project.tracks);
  });


  for(let count=0;count<7;count++)it('uses fixed Main root palette offset '+count,async()=>{
    changeStoredMain(p=>{for(let i=0;i<count;i++){const track=createTrack('audio','Peer '+i,'#000000',HUMAN_ACTOR);p.tracks[track.id]=track;p.trackOrder.push(track.id);}});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),colors=['#8b5cf6','#18b6a4','#ef6f91','#f59e0b','#4f8cff','#c084fc','#66c27c'];expect(capture.defaults.color).toBe(colors[(4+count)%7]);expect(capture.defaults.name).toBe('Return 3');expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});
  });
  it('accepts a complete recorded nested source while creating a root aux',async()=>{
    changeStoredMain(p=>{const folder=createTrack('folder','Recorded group','#000000',HUMAN_ACTOR);folder.childTrackIds=[sourceId];p.tracks[sourceId].parentId=folder.id;p.tracks[folder.id]=folder;p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);p.trackOrder.push(folder.id);});const id=await prepared(),before=(await projects.getBranch(id))!,h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId);expect(capture.source.parentId).toBeDefined();expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!,newId=Object.keys(after.tracks).find(key=>!before.tracks[key])!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual([...before.trackOrder,newId]);expect(after.tracks[newId].parentId).toBeUndefined();
  });
});
