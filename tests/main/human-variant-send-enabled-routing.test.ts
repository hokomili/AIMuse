import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { validateProjectIntegrity, AIMuseProjectSchema, createProject, entityBase, HUMAN_ACTOR, nowIso, createTrack, type AIMuseProject, type Send } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';
import { renderRouting } from '../../src/main/render-routing';
import { availableRoutingDestinations } from '../../src/renderer/routing';

type SendEnabledRequest = Extract<common.HumanVariantRequest, { action: 'edit-send-enabled' }>;
type Context = { sends: Send[] };
const originalAtomicWrite = persistence.atomicWriteFile;
const retainedKeys = ['name','lyrics','settings','tracks','trackOrder','devices','automationLanes','clips','takeLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant send routing eligibility', () => {
  let root: string, serial = 0, projectId: string, targetId: string, peerId: string, sourceFile: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_SEND_ROUTING_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T09:20:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-send-routing-')); await mkdir(root, { recursive: true });
    sourceFile = join(root, 'retained-synthetic-source.dat'); await writeFile(sourceFile, Uint8Array.from([0,1,2,255]));
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]);
    state = projects as unknown as typeof state; const project = createProject('song'); project.name = 'Main send project'; project.lyrics = 'Literal Main text <img src=x> &🙂\n';
    const source=project.tracks[project.trackOrder[0]],bus=createTrack('aux','Return <img src=x> &🙂','#abcdef',HUMAN_ACTOR);source.kind='audio';project.tracks[bus.id]=bus;project.trackOrder.push(bus.id);
    const target: Send={...entityBase('send',HUMAN_ACTOR),sourceTrackId:source.id,destinationTrackId:bus.id,gainDb:-6,preFader:false,enabled:false},peer:Send={...structuredClone(target),...entityBase('send',HUMAN_ACTOR),gainDb:-12.123456789,preFader:true,enabled:false};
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
  function originals(project: AIMuseProject): Context { return { sends: Object.values(project.sends).map(row => AIMuseProjectSchema.shape.sends.valueType.parse(structuredClone(row))) }; }
  async function request(id: string, enabled = true): Promise<SendEnabledRequest> {
    const comparison = await compare(id), context = originals((await projects.getBranch(id))!);
    return { action: 'edit-send-enabled', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedSendEdit: context, expectedSend: structuredClone(context.sends.find(row => row.id === targetId)!), enabled };
  }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(main()); change(project); state.projects.set(projectId, project); }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }

  const sourceTrack = (p:AIMuseProject) => p.tracks[p.sends[targetId].sourceTrackId];
  const returnTrack = (p:AIMuseProject) => p.tracks[p.sends[targetId].destinationTrackId];
  function addTrack(p:AIMuseProject,kind:'aux'|'audio'='aux'){
    const track=createTrack(kind,'Routing peer','#abcdef',HUMAN_ACTOR);p.tracks[track.id]=track;p.trackOrder.push(track.id);return track;
  }
  function addSend(p:AIMuseProject,source:string,destination:string,enabled=true){
    const row:Send={...entityBase('send',HUMAN_ACTOR),sourceTrackId:source,destinationTrackId:destination,gainDb:-12,preFader:true,enabled};p.sends[row.id]=row;return row;
  }
  function addDetector(p:AIMuseProject,source:string,target:string,bypassed=false,enabled=true){
    const device={...entityBase('device',HUMAN_ACTOR),trackId:target,format:'builtin' as const,builtinKind:'compressor' as const,name:'Detector',bypassed,degraded:false,latencySamples:0,parameters:{}};
    p.devices[device.id]=device;p.tracks[target].deviceIds.push(device.id);
    const route={...entityBase('sidechain',HUMAN_ACTOR),sourceTrackId:source,destinationDeviceId:device.id,busIndex:0,enabled};p.sidechains[route.id]=route;return device;
  }
  function routing(p:AIMuseProject){
    const master=Object.values(p.tracks).find(t=>t.kind==='master')!;
    return renderRouting(p,Object.values(p.tracks).filter(t=>t.kind!=='folder'),master);
  }
  const unsafe=[
    {label:'[580 regression] master destination',mutate:(p:AIMuseProject)=>{p.sends[targetId].destinationTrackId=Object.values(p.tracks).find(t=>t.kind==='master')!.id;}},
    {label:'audio destination',mutate:(p:AIMuseProject)=>{returnTrack(p).kind='audio';}},
    {label:'folder destination',mutate:(p:AIMuseProject)=>{returnTrack(p).kind='folder';}},
    {label:'master source',mutate:(p:AIMuseProject)=>{p.sends[targetId].sourceTrackId=Object.values(p.tracks).find(t=>t.kind==='master')!.id;}},
    {label:'folder source',mutate:(p:AIMuseProject)=>{sourceTrack(p).kind='folder';}},
    {label:'[580 regression] self feedback',mutate:(p:AIMuseProject)=>{sourceTrack(p).kind='aux';p.sends[targetId].destinationTrackId=sourceTrack(p).id;}},
    {label:'ordinary output feedback',mutate:(p:AIMuseProject)=>{sourceTrack(p).kind='aux';returnTrack(p).routing.outputTrackId=sourceTrack(p).id;}},
    {label:'enabled send feedback',mutate:(p:AIMuseProject)=>{sourceTrack(p).kind='aux';addSend(p,returnTrack(p).id,sourceTrack(p).id);}},
    {label:'[580 regression] detector feedback',mutate:(p:AIMuseProject)=>{addDetector(p,returnTrack(p).id,sourceTrack(p).id);}},
    {label:'bypassed detector feedback',mutate:(p:AIMuseProject)=>{addDetector(p,returnTrack(p).id,sourceTrack(p).id,true);}},
    {label:'mixed output send detector feedback',mutate:(p:AIMuseProject)=>{const bus=addTrack(p),bus2=addTrack(p);returnTrack(p).routing.outputTrackId=bus.id;addSend(p,bus.id,bus2.id);addDetector(p,bus2.id,sourceTrack(p).id);}}
  ];
  for(const item of unsafe)it('refuses enabling '+item.label+' without effects',async()=>{
    changeStoredMain(item.mutate);const id=await prepared(),before=(await projects.getBranch(id))!;
    expect(()=>routing(before)).not.toThrow();const attempted=structuredClone(before);attempted.sends[targetId].enabled=true;
    if(item.label!=='bypassed detector feedback')expect(()=>routing(attempted)).toThrow();
    if(!['master source','folder source'].includes(item.label))expect(availableRoutingDestinations(before,sourceTrack(before).id).filter(t=>t.kind==='aux').map(t=>t.id)).not.toContain(before.sends[targetId].destinationTrackId);
    await refuse(await request(id),id);
  });
  for(const item of unsafe)it('keeps disable available for '+item.label+' with history',async()=>{
    changeStoredMain(p=>{item.mutate(p);p.sends[targetId].enabled=true;});const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),oldSnapshot=main().variants[id].snapshotAssetId;
    expect(await projects.manageHumanVariants(await request(id,false))).toMatchObject({kind:'edit',result:{status:'committed'}});
    const after=(await projects.getBranch(id))!;
    expect(after.sends).toEqual({...before.sends,[targetId]:{...before.sends[targetId],enabled:false,revision:before.sends[targetId].revision+1,updatedAt:nowIso(),updatedBy:HUMAN_ACTOR.id}});
    for(const key of retainedKeys){expect(after[key],key).toEqual(before[key]);expect(main()[key],key).toEqual(beforeMain[key]);}
    expect(after.assets).toEqual(before.assets);expect(main().sends).toEqual(beforeMain.sends);
    const newSnapshot=main().variants[id].snapshotAssetId;const bytes=await snapshotBytes();
    (projects as unknown as{branches:Map<string,unknown>}).branches.delete(id);expect((await projects.getBranch(id))!.sends).toEqual(after.sends);
    expect((await projects.undo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect((await projects.getBranch(id))!.sends).toEqual(before.sends);
    expect((await projects.redo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);expect((await projects.getBranch(id))!.sends).toEqual(after.sends);expect(await snapshotBytes()).toEqual(bytes);
  });
  it.each(['audio','instrument','midi','aux']as const)('enables valid %s source while retaining all peers and Main',async kind=>{
    changeStoredMain(p=>{sourceTrack(p).kind=kind;});const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main());
    expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});
    const after=(await projects.getBranch(id))!;expect(()=>routing(after)).not.toThrow();
    expect(after.sends).toEqual({...before.sends,[targetId]:{...before.sends[targetId],enabled:true,revision:before.sends[targetId].revision+1,updatedAt:nowIso(),updatedBy:HUMAN_ACTOR.id}});expect(main().sends).toEqual(beforeMain.sends);
    for(const key of retainedKeys){expect(after[key],key).toEqual(before[key]);expect(main()[key],key).toEqual(beforeMain[key]);}
  });
  it.each(['send','detector']as const)('ignores disabled %s feedback edges',async mode=>{
    changeStoredMain(p=>{sourceTrack(p).kind='aux';if(mode==='send')addSend(p,returnTrack(p).id,sourceTrack(p).id,false);else addDetector(p,returnTrack(p).id,sourceTrack(p).id,false,false);});
    const id=await prepared(),before=(await projects.getBranch(id))!;
    expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});
    const after=(await projects.getBranch(id))!;expect(()=>routing(after)).not.toThrow();expect(after.sidechains).toEqual(before.sidechains);
    for(const[id,row]of Object.entries(before.sends))if(id!==targetId)expect(after.sends[id]).toEqual(row);
  });
  it('checks the captured branch when Main has a different unsafe source',async()=>{
    const id=await prepared();changeStoredMain(p=>{sourceTrack(p).kind='folder';});const before=(await projects.getBranch(id))!;
    expect(sourceTrack(before).kind).toBe('audio');expect(sourceTrack(main()).kind).toBe('folder');
    expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.sends[targetId].enabled).toBe(true);expect(main().sends[targetId].enabled).toBe(false);
  });
  it('refuses a branch feedback path when Main is safe',async()=>{
    const id=await prepared(),cached=privateBranch(id),changed=structuredClone(cached.current);addDetector(changed,returnTrack(changed).id,sourceTrack(changed).id);cached.current=changed;
    expect(main().sidechains).toEqual({});await refuse(await request(id),id);
  });
  it.each(['output','detector']as const)('rejects queued %s routing drift before effects',async mode=>{
    const id=await prepared(),value=await request(id),gate=projects as unknown as{mutateProject:<T>(key:string,action:()=>Promise<T>)=>Promise<T>};
    let release!:()=>void,entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),held=gate.mutateProject('branch:'+id,async()=>{entered();await new Promise<void>(resolve=>{release=resolve;});});await started;
    const pending=projects.manageHumanVariants(value),cached=privateBranch(id),changed=structuredClone(cached.current);
    if(mode==='output'){sourceTrack(changed).kind='aux';returnTrack(changed).routing.outputTrackId=sourceTrack(changed).id;}else addDetector(changed,returnTrack(changed).id,sourceTrack(changed).id);cached.current=changed;
    const before=(await projects.getBranch(id))!,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes();release();await held;
    expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(await projects.getBranch(id)).toEqual(before);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });
  for(const stage of['candidate','graph']as const)it('retains late '+stage+' detector drift and the attempted snapshot',async()=>{
    const id=await prepared(),value=await request(id),beforeBranch=(await projects.getBranch(id))!,beforeAssets=structuredClone(main().assets),oldSnapshot=main().variants[id].snapshotAssetId,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;
    const change=()=>{const cached=privateBranch(id),changed=structuredClone(cached.current);addDetector(changed,returnTrack(changed).id,sourceTrack(changed).id);cached.current=changed;};
    if(stage==='candidate')writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});else audio.prepareProject.mockImplementationOnce(async()=>{change();});
    expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});
    expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+(stage==='graph'?1:0));
    const current=(await projects.getBranch(id))!;expect(current.sends).toEqual(beforeBranch.sends);expect(Object.values(current.sidechains)).toHaveLength(1);
    const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expect(candidate.sends[targetId].enabled).toBe(true);expect(candidate.sidechains).toEqual(beforeBranch.sidechains);
  });
});
