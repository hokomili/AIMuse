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

type SendCreationRequest = Extract<common.HumanVariantRequest, { action: 'add-send' }>;
type Context = Pick<AIMuseProject,'tracks'|'trackOrder'|'devices'|'sends'|'sidechains'>;
const originalAtomicWrite = persistence.atomicWriteFile;
const retainedKeys = ['name','lyrics','settings','tracks','trackOrder','devices','automationLanes','clips','takeLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant send creation', () => {
  let root: string, serial = 0, projectId: string, targetId: string, peerId: string, sourceId: string, destinationId: string, sourceFile: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_SEND_CREATION_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T09:20:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-send-creation-')); await mkdir(root, { recursive: true });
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
  async function request(id:string):Promise<SendCreationRequest> {
    const comparison=await compare(id),context=originals((await projects.getBranch(id))!);
    return {action:'add-send',...frame(id),expectedComparison:comparison.comparisonCapture,expectedSendCreation:context,expectedSource:structuredClone(context.tracks[sourceId]),expectedDestination:structuredClone(context.tracks[destinationId])};
  }
  async function local(id:string) {const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){const fn=(model as unknown as Record<string,unknown>).captureVariantSendCreationDraft;expect(typeof fn).toBe('function');return fn as typeof model.captureVariantSendCreationDraft;}
  function producerFunction(){const fn=(model as unknown as Record<string,unknown>).variantSendCreationRequest;expect(typeof fn).toBe('function');return fn as typeof model.variantSendCreationRequest;}
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(main()); change(project); state.projects.set(projectId, project); }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }


  it('[581 baseline] admits only the captured endpoint creation packet',async()=>{
    const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedSendCreation','expectedSource','expectedDestination'].sort());expect(value.expectedSendCreation).toEqual(originals((await projects.getBranch(id))!));
  });
  it('[581 baseline] captures detached complete routing originals and explicit endpoints',async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,destinationId),before=structuredClone(capture),value=producerFunction()(capture,h.project,h.variant);
    expect(value).toEqual(await request(id));expect(capture.context).toEqual(originals((await projects.getBranch(id))!));expect(capture.source).toEqual(capture.context.tracks[sourceId]);expect(capture.destination).toEqual(capture.context.tracks[destinationId]);
    expect(Object.keys(capture).sort()).toEqual(['review','context','source','destination','projectName','variantName'].sort());expect(capture.review.observedProject).toBe(h.project);
    value.expectedSendCreation.tracks[sourceId].name+=' mutated';value.expectedSource.gainDb=2;value.expectedDestination.name+=' mutated';expect(capture).toEqual(before);
  });
  it('[581 baseline] adds one HUMAN default send with unchanged endpoints peers Main and history',async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),oldSnapshot=main().variants[id].snapshotAssetId;
    expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});
    const after=(await projects.getBranch(id))!,ids=Object.keys(after.sends).filter(id=>!before.sends[id]);expect(ids).toHaveLength(1);const send=after.sends[ids[0]];
    expect(send).toEqual({...entityBase('send',HUMAN_ACTOR),id:ids[0],sourceTrackId:sourceId,destinationTrackId:destinationId,gainDb:-12,preFader:false,enabled:true});
    for(const key of retainedKeys){expect(after[key],key).toEqual(before[key]);expect(main()[key],key).toEqual(beforeMain[key]);}
    expect(after.assets).toEqual(before.assets);for(const[id,row]of Object.entries(before.sends))expect(after.sends[id]).toEqual(row);expect(main().sends).toEqual(beforeMain.sends);
    const newSnapshot=main().variants[id].snapshotAssetId,bytes=await snapshotBytes();(projects as unknown as{branches:Map<string,unknown>}).branches.delete(id);expect((await projects.getBranch(id))!.sends).toEqual(after.sends);
    expect((await projects.undo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect((await projects.getBranch(id))!.sends).toEqual(before.sends);
    expect((await projects.redo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);expect((await projects.getBranch(id))!.sends).toEqual(after.sends);expect(await snapshotBytes()).toEqual(bytes);
  });


  it.each(['audio','instrument','midi','aux']as const)('admits valid source kind %s',async kind=>{
    changeStoredMain(p=>{p.tracks[sourceId].kind=kind;});const id=await prepared(),h=await local(id),captured=captureFunction()(h.review,h.project,h.variant,sourceId,destinationId);
    expect(await projects.manageHumanVariants(producerFunction()(captured,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});
    const added=Object.values((await projects.getBranch(id))!.sends).find(s=>s.destinationTrackId===destinationId)!;expect(added).toMatchObject({sourceTrackId:sourceId,enabled:true,preFader:false,gainDb:-12});
  });


  const unsafe=['source-folder','source-master','destination-folder','destination-audio','destination-master','self','output-feedback','send-feedback','detector-feedback','bypassed-detector-feedback','existing-disabled-route']as const;
  function addDetector(p:AIMuseProject,bypassed=false){
    const device={...entityBase('device',HUMAN_ACTOR),trackId:sourceId,format:'builtin' as const,builtinKind:'compressor' as const,name:'Detector',bypassed,degraded:false,latencySamples:0,parameters:{}};
    p.devices[device.id]=device;p.tracks[sourceId].deviceIds.push(device.id);const route={...entityBase('sidechain',HUMAN_ACTOR),sourceTrackId:destinationId,destinationDeviceId:device.id,busIndex:0,enabled:true};p.sidechains[route.id]=route;
  }
  function makeUnsafe(p:AIMuseProject,mode:typeof unsafe[number]){
    if(mode==='source-folder')p.tracks[sourceId].kind='folder';else if(mode==='source-master')sourceId=Object.values(p.tracks).find(t=>t.kind==='master')!.id;
    else if(mode==='destination-folder')p.tracks[destinationId].kind='folder';else if(mode==='destination-audio')p.tracks[destinationId].kind='audio';else if(mode==='destination-master')destinationId=Object.values(p.tracks).find(t=>t.kind==='master')!.id;
    else if(mode==='self'){p.tracks[sourceId].kind='aux';destinationId=sourceId;}else if(mode==='output-feedback'){p.tracks[sourceId].kind='aux';p.tracks[destinationId].routing.outputTrackId=sourceId;}
    else if(mode==='send-feedback'){p.tracks[sourceId].kind='aux';const send={...entityBase('send',HUMAN_ACTOR),sourceTrackId:destinationId,destinationTrackId:sourceId,gainDb:-12,preFader:false,enabled:true};p.sends[send.id]=send;}
    else if(mode==='existing-disabled-route'){const send={...entityBase('send',HUMAN_ACTOR),sourceTrackId:sourceId,destinationTrackId:destinationId,gainDb:-6,preFader:true,enabled:false};p.sends[send.id]=send;}
    else addDetector(p,mode==='bypassed-detector-feedback');
  }
  it.each(unsafe)('refuses unsafe or used captured endpoints %s before effects',async mode=>{
    changeStoredMain(p=>{makeUnsafe(p,mode);});const id=await prepared(),h=await local(id);
    expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,destinationId)).toThrow();await refuse(await request(id),id);
  });


  it('rejects every undeclared request key before effects', async () => {
    const id = await prepared();
    const packet = withRejectedKeys(await request(id), {
      actor: 'forged', operations: [], send: 'forged', sendId: 'forged', gainDb: 'forged', preFader: 'forged',
      enabled: 'forged', sourceTrackId: 'forged', destinationTrackId: 'forged', routing: 'forged', render: 'forged',
      provider: 'forged',
    });
    await refuse(packet, id);
  });


  for(const endpoint of['expectedSource','expectedDestination']as const)for(const field of['id','createdAt','revision','name','kind','gainDb','routing']as const)it('refuses forged '+endpoint+' '+field,async()=>{
    const id=await prepared(),value=await request(id),row=value[endpoint];
    if(field==='id')row.id+='forged';else if(field==='createdAt')row.createdAt='2000-01-01T00:00:00.000Z';else if(field==='revision')row.revision++;else if(field==='name')row.name+='forged';else if(field==='kind')row.kind='folder';else if(field==='gainDb')row.gainDb++;else row.routing.outputTrackId='forged';
    await refuse(value,id);
  });


  it.each(['missing','extra','map-key','track-order','missing-device','missing-peer','sidechain']as const)('withholds incomplete or malformed creation originals %s',async mode=>{
    const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)},ctx=review.comparison.variantSendCreationContext!;
    if(mode==='missing')delete review.comparison.variantSendCreationContext;else if(mode==='extra')Object.assign(ctx,{operations:[]});else if(mode==='map-key')ctx.tracks[sourceId].id+='forged';else if(mode==='track-order')ctx.trackOrder.push(sourceId);
    else if(mode==='missing-device')ctx.tracks[sourceId].deviceIds.push('missing');else if(mode==='missing-peer')delete ctx.tracks[ctx.sends[peerId].destinationTrackId];else{ctx.sidechains.bad={...entityBase('sidechain',HUMAN_ACTOR),id:'bad',sourceTrackId:sourceId,destinationDeviceId:'missing',busIndex:0,enabled:true};}
    expect(()=>captureFunction()(review,h.project,h.variant,sourceId,destinationId)).toThrow();
  });


  it.each(['context','source','destination','projectName','variantName','private-frame']as const)('refuses altered detached creation capture %s',async mode=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,destinationId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),source:structuredClone(capture.source),destination:structuredClone(capture.destination),review:{...capture.review,comparison:structuredClone(capture.review.comparison)}};
    if(mode==='context')forged.context.sends[peerId].preFader=!forged.context.sends[peerId].preFader;else if(mode==='source')forged.source.name+='forged';else if(mode==='destination')forged.destination.gainDb++;else if(mode==='projectName')forged.projectName+='forged';else if(mode==='variantName')forged.variantName+='forged';else Object.assign(forged.review.comparison.comparisonCapture,{operations:[]});
    expect(()=>producerFunction()(forged,h.project,h.variant)).toThrow();expect(capture).toEqual(before);
  });


  it.each(['object','revision','creation','status']as const)('refuses stale pure owner %s',async mode=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,destinationId),variant={...h.variant};
    if(mode==='revision')variant.revision++;else if(mode==='creation')variant.createdAt='2000-01-01T00:00:00.000Z';else if(mode==='status')variant.status='discarded';expect(()=>producerFunction()(capture,mode==='object'?structuredClone(h.project):h.project,variant)).toThrow();
  });


  it.each(['target','peer','routing','detector','Main','hash','creation','discard']as const)('rejects captured current drift %s before effects',async mode=>{
    const id=await prepared(),value=await request(id);
    if(['target','peer','routing','detector'].includes(mode)){const cached=privateBranch(id),changed=structuredClone(cached.current);if(mode==='target')changed.tracks[destinationId].gainDb++;else if(mode==='peer')changed.sends[peerId].preFader=!changed.sends[peerId].preFader;else if(mode==='routing'){changed.tracks[sourceId].kind='aux';changed.tracks[destinationId].routing.outputTrackId=sourceId;}else addDetector(changed);cached.current=changed;}
    else if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' drift';});else if(mode==='hash')value.expectedComparison.stateSha256='a'.repeat(64);else if(mode==='creation')value.expectedVariant.createdAt='2000-01-01T00:00:00.000Z';else await projects.manageHumanVariants({action:'discard',...frame(id)});await refuse(value,id);
  });


  it.each(['routing','detector','Main']as const)('rejects queued creation drift %s before effects',async mode=>{
    const id=await prepared(),value=await request(id),gate=projects as unknown as{mutateProject:<T>(key:string,action:()=>Promise<T>)=>Promise<T>};let release!:()=>void,entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),held=gate.mutateProject('branch:'+id,async()=>{entered();await new Promise<void>(resolve=>{release=resolve;});});await started;
    const pending=projects.manageHumanVariants(value);
    if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' queued';});else{const cached=privateBranch(id),changed=structuredClone(cached.current);if(mode==='routing'){changed.tracks[sourceId].kind='aux';changed.tracks[destinationId].routing.outputTrackId=sourceId;}else addDetector(changed);cached.current=changed;}
    const before=(await projects.getBranch(id))!,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes();release();await held;
    expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(await projects.getBranch(id)).toEqual(before);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });


  for (const [stage, mode] of [['candidate', 'routing'], ['graph', 'detector'], ['candidate', 'Main']] as const) it('preserves late '+stage+' '+mode+' and the attempted new-send candidate',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;
    const change=()=>{if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' late';});else{const cached=privateBranch(id),changed=structuredClone(cached.current);if(mode==='routing'){changed.tracks[sourceId].kind='aux';changed.tracks[destinationId].routing.outputTrackId=sourceId;}else addDetector(changed);cached.current=changed;}};
    if(stage==='candidate')writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});else audio.prepareProject.mockImplementationOnce(async()=>{change();});
    expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+(stage==='graph'?1:0));expect((await projects.getBranch(id))!.sends).toEqual(before.sends);
    const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),added=Object.values(candidate.sends as Record<string,Send>).filter(s=>!before.sends[s.id]);expect(added).toHaveLength(1);expect(added[0]).toMatchObject({sourceTrackId:sourceId,destinationTrackId:destinationId,gainDb:-12,enabled:true,preFader:false});expect(candidate.sidechains).toEqual(before.sidechains);
  });


  it('allows one simultaneous use and refuses a current duplicate without losing original routes',async()=>{
    const id=await prepared(),value=await request(id),results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);expect(Object.values((await projects.getBranch(id))!.sends).filter(s=>s.sourceTrackId===sourceId&&s.destinationTrackId===destinationId)).toHaveLength(1);await refuse(await request(id),id);
  });
  it('uses original branch endpoints even when Main endpoints differ',async()=>{
    const id=await prepared();changeStoredMain(p=>{p.tracks[sourceId].kind='folder';p.tracks[destinationId].name='Different Main';});const h=await local(id),captured=captureFunction()(h.review,h.project,h.variant,sourceId,destinationId);
    expect(captured.source.kind).toBe('audio');expect(captured.destination.name).toBe('Unused return');expect(await projects.manageHumanVariants(producerFunction()(captured,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(main().sends).toEqual(h.project.sends);
  });
  it('retains full123 recorded peer sends without truncating creation context',async()=>{
    changeStoredMain(p=>{for(let i=0;i<121;i++){const send={...structuredClone(p.sends[targetId]),...entityBase('send',HUMAN_ACTOR)};p.sends[send.id]=send;}});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,destinationId),before=(await projects.getBranch(id))!;
    expect(Object.keys(capture.context.sends)).toHaveLength(123);expect(Object.keys(capture.context.sends)).toEqual(Object.keys(before.sends));expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;for(const[sendId,row]of Object.entries(before.sends))expect(after.sends[sendId]).toEqual(row);
  });

});
