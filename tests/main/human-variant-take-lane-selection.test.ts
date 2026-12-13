import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AIMuseProjectSchema, validateProjectIntegrity, createProject, entityBase, HUMAN_ACTOR, createTrack, type AIMuseProject, type ProjectTransaction, type Send, type SidechainRoute, type AudioClip, type TakeLane, type CompSegment, type MediaAsset, type MidiClip } from '@aimuse/core';
import { captureTakeLaneSelection, takeLaneSelection } from '../../src/common/take-lane-selection';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type TakeLaneSelectionRequest = Extract<common.HumanVariantRequest, { action: 'select-take-lane' }>;
const originalAtomicWrite = persistence.atomicWriteFile;
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','clips','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant active take selection', () => {
  let root: string, serial = 0, projectId: string, peerId: string, sourceId: string, newSourceId: string, sourceFile: string, deviceId: string, parentId: string | null, laneIds: string[], clipIds: string[], segmentIds: string[], selectedLaneId: string | null;
  const evidenceRoot = process.env.AIMUSE_VARIANT_TAKE_LANE_SELECTION_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T10:00:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-take-selection-')); await mkdir(root, { recursive: true });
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
    seedComp(project);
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
  const prepared = async () => { validateProjectIntegrity(main()); return (await projects.createBranch(projectId, 'Single active take proposal', HUMAN_ACTOR)).variantId; };
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function snapshotContext(p: AIMuseProject) { return AIMuseProjectSchema.pick({ id:true, createdAt:true, tracks:true, clips:true, takeLanes:true, compSegments:true }).strict().parse({id:p.id,createdAt:p.createdAt,tracks:p.tracks,clips:p.clips,takeLanes:p.takeLanes,compSegments:p.compSegments}); }
  async function request(id:string):Promise<TakeLaneSelectionRequest> {
    const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
    return {action:'select-take-lane',...frame(id),expectedComparison:comparison.comparisonCapture,expectedTakeLaneSelection:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedTakeLane:selectedLaneId===null?null:structuredClone(context.takeLanes[selectedLaneId])};
  }
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){const fn=model.captureVariantTakeLaneSelectionDraft;expect(typeof fn).toBe('function');return fn;}
  function producerFunction(){const fn=model.variantTakeLaneSelectionRequest;expect(typeof fn).toBe('function');return fn;}
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(main()); change(project); state.projects.set(projectId, project); }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }




  function seedComp(p:AIMuseProject) {
    const asset:MediaAsset={...entityBase('asset',HUMAN_ACTOR),kind:'audio',name:'Synthetic recorded audio <img src=x> &🙂',mimeType:'audio/wav',sha256:createHash('sha256').update(Uint8Array.from([0,1,2,255])).digest('hex'),byteLength:4,storage:'linked',externalPath:sourceFile,sampleRate:48000,channels:2,durationSamples:96000,source:'recording'};
    p.assets[asset.id]=asset;
    const a:TakeLane={...entityBase('take',HUMAN_ACTOR),trackId:sourceId,name:'Full active recorded take <img src=x> &🙂',clipIds:[],active:true},b:TakeLane={...entityBase('take',HUMAN_ACTOR),trackId:sourceId,name:'Full inactive recorded take',clipIds:[],active:false};laneIds=[a.id,b.id];selectedLaneId=b.id;p.takeLanes={[a.id]:a,[b.id]:b};
    const makeClip=(takeLaneId?:string):AudioClip=>({...entityBase('clip',HUMAN_ACTOR),trackId:sourceId,kind:'audio',name:'Full literal audio <img src=x> &🙂',color:'#765432',startTick:0,durationTicks:1920,muted:false,gainDb:-4.123456789,fadeIn:{durationTicks:12,curve:'equal-power'},fadeOut:{durationTicks:24,curve:'s-curve'},loopEnabled:false,takeLaneId,assetId:asset.id,sourceStartSample:17,sourceDurationSamples:80000,transposeSemitones:1.125,stretchMode:'stretch',reverse:true,warpMarkers:[]});
    const clips=[makeClip(a.id),makeClip(b.id),makeClip()];clipIds=clips.map(c=>c.id);p.clips=Object.fromEntries(clips.map(c=>[c.id,c]));p.tracks[sourceId].clipIds=[...clipIds];a.clipIds=[clipIds[0]];b.clipIds=[clipIds[1]];
    const first:CompSegment={...entityBase('comp',HUMAN_ACTOR),trackId:sourceId,takeLaneId:a.id,startTick:0,endTick:480},second:CompSegment={...entityBase('comp',HUMAN_ACTOR),trackId:sourceId,takeLaneId:b.id,startTick:960,endTick:1920};segmentIds=[first.id,second.id];p.compSegments={[first.id]:first,[second.id]:second};
  }
  function drift(id:string,mode:'track'|'parent'|'device'|'order'|'sends'|'peer'|'clip'|'lane'|'segment') {
    const cached=privateBranch(id),p=structuredClone(cached.current);
    if(mode==='track')p.tracks[sourceId].gainDb++;else if(mode==='parent')p.tracks[parentId!].name+=' drift';else if(mode==='device')p.devices[deviceId].bypassed=!p.devices[deviceId].bypassed;else if(mode==='order')p.trackOrder.reverse();else if(mode==='sends')Object.values(p.sends)[0].gainDb++;else if(mode==='peer')p.sidechains[peerId].busIndex++;else if(mode==='clip')p.clips[clipIds[0]].name+=' drift';else if(mode==='lane')p.takeLanes[laneIds[0]].name+=' drift';else p.compSegments[segmentIds[0]].endTick--;
    cached.current=p;
  }
  function makeInstrument(p:AIMuseProject) {
    p.tracks[sourceId].kind='instrument';
    for(const clip of Object.values(p.clips).filter(row=>row.trackId===sourceId)) {
      const note={...entityBase('note',HUMAN_ACTOR),startTick:23,durationTicks:47,pitch:61,velocity:0.8123456789,releaseVelocity:0.123456789,channel:3,probability:0.875},control={...entityBase('cc',HUMAN_ACTOR),tick:29,controller:74,value:0.6123456789,channel:3},bend={...entityBase('bend',HUMAN_ACTOR),tick:31,value:-0.3123456789,channel:3};
      const midi:MidiClip={id:clip.id,revision:clip.revision,createdAt:clip.createdAt,updatedAt:clip.updatedAt,createdBy:clip.createdBy,updatedBy:clip.updatedBy,kind:'midi',trackId:clip.trackId,name:clip.name,color:clip.color,startTick:clip.startTick,durationTicks:clip.durationTicks,muted:clip.muted,gainDb:clip.gainDb,fadeIn:structuredClone(clip.fadeIn),fadeOut:structuredClone(clip.fadeOut),loopEnabled:clip.loopEnabled,...(clip.takeLaneId===undefined?{}:{takeLaneId:clip.takeLaneId}),notes:{[note.id]:note},noteOrder:[note.id],controls:{[control.id]:control},controlOrder:[control.id],pitchBends:{[bend.id]:bend},pitchBendOrder:[bend.id]};p.clips[clip.id]=midi;
    }
  }
  function expectedSelected(before:AIMuseProject,laneId=selectedLaneId) {
    const after=structuredClone(before);for(const lane of Object.values(after.takeLanes).filter(row=>row.trackId===sourceId)){const active=lane.id===laneId;if(lane.active!==active){lane.active=active;lane.revision++;lane.updatedAt=new Date().toISOString();lane.updatedBy=HUMAN_ACTOR.id;}}return after;
  }
  function expectSelected(before:AIMuseProject,after:AIMuseProject,laneId=selectedLaneId) {
    const expected=expectedSelected(before,laneId);expect(after.takeLanes).toEqual(expected.takeLanes);expect(after.tracks).toEqual(before.tracks);expect(after.trackOrder).toEqual(before.trackOrder);
    for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
  }

  it("[607 baseline] admits only complete take selection originals and explicit full lane",async()=>{
const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedTakeLaneSelection','expectedTrack','expectedTakeLane'].sort());
  });

  it("[607 baseline] captures detached complete take originals and exact producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedLaneId),before=structuredClone(capture),producer=producerFunction(),value=producer(capture,h.project,h.variant);expect(value).toEqual(await request(id));expect(capture.lane).toEqual(capture.context.takeLanes[selectedLaneId!]);expect(capture.track).toEqual(capture.context.tracks[sourceId]);expect(capture.context).toEqual(h.review.comparison.variantTakeLaneSelectionContext);value.expectedTakeLaneSelection.takeLanes[laneIds[0]].name+=' mutation';value.expectedTakeLane!.name+=' mutation';expect(capture).toEqual(before);
  });

  it("[607 baseline] selects one HUMAN active take with canonical guards history and Main retained",async()=>{
const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),oldSnapshot=main().variants[id].snapshotAssetId,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,spy=vi.spyOn(projects as unknown as {applyBranchUnlocked(...args:unknown[]):Promise<unknown>},'applyBranchUnlocked');expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(spy).toHaveBeenCalledTimes(1);const tx=spy.mock.calls[0][1] as ProjectTransaction;expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.operations).toEqual([takeLaneSelection(captureTakeLaneSelection(before,sourceId),selectedLaneId)]);const after=(await projects.getBranch(id))!;expectSelected(before,after);for(const key of retainedKeys)expect(main()[key],key).toEqual(beforeMain[key]);expect(main().takeLanes).toEqual(beforeMain.takeLanes);expect(main().tracks).toEqual(beforeMain.tracks);expect(main().sends).toEqual(beforeMain.sends);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls+1);const newSnapshot=main().variants[id].snapshotAssetId;expect(newSnapshot).not.toBe(oldSnapshot);const bytes=await snapshotBytes();(projects as unknown as {branches:Map<string,unknown>}).branches.delete(id);expectSelected(before,(await projects.getBranch(id))!);expect(await projects.undo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect((await projects.getBranch(id))!.takeLanes).toEqual(before.takeLanes);expect(await projects.redo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'});expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);expectSelected(before,(await projects.getBranch(id))!);expect(await snapshotBytes()).toEqual(bytes);
  });

  it("selects one recorded audio take without changing the track",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind="audio";});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedLaneId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSelected(before,(await projects.getBranch(id))!);
  });

  it("clears all active audio lanes through explicit None",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind="audio";});selectedLaneId=null;const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,null),before=(await projects.getBranch(id))!;expect(capture.lane).toBeNull();expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSelected(before,(await projects.getBranch(id))!);
  });

  it("selects one recorded instrument take without changing the track",async()=>{
changeStoredMain(p=>{makeInstrument(p);});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedLaneId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSelected(before,(await projects.getBranch(id))!);
  });

  it("clears all active instrument lanes through explicit None",async()=>{
changeStoredMain(p=>{makeInstrument(p);});selectedLaneId=null;const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,null),before=(await projects.getBranch(id))!;expect(capture.lane).toBeNull();expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSelected(before,(await projects.getBranch(id))!);
  });

  it("selects an empty inactive lane while retaining all recorded clips",async()=>{
changeStoredMain(p=>{delete p.clips[clipIds[1]].takeLaneId;p.takeLanes[laneIds[1]].clipIds=[];});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSelected(before,(await projects.getBranch(id))!);
  });

  it("resolves multiple active lanes by selecting an already active full lane",async()=>{
changeStoredMain(p=>{p.takeLanes[laneIds[1]].active=true;});selectedLaneId=laneIds[0];const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expectSelected(before,after);expect(after.takeLanes[laneIds[0]]).toEqual(before.takeLanes[laneIds[0]]);expect(after.takeLanes[laneIds[1]].revision).toBe(before.takeLanes[laneIds[1]].revision+1);
  });

  it("clears multiple active lanes without deleting them",async()=>{
changeStoredMain(p=>{p.takeLanes[laneIds[1]].active=true;});selectedLaneId=null;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSelected(before,(await projects.getBranch(id))!);
  });

  it("retains comp playback mode and full ranges while selecting ignored active flags",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].compPlaybackEnabled=true;p.takeLanes[laneIds[1]].active=true;});selectedLaneId=laneIds[0];const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSelected(before,(await projects.getBranch(id))!);
  });

  it("refuses effective unchanged sole-active take selection",async()=>{
changeStoredMain(()=>{selectedLaneId=laneIds[0]; });const id=await prepared(),h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId,selectedLaneId)).toThrow();await refuse(value,id);
  });

  it("refuses effective unchanged none-active take selection",async()=>{
changeStoredMain(p=>{p.takeLanes[laneIds[0]].active=false;selectedLaneId=null; });const id=await prepared(),h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId,selectedLaneId)).toThrow();await refuse(value,id);
  });

  it("refuses effective unchanged no-lanes take selection",async()=>{
changeStoredMain(p=>{p.clips={};p.takeLanes={};p.compSegments={};p.tracks[sourceId].clipIds=[];selectedLaneId=null; });const id=await prepared(),h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId,selectedLaneId)).toThrow();await refuse(value,id);
  });

  it("refuses unsupported midi active-take selection",async()=>{
const id=await prepared(),cache=privateBranch(id),p=structuredClone(cache.current);p.tracks[sourceId].kind="midi";cache.current=p;const h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId,selectedLaneId)).toThrow();await refuse(value,id);
  });

  it("refuses unsupported aux active-take selection",async()=>{
const id=await prepared(),cache=privateBranch(id),p=structuredClone(cache.current);p.tracks[sourceId].kind="aux";cache.current=p;const h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId,selectedLaneId)).toThrow();await refuse(value,id);
  });

  it("refuses unsupported folder active-take selection",async()=>{
const id=await prepared(),cache=privateBranch(id),p=structuredClone(cache.current);p.tracks[sourceId].kind="folder";cache.current=p;const h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId,selectedLaneId)).toThrow();await refuse(value,id);
  });

  it("refuses unsupported master active-take selection",async()=>{
const id=await prepared(),cache=privateBranch(id),p=structuredClone(cache.current);p.tracks[sourceId].kind="master";cache.current=p;const h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId,selectedLaneId)).toThrow();await refuse(value,id);
  });

  it("refuses missing expected lane instead of full original or null",async()=>{
const id=await prepared(),value=await request(id),invalid:unknown=undefined;await refuse({...value,expectedTakeLane:invalid},id);
  });

  it("refuses scalar ID expected lane instead of full original or null",async()=>{
const id=await prepared(),value=await request(id),invalid:unknown=laneIds[1];await refuse({...value,expectedTakeLane:invalid},id);
  });

  it("refuses None string expected lane instead of full original or null",async()=>{
const id=await prepared(),value=await request(id),invalid:unknown='none';await refuse({...value,expectedTakeLane:invalid},id);
  });

  it("refuses zero expected lane instead of full original or null",async()=>{
const id=await prepared(),value=await request(id),invalid:unknown=0;await refuse({...value,expectedTakeLane:invalid},id);
  });

  it("refuses Boolean expected lane instead of full original or null",async()=>{
const id=await prepared(),value=await request(id),invalid:unknown=false;await refuse({...value,expectedTakeLane:invalid},id);
  });

  it("refuses array expected lane instead of full original or null",async()=>{
const id=await prepared(),value=await request(id),invalid:unknown=[];await refuse({...value,expectedTakeLane:invalid},id);
  });

  it("refuses object expected lane instead of full original or null",async()=>{
const id=await prepared(),value=await request(id),invalid:unknown={};await refuse({...value,expectedTakeLane:invalid},id);
  });

  it('rejects every caller-only authority key before effects', async () => {
    const id = await prepared();
    const extras = {
      laneId: 'forged', trackId: 'forged', active: 'forged',
      expectedTrackRevision: 'forged', expectedLanes: 'forged', actor: 'forged',
      operations: 'forged', clips: 'forged', takeLanes: 'forged',
      compSegments: 'forged', compPlaybackEnabled: 'forged', routing: 'forged',
      provider: 'forged',
    };
    const packet = withRejectedAuthority(await request(id), extras);
    await refuse(packet, id);
  });













  it("requires exact take selection track name originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedTrack.name+=' forged';await refuse(value,id);
  });

  it("requires exact take selection track revision originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedTrack.revision++;await refuse(value,id);
  });

  it("requires exact take selection track creation originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedTrack.createdAt='2026-10-15T10:00:00.000Z';await refuse(value,id);
  });

  it("requires exact take selection full lane name originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedTakeLane!.name+=' forged';await refuse(value,id);
  });

  it("requires exact take selection full lane revision originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedTakeLane!.revision++;await refuse(value,id);
  });

  it("requires exact take selection full lane creator originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedTakeLane!.createdBy='forged';await refuse(value,id);
  });

  it("requires exact take selection full lane owner originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedTakeLane!.trackId=newSourceId;await refuse(value,id);
  });

  it("requires exact take selection context creation originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedTakeLaneSelection.createdAt='2026-10-15T10:00:00.000Z';await refuse(value,id);
  });

  it("requires exact take selection context project originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedTakeLaneSelection.id='forged';await refuse(value,id);
  });

  it("requires exact take selection peer active flag originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedTakeLaneSelection.takeLanes[laneIds[0]].active=false;await refuse(value,id);
  });

  it("requires exact take selection full clip name originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedTakeLaneSelection.clips[clipIds[0]].name+=' forged';await refuse(value,id);
  });

  it("requires exact take selection comp range originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedTakeLaneSelection.compSegments[segmentIds[0]].endTick--;await refuse(value,id);
  });

  it("requires exact take selection missing lane originals",async()=>{
const id=await prepared(),value=await request(id);delete value.expectedTakeLaneSelection.takeLanes[laneIds[0]];await refuse(value,id);
  });

  it("requires exact take selection missing clip originals",async()=>{
const id=await prepared(),value=await request(id);delete value.expectedTakeLaneSelection.clips[clipIds[0]];await refuse(value,id);
  });

  it("requires exact take selection dictionary identity originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedTakeLaneSelection.takeLanes[laneIds[1]].id='wrong';await refuse(value,id);
  });

  it("requires exact take selection extra context originals",async()=>{
const id=await prepared(),value=await request(id);Object.assign(value.expectedTakeLaneSelection,{actor:'forged'});await refuse(value,id);
  });

  it("refuses current take selection track drift",async()=>{
const id=await prepared(),value=await request(id);drift(id,"track");await refuse(value,id);
  });

  it("refuses current take selection parent drift",async()=>{
const id=await prepared(),value=await request(id);drift(id,"parent");await refuse(value,id);
  });

  it("refuses current take selection device drift",async()=>{
const id=await prepared(),value=await request(id);drift(id,"device");await refuse(value,id);
  });

  it("refuses current take selection order drift",async()=>{
const id=await prepared(),value=await request(id);drift(id,"order");await refuse(value,id);
  });

  it("refuses current take selection sends drift",async()=>{
const id=await prepared(),value=await request(id);drift(id,"sends");await refuse(value,id);
  });

  it("refuses current take selection peer drift",async()=>{
const id=await prepared(),value=await request(id);drift(id,"peer");await refuse(value,id);
  });

  it("refuses current take selection clip drift",async()=>{
const id=await prepared(),value=await request(id);drift(id,"clip");await refuse(value,id);
  });

  it("refuses current take selection lane drift",async()=>{
const id=await prepared(),value=await request(id);drift(id,"lane");await refuse(value,id);
  });

  it("refuses current take selection segment drift",async()=>{
const id=await prepared(),value=await request(id);drift(id,"segment");await refuse(value,id);
  });

  it("producer pins take selection context scope",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedLaneId),producer=producerFunction();capture.context.takeLanes[laneIds[0]].name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("producer pins take selection track scope",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedLaneId),producer=producerFunction();capture.track.name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("producer pins take selection lane scope",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedLaneId),producer=producerFunction();capture.lane!.name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("producer pins take selection projectName scope",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedLaneId),producer=producerFunction();capture.projectName+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("producer pins take selection variantName scope",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedLaneId),producer=producerFunction();capture.variantName+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("producer pins take selection review-context scope",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedLaneId),producer=producerFunction();capture.review.comparison.variantTakeLaneSelectionContext!.clips[clipIds[0]].name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("producer pins take selection project-creation scope",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedLaneId),producer=producerFunction();const p={...h.project,createdAt:'2026-10-15T10:00:00.000Z'};expect(()=>producer(capture,p,h.variant)).toThrow();
  });

  it("producer pins take selection variant-creation scope",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedLaneId),producer=producerFunction();const variant={...h.variant,createdAt:'2026-10-15T10:00:00.000Z'};expect(()=>producer(capture,h.project,variant)).toThrow();
  });

  it("producer pins take selection missing-context scope",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedLaneId),producer=producerFunction();delete capture.review.comparison.variantTakeLaneSelectionContext;expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("capture refuses omitted lane selector without implicit None",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction(),invalid:unknown=undefined;expect(()=>capture(h.review,h.project,h.variant,sourceId,invalid as string|null)).toThrow();
  });

  it("capture refuses number lane selector without implicit None",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction(),invalid:unknown=1;expect(()=>capture(h.review,h.project,h.variant,sourceId,invalid as string|null)).toThrow();
  });

  it("capture refuses Boolean lane selector without implicit None",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction(),invalid:unknown=false;expect(()=>capture(h.review,h.project,h.variant,sourceId,invalid as string|null)).toThrow();
  });




  it("refuses queued parent drift at take selection admission",async()=>{
const id=await prepared(),value=await request(id),beforeMain=structuredClone(main()),beforeBytes=await snapshotBytes(),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,prepareCount=audio.prepareProject.mock.calls.length,queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,"parent");});const pending=projects.manageHumanVariants(value);await Promise.resolve();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);expect(main()).toEqual(beforeMain);expect(writes.mock.calls).toHaveLength(writeCount);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount);expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount);expect(await snapshotBytes()).toEqual(beforeBytes);
  });



  it("preserves late take selection snapshot parent drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"parent");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSelected(before,candidate);
  });

  it("preserves late take selection snapshot peer drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"peer");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSelected(before,candidate);
  });

  it("preserves late take selection snapshot Main drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSelected(before,candidate);
  });

  it("preserves late take selection graph parent drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"parent");};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSelected(before,candidate);
  });

  it("preserves late take selection graph peer drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"peer");};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSelected(before,candidate);
  });

  it("preserves late take selection graph Main drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSelected(before,candidate);
  });

  it("allows only one simultaneous captured take selection commit",async()=>{
const id=await prepared(),value=await request(id),results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);expect((await projects.getBranch(id))!.takeLanes[laneIds[1]].revision).toBe(value.expectedTakeLane!.revision+1);
  });

  it("captures all123 complete track originals and retains every peer",async()=>{
changeStoredMain(p=>{for(let i=0;i<118;i++){const row=createTrack('audio','Recorded peer '+i,'#123456',HUMAN_ACTOR);p.tracks[row.id]=row;p.trackOrder.push(row.id);}});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedLaneId),before=(await projects.getBranch(id))!;expect(Object.keys(capture.context.tracks)).toHaveLength(123);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSelected(before,(await projects.getBranch(id))!);
  });

  it("uses captured branch take selection originals when Main differs",async()=>{
const id=await prepared();changeStoredMain(p=>{p.trackOrder.reverse();p.tracks[sourceId].name+=' Main';});const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedLaneId),before=(await projects.getBranch(id))!;expect(capture.context.tracks[sourceId].name).not.toBe(h.project.tracks[sourceId].name);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSelected(before,(await projects.getBranch(id))!);expect(main().tracks).toEqual(h.project.tracks);expect(main().trackOrder).toEqual(h.project.trackOrder);
  });

  it("preserves armed frozen collapse monitor input and MIDI references while selecting a take",async()=>{
changeStoredMain(p=>{const row=p.tracks[sourceId];row.armed=true;row.frozen=true;row.collapsed=true;row.routing={...row.routing,inputDeviceId:'Recorded input <img src=x> &🙂',inputChannels:[0,7,0],midiInputDeviceId:'Recorded MIDI input',midiOutputDeviceId:'Recorded MIDI output',monitor:'on'};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSelected(before,(await projects.getBranch(id))!);
  });

  it("retains nested parent armed frozen collapse input and MIDI flags on take selection",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].parentId=parentId!;p.tracks[parentId!].childTrackIds=[sourceId];p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);const row=p.tracks[sourceId];row.armed=true;row.frozen=true;row.collapsed=true;row.routing={...row.routing,inputDeviceId:'Recorded input',inputChannels:[0,7,0],midiInputDeviceId:'Recorded MIDI input',midiOutputDeviceId:'Recorded MIDI output',monitor:'on'};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSelected(before,(await projects.getBranch(id))!);
  });

  it("preserves a literal lane ID none distinctly from explicit None",async()=>{
changeStoredMain(p=>{const row=p.takeLanes[laneIds[1]],oldId=row.id;delete p.takeLanes[oldId];row.id='none';p.takeLanes.none=row;p.clips[clipIds[1]].takeLaneId='none';p.compSegments[segmentIds[1]].takeLaneId='none';laneIds[1]='none';selectedLaneId='none';});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,'none'),before=(await projects.getBranch(id))!;expect(capture.lane!.id).toBe('none');expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSelected(before,(await projects.getBranch(id))!);
  });

});
