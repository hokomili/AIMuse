import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedKeys } from '../fixtures/variant-request';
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

type SidechainEnabledRequest = Extract<common.HumanVariantRequest, { action: 'edit-sidechain-enabled' }>;
const originalAtomicWrite = persistence.atomicWriteFile;
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','clips','takeLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant Compressor key enabled state', () => {
  let root: string, serial = 0, projectId: string, targetId: string, peerId: string, sourceId: string, sourceFile: string, deviceId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_SIDECHAIN_ENABLED_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T09:20:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-sidechain-enabled-')); await mkdir(root, { recursive: true });
    sourceFile = join(root, 'retained-synthetic-source.dat'); await writeFile(sourceFile, Uint8Array.from([0,1,2,255]));
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]);
    state = projects as unknown as typeof state; const project = createProject('song'); project.name = 'Main send project'; project.lyrics = 'Literal Main text <img src=x> &🙂\n';
    const source=project.tracks[project.trackOrder[0]],bus=createTrack('aux','Return <img src=x> &🙂','#abcdef',HUMAN_ACTOR);source.kind='audio';project.tracks[bus.id]=bus;project.trackOrder.push(bus.id);
    const target: Send={...entityBase('send',HUMAN_ACTOR),sourceTrackId:source.id,destinationTrackId:bus.id,gainDb:-6,preFader:false,enabled:false},peer:Send={...structuredClone(target),...entityBase('send',HUMAN_ACTOR),gainDb:-12.123456789,preFader:true,enabled:false};
    const available=createTrack('aux','Unused return','#123456',HUMAN_ACTOR);project.tracks[available.id]=available;project.trackOrder.push(available.id);sourceId=source.id;
    targetId=target.id;peerId=peer.id;project.sends={[targetId]:target,[peerId]:peer};
    const device={...entityBase('device',HUMAN_ACTOR),trackId:bus.id,format:'builtin' as const,builtinKind:'compressor' as const,name:'Recorded key compressor <img src=x> &🙂',bypassed:false,degraded:false,latencySamples:0,parameters:{}};deviceId=device.id;project.devices[device.id]=device;bus.deviceIds=[device.id];
    const route:SidechainRoute={...entityBase('sidechain',HUMAN_ACTOR),sourceTrackId:source.id,destinationDeviceId:device.id,busIndex:0,enabled:false},routePeer:SidechainRoute={...structuredClone(route),...entityBase('sidechain',HUMAN_ACTOR),sourceTrackId:available.id};targetId=route.id;peerId=routePeer.id;project.sidechains={[route.id]:route,[routePeer.id]:routePeer};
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
  async function request(id:string,enabled=true):Promise<SidechainEnabledRequest> {
    const comparison=await compare(id),context=common.buildHumanVariantSendCreationContext((await projects.getBranch(id))!);
    if(!context)throw new Error('Expected complete branch routing originals in this fixture.');
    return {action:'edit-sidechain-enabled',...frame(id),expectedComparison:comparison.comparisonCapture,expectedSidechainEnabledEdit:context,expectedRoute:structuredClone(context.sidechains[targetId]),enabled};
  }
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){const fn=model.captureVariantSidechainEnabledEditDraft;expect(typeof fn).toBe('function');return fn;}
  function producerFunction(){const fn=model.variantSidechainEnabledEditRequest;expect(typeof fn).toBe('function');return fn;}
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(main()); change(project); state.projects.set(projectId, project); }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }




  it('[587 baseline] admits only the complete routing original route and Boolean packet',async()=>{
    const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedSidechainEnabledEdit','expectedRoute','enabled'].sort());
  });
  it('[587 baseline] captures detached Compressor key routing and produces the exact strict request',async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),before=structuredClone(capture),producer=producerFunction(),value=producer(capture,h.project,h.variant,true);
    expect(value).toEqual(await request(id));expect(capture.context).toEqual(common.buildHumanVariantSendCreationContext((await projects.getBranch(id))!));expect(capture.route).toEqual(capture.context.sidechains[targetId]);expect(capture.review.observedProject).toBe(h.project);
    value.expectedSidechainEnabledEdit.tracks[sourceId].gainDb++;value.expectedRoute.busIndex++;expect(capture).toEqual(before);
  });
  it('[587 baseline] changes only enabled with HUMAN history persistence and Main retained',async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),oldSnapshot=main().variants[id].snapshotAssetId,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length;
    expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!,original=before.sidechains[targetId];expect(after.sidechains).toEqual({...before.sidechains,[targetId]:{...original,enabled:true,revision:original.revision+1,updatedAt:new Date().toISOString(),updatedBy:HUMAN_ACTOR.id}});
    expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls+1);for(const key of retainedKeys){if(key!=='sidechains')expect(after[key],key).toEqual(before[key]);expect(main()[key],key).toEqual(beforeMain[key]);}expect(after.tracks).toEqual(before.tracks);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);expect(main().tracks).toEqual(beforeMain.tracks);expect(main().trackOrder).toEqual(beforeMain.trackOrder);expect(main().sends).toEqual(beforeMain.sends);
    const newSnapshot=main().variants[id].snapshotAssetId,bytes=await snapshotBytes();(projects as unknown as{branches:Map<string,unknown>}).branches.delete(id);expect((await projects.getBranch(id))!.sidechains).toEqual(after.sidechains);
    expect((await projects.undo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect((await projects.getBranch(id))!.sidechains).toEqual(before.sidechains);
    expect((await projects.redo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);expect((await projects.getBranch(id))!.sidechains).toEqual(after.sidechains);expect(await snapshotBytes()).toEqual(bytes);
  });
  it.each(['audio','instrument','midi','aux']as const)('enables a captured %s source without changing endpoints',async kind=>{
    changeStoredMain(p=>{p.tracks[sourceId].kind=kind;});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),before=(await projects.getBranch(id))!;expect(common.canEnableHumanVariantSidechain(capture.context,capture.route)).toBe(true);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,true))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.sidechains[targetId]).toMatchObject({...before.sidechains[targetId],enabled:true,revision:before.sidechains[targetId].revision+1});
  });
  it.each([false,true])('refuses unchanged enabled=%s without effects',async enabled=>{
    changeStoredMain(p=>{p.sidechains[targetId].enabled=enabled;});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),producer=producerFunction();expect(()=>producer(capture,h.project,h.variant,enabled)).toThrow(/Change/);await refuse(await request(id,enabled),id);
  });
  it.each([['string','true'],['number',1],['null',null],['undefined',undefined],['array',[]],['object',{}]]as const)('refuses non-Boolean enabled %s in actual producer and strict bridge',async(_label,value)=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),producer=producerFunction();expect(()=>producer(capture,h.project,h.variant,value as boolean)).toThrow(/explicit/);await refuse({...await request(id),enabled:value},id);
  });
  it('rejects every undeclared request key before effects', async () => {
    const id = await prepared();
    const packet = withRejectedKeys(await request(id), {
      actor: 'forged', operations: [], sourceTrackId: 'forged', destinationDeviceId: 'forged', busIndex: 'forged',
      route: 'forged', device: 'forged', projectId: 'forged', expectedRevision: 'forged', provider: 'forged',
    });
    await refuse(packet, id);
  });
  for(const field of['id','revision','createdAt','createdBy','updatedAt','updatedBy','sourceTrackId','destinationDeviceId','busIndex','enabled']as const)it('refuses forged full route '+field,async()=>{
    const id=await prepared(),value=await request(id),row=value.expectedRoute;Object.assign(row,{[field]:field==='revision'||field==='busIndex'?row[field]+1:field==='enabled'?!row.enabled:row[field]+' forged'});await refuse(value,id);
  });
  it.each(['extra','map-key','order','missing-device','membership','missing-source','missing-master']as const)('refuses malformed captured routing %s before producer',async mode=>{
    const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)},ctx=review.comparison.variantSendCreationContext!;
    if(mode==='extra')Object.assign(ctx,{operations:[]});else if(mode==='map-key')ctx.sidechains[targetId].id+=' forged';else if(mode==='order')ctx.trackOrder.push(sourceId);else if(mode==='missing-device')delete ctx.devices[deviceId];else if(mode==='membership')ctx.tracks[ctx.devices[deviceId].trackId].deviceIds=[];else if(mode==='missing-source')delete ctx.tracks[sourceId];else delete ctx.tracks[Object.values(ctx.tracks).find(row=>row.kind==='master')!.id];
    const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,targetId)).toThrow();
  });
  it.each(['context','route','projectName','variantName','private-frame','owner-frame']as const)('refuses altered capture %s with actual producer',async mode=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),route:structuredClone(capture.route),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();
    if(mode==='context')forged.context.sidechains[peerId].busIndex++;else if(mode==='route')forged.route.busIndex++;else if(mode==='projectName')forged.projectName+=' forged';else if(mode==='variantName')forged.variantName+=' forged';else if(mode==='private-frame')Object.assign(forged.review.comparison.comparisonCapture,{operations:[]});else Object.assign(forged.review.expectedProject,{actor:'forged'});
    expect(()=>producer(forged,h.project,h.variant,true)).toThrow();expect(capture).toEqual(before);
  });
  it.each(['object','revision','creation','status']as const)('refuses stale pure owner %s',async mode=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),producer=producerFunction(),variant={...h.variant};if(mode==='revision')variant.revision++;else if(mode==='creation')variant.createdAt='2000-01-01T00:00:00.000Z';else if(mode==='status')variant.status='discarded';expect(()=>producer(capture,mode==='object'?structuredClone(h.project):h.project,variant,true)).toThrow(/Compare/);
  });
  type Unsafe='folder'|'Master'|'self'|'bus'|'other-key'|'output'|'send'|'detector';
  function unsafe(p:AIMuseProject,mode:Unsafe){
    const route=p.sidechains[targetId],owner=p.devices[deviceId].trackId;
    if(mode==='folder')p.tracks[sourceId].kind='folder';else if(mode==='Master')route.sourceTrackId=Object.values(p.tracks).find(row=>row.kind==='master')!.id;else if(mode==='self')route.sourceTrackId=owner;else if(mode==='bus')route.busIndex=1;else if(mode==='other-key')p.sidechains[peerId].enabled=true;else if(mode==='output')p.tracks[owner].routing.outputTrackId=sourceId;else if(mode==='send'){const send=Object.values(p.sends)[0];send.sourceTrackId=owner;send.destinationTrackId=sourceId;send.enabled=true;}else{const device={...structuredClone(p.devices[deviceId]),...entityBase('device',HUMAN_ACTOR),trackId:sourceId};p.devices[device.id]=device;p.tracks[sourceId].deviceIds.push(device.id);p.sidechains[peerId]={...p.sidechains[peerId],sourceTrackId:owner,destinationDeviceId:device.id,enabled:true};}
  }
  for(const mode of['folder','Master','self','bus','other-key','output','send','detector']as const){
    it('refuses unsafe '+mode+' enable with originals retained',async()=>{
      changeStoredMain(p=>unsafe(p,mode));const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),producer=producerFunction();expect(common.canEnableHumanVariantSidechain(capture.context,capture.route)).toBe(false);expect(()=>producer(capture,h.project,h.variant,true)).toThrow(/valid/);await refuse(await request(id),id);
    });
    it('allows repair disable of existing '+mode+' key without rewriting unsafe records',async()=>{
      changeStoredMain(p=>{unsafe(p,mode);p.sidechains[targetId].enabled=true;});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,false))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expect(after.sidechains).toEqual({...before.sidechains,[targetId]:{...before.sidechains[targetId],enabled:false,revision:before.sidechains[targetId].revision+1,updatedBy:HUMAN_ACTOR.id,updatedAt:new Date().toISOString()}});expect(after.tracks).toEqual(before.tracks);expect(after.devices).toEqual(before.devices);expect(after.sends).toEqual(before.sends);
    });
  }
  it('allows a valid key on a bypassed Compressor without changing bypass',async()=>{
    changeStoredMain(p=>{p.devices[deviceId].bypassed=true;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.devices).toEqual(before.devices);
  });
  it('counts a bypassed detector destination in conservative feedback',async()=>{
    changeStoredMain(p=>{unsafe(p,'detector');p.devices[p.sidechains[peerId].destinationDeviceId].bypassed=true;});const id=await prepared();await refuse(await request(id),id);
  });
  function drift(id:string,mode:'route'|'device'|'owner'|'order'|'sends'|'peer'){
    const cached=privateBranch(id),p=structuredClone(cached.current);
    if(mode==='route')p.sidechains[targetId].busIndex++;else if(mode==='device')p.devices[deviceId].bypassed=!p.devices[deviceId].bypassed;else if(mode==='owner')p.tracks[p.devices[deviceId].trackId].gainDb++;else if(mode==='order')p.trackOrder.reverse();else if(mode==='sends')Object.values(p.sends)[0].gainDb++;else p.sidechains[peerId].busIndex++;cached.current=p;
  }
  it.each(['route','device','owner','order','sends','peer','Main','hash','discard']as const)('refuses current routing drift %s before effects',async mode=>{
    const id=await prepared(),value=await request(id);if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' drift';});else if(mode==='hash')value.expectedComparison.stateSha256='a'.repeat(64);else if(mode==='discard')await projects.manageHumanVariants({action:'discard',...frame(id)});else drift(id,mode);await refuse(value,id);
  });
  it.each(['route','device','Main']as const)('rechecks queued %s drift before effects',async mode=>{
    const id=await prepared(),value=await request(id),gate=projects as unknown as{mutateProject:<T>(key:string,action:()=>Promise<T>)=>Promise<T>};let release!:()=>void,entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),held=gate.mutateProject('branch:'+id,async()=>{entered();await new Promise<void>(resolve=>{release=resolve;});});await started;const pending=projects.manageHumanVariants(value);if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' queued';});else drift(id,mode);
    const before=(await projects.getBranch(id))!,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(await projects.getBranch(id)).toEqual(before);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });
  for (const [stage, mode] of [['candidate', 'route'], ['graph', 'peer'], ['candidate', 'Main']] as const) it('preserves late '+stage+' '+mode+' drift and rejects the attempted flag',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;
    const change=()=>{if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' late';});else drift(id,mode);};if(stage==='candidate')writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});else audio.prepareProject.mockImplementationOnce(async()=>{change();});
    expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+(stage==='graph'?1:0));
    const after=(await projects.getBranch(id))!;expect(after.sidechains[targetId].enabled).toBe(before.sidechains[targetId].enabled);expect(after.tracks).toEqual(before.tracks);expect(after.sends).toEqual(before.sends);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expect(candidate.sidechains).toEqual({...before.sidechains,[targetId]:{...before.sidechains[targetId],enabled:true,revision:before.sidechains[targetId].revision+1,updatedBy:HUMAN_ACTOR.id,updatedAt:new Date().toISOString()}});
  });
  it('allows only one simultaneous captured enabled commit',async()=>{
    const id=await prepared(),value=await request(id),results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);expect((await projects.getBranch(id))!.sidechains[targetId].revision).toBe(value.expectedRoute.revision+1);
  });
  it('captures all123 complete key originals and retains every peer',async()=>{
    changeStoredMain(p=>{for(let i=0;i<121;i++){const row={...p.sidechains[peerId],...entityBase('sidechain',HUMAN_ACTOR)};p.sidechains[row.id]=row;}});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),before=(await projects.getBranch(id))!;expect(Object.keys(capture.context.sidechains)).toHaveLength(123);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,true))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;for(const[key,row]of Object.entries(before.sidechains))if(key!==targetId)expect(after.sidechains[key]).toEqual(row);
  });
  it('uses captured branch key eligibility when Main differs',async()=>{
    const id=await prepared();changeStoredMain(p=>{p.tracks[sourceId].kind='folder';p.sidechains[targetId].busIndex=1;});const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId);expect(capture.context.tracks[sourceId].kind).toBe('audio');expect(capture.route.busIndex).toBe(0);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,true))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(main().sidechains[targetId].busIndex).toBe(1);
  });
  it('allows an owned built-in Compressor on the recorded Master',async()=>{
    changeStoredMain(p=>{const device=p.devices[deviceId],master=Object.values(p.tracks).find(row=>row.kind==='master')!;p.tracks[device.trackId].deviceIds=[];device.trackId=master.id;master.deviceIds=[device.id];});const id=await prepared();expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});
  });
  it('retains a nested source and hierarchy while enabling its key',async()=>{
    changeStoredMain(p=>{const folder=createTrack('folder','Recorded group','#000000',HUMAN_ACTOR);folder.childTrackIds=[sourceId];p.tracks[sourceId].parentId=folder.id;p.tracks[folder.id]=folder;p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);p.trackOrder.push(folder.id);});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expect(after.tracks).toEqual(before.tracks);expect(after.trackOrder).toEqual(before.trackOrder);
  });
  it.each(['sampler','plugin','folder']as const)('withholds original %s destination from Compressor enabled capture',async mode=>{
    const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)},ctx=review.comparison.variantSendCreationContext!,device=ctx.devices[deviceId];
    if(mode==='sampler')device.builtinKind='sampler';else if(mode==='plugin'){device.format='clap';delete device.builtinKind;}else ctx.tracks[device.trackId].kind='folder';
    const context=common.HumanVariantSendCreationContextSchema.parse(ctx),capture=captureFunction();expect(common.isHumanVariantSidechainEnabledEditEligible(context,context.sidechains[targetId])).toBe(false);expect(()=>capture(review,h.project,h.variant,targetId)).toThrow(/Compressor/);
  });
});
