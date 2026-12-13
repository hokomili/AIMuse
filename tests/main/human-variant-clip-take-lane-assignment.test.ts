import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AIMuseProjectSchema, validateProjectIntegrity, createProject, entityBase, HUMAN_ACTOR, createTrack, type AIMuseProject, type ProjectTransaction, type Send, type SidechainRoute, type AudioClip, type TakeLane, type CompSegment, type MediaAsset, type MidiClip } from '@aimuse/core';
import { captureClipTakeLane, clipTakeLaneAssignment } from '../../src/common/take-lane-authoring';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type ClipTakeLaneAssignmentRequest = Extract<common.HumanVariantRequest, { action: 'assign-clip-take-lane' }>;
const originalAtomicWrite = persistence.atomicWriteFile;
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant clip take lane assignment', () => {
  let root: string, serial = 0, projectId: string, peerId: string, sourceId: string, newSourceId: string, sourceFile: string, deviceId: string, parentId: string | null, laneIds: string[], clipIds: string[], segmentIds: string[], selectedLaneId: string | null, selectedClipId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_CLIP_TAKE_LANE_ASSIGNMENT_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T10:00:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-clip-take-assignment-')); await mkdir(root, { recursive: true });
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
  const prepared = async () => { validateProjectIntegrity(main()); return (await projects.createBranch(projectId, 'Clip take assignment proposal', HUMAN_ACTOR)).variantId; };
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function snapshotContext(p: AIMuseProject) { return AIMuseProjectSchema.pick({ id:true, createdAt:true, tracks:true, clips:true, takeLanes:true, compSegments:true }).strict().parse({id:p.id,createdAt:p.createdAt,tracks:p.tracks,clips:p.clips,takeLanes:p.takeLanes,compSegments:p.compSegments}); }
  async function request(id:string):Promise<ClipTakeLaneAssignmentRequest> {
    const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
    return {action:'assign-clip-take-lane',...frame(id),expectedComparison:comparison.comparisonCapture,expectedClipTakeLaneAssignment:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedClip:structuredClone(context.clips[selectedClipId]),expectedTakeLane:selectedLaneId===null?null:structuredClone(context.takeLanes[selectedLaneId])};
  }
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){const fn=model.captureVariantClipTakeLaneAssignmentDraft;expect(typeof fn).toBe('function');return fn;}
  function producerFunction(){const fn=model.variantClipTakeLaneAssignmentRequest;expect(typeof fn).toBe('function');return fn;}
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
    const clips=[makeClip(a.id),makeClip(b.id),makeClip()];clipIds=clips.map(c=>c.id);selectedClipId=clipIds[0];p.clips=Object.fromEntries(clips.map(c=>[c.id,c]));p.tracks[sourceId].clipIds=[...clipIds];a.clipIds=[clipIds[0]];b.clipIds=[clipIds[1]];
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
  function expectedAssigned(before:AIMuseProject,laneId=selectedLaneId,clipId=selectedClipId) {
    const after=structuredClone(before),clip=after.clips[clipId],current=clip.takeLaneId??null;
    const update=(row:{revision:number;updatedAt:string;updatedBy:string})=>{row.revision++;row.updatedAt=new Date().toISOString();row.updatedBy=HUMAN_ACTOR.id;};
    if(current!==laneId){
      if(current!==null){const source=after.takeLanes[current];source.clipIds=source.clipIds.filter(id=>id!==clip.id);update(source);}
      if(laneId!==null){const destination=after.takeLanes[laneId];destination.clipIds=[...destination.clipIds,clip.id];update(destination);clip.takeLaneId=laneId;}else delete clip.takeLaneId;
      update(clip);
    }
    return after;
  }
  function expectAssigned(before:AIMuseProject,after:AIMuseProject,laneId=selectedLaneId,clipId=selectedClipId) {
    const expected=expectedAssigned(before,laneId,clipId);expect(after.takeLanes).toEqual(expected.takeLanes);expect(after.clips).toEqual(expected.clips);expect(after.tracks).toEqual(before.tracks);expect(after.trackOrder).toEqual(before.trackOrder);
    for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
  }

  it("[609 baseline] admits eight strict complete clip assignment originals and explicit full lane", async () => {
    const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedClipTakeLaneAssignment','expectedTrack','expectedClip','expectedTakeLane'].sort());
  });
  it("[609 baseline] captures detached complete clip take originals and exact producer", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId),before=structuredClone(capture),producer=producerFunction(),value=producer(capture,h.project,h.variant);expect(value).toEqual(await request(id));expect(capture.clip).toEqual(capture.context.clips[selectedClipId]);expect(capture.lane).toEqual(capture.context.takeLanes[selectedLaneId!]);expect(capture.track).toEqual(capture.context.tracks[sourceId]);expect(capture.context).toEqual(h.review.comparison.variantClipTakeLaneAssignmentContext);value.expectedClipTakeLaneAssignment.takeLanes[laneIds[0]].name+=' mutation';value.expectedTakeLane!.name+=' mutation';value.expectedClip.gainDb++;expect(capture).toEqual(before);
  });
  it("[609 baseline] assigns one HUMAN clip take with canonical reciprocal guards history and Main retained", async () => {
    const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),oldSnapshot=main().variants[id].snapshotAssetId,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,spy=vi.spyOn(projects as unknown as {applyBranchUnlocked(...args:unknown[]):Promise<unknown>},'applyBranchUnlocked');expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(spy).toHaveBeenCalledTimes(1);const tx=spy.mock.calls[0][1] as ProjectTransaction;expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.operations).toEqual([clipTakeLaneAssignment(captureClipTakeLane(before,selectedClipId),selectedLaneId)]);const after=(await projects.getBranch(id))!;expectAssigned(before,after);for(const key of retainedKeys)expect(main()[key],key).toEqual(beforeMain[key]);expect(main().clips).toEqual(beforeMain.clips);expect(main().takeLanes).toEqual(beforeMain.takeLanes);expect(main().tracks).toEqual(beforeMain.tracks);expect(main().sends).toEqual(beforeMain.sends);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls+1);const newSnapshot=main().variants[id].snapshotAssetId;expect(newSnapshot).not.toBe(oldSnapshot);const bytes=await snapshotBytes();(projects as unknown as {branches:Map<string,unknown>}).branches.delete(id);expectAssigned(before,(await projects.getBranch(id))!);expect(await projects.undo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);const restored=(await projects.getBranch(id))!;expect(restored.takeLanes).toEqual(before.takeLanes);expect(restored.clips).toEqual(before.clips);expect(await projects.redo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'});expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);expectAssigned(before,(await projects.getBranch(id))!);expect(await snapshotBytes()).toEqual(bytes);
  });
  it("assigns complete audio clip other-lane while retaining notes sources ranges and flags", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expectAssigned(before,after);for(const lane of Object.values(before.takeLanes))expect(after.takeLanes[lane.id].active).toBe(lane.active);
  });
  it("assigns complete audio clip unlaned while retaining notes sources ranges and flags", async () => {
    selectedLaneId=null;const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expectAssigned(before,after);for(const lane of Object.values(before.takeLanes))expect(after.takeLanes[lane.id].active).toBe(lane.active);expect(capture.lane).toBeNull();expect(Object.hasOwn(after.clips[selectedClipId],'takeLaneId')).toBe(false);
  });
  it("assigns complete audio clip from-unlaned while retaining notes sources ranges and flags", async () => {
    selectedClipId=clipIds[2];selectedLaneId=laneIds[0];const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expectAssigned(before,after);for(const lane of Object.values(before.takeLanes))expect(after.takeLanes[lane.id].active).toBe(lane.active);
  });
  it("assigns complete instrument clip other-lane while retaining notes sources ranges and flags", async () => {
    changeStoredMain(p=>{makeInstrument(p);});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expectAssigned(before,after);for(const lane of Object.values(before.takeLanes))expect(after.takeLanes[lane.id].active).toBe(lane.active);
  });
  it("assigns complete instrument clip unlaned while retaining notes sources ranges and flags", async () => {
    changeStoredMain(p=>{makeInstrument(p);});selectedLaneId=null;const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expectAssigned(before,after);for(const lane of Object.values(before.takeLanes))expect(after.takeLanes[lane.id].active).toBe(lane.active);expect(capture.lane).toBeNull();expect(Object.hasOwn(after.clips[selectedClipId],'takeLaneId')).toBe(false);
  });
  it("assigns complete instrument clip from-unlaned while retaining notes sources ranges and flags", async () => {
    changeStoredMain(p=>{makeInstrument(p);});selectedClipId=clipIds[2];selectedLaneId=laneIds[0];const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expectAssigned(before,after);for(const lane of Object.values(before.takeLanes))expect(after.takeLanes[lane.id].active).toBe(lane.active);
  });
  it("assigns into an empty inactive lane without activating or deleting any take", async () => {
    changeStoredMain(p=>{delete p.clips[clipIds[1]].takeLaneId;p.takeLanes[laneIds[1]].clipIds=[];});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expectAssigned(before,after);expect(after.takeLanes[laneIds[1]].active).toBe(false);
  });
  it("retains multiple recorded active flags while changing only clip membership", async () => {
    changeStoredMain(p=>{p.takeLanes[laneIds[1]].active=true;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expectAssigned(before,after);for(const lane of Object.values(after.takeLanes))expect(lane.active).toBe(true);
  });
  it("retains enabled Comp mode and every full range while assigning a clip", async () => {
    changeStoredMain(p=>{p.tracks[sourceId].compPlaybackEnabled=true;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectAssigned(before,(await projects.getBranch(id))!);
  });
  it("refuses unchanged clip take assignment same-lane", async () => {
    selectedLaneId=laneIds[0];const id=await prepared(),h=await local(id),value=await request(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId)).toThrow();await refuse(value,id);
  });
  it("refuses unchanged clip take assignment already-unlaned", async () => {
    selectedClipId=clipIds[2];selectedLaneId=null;const id=await prepared(),h=await local(id),value=await request(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId)).toThrow();await refuse(value,id);
  });
  it("refuses unsupported midi clip take assignment", async () => {
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="midi";value.expectedClipTakeLaneAssignment.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantClipTakeLaneAssignmentEligible(value.expectedClipTakeLaneAssignment,value.expectedTrack,value.expectedClip,value.expectedTakeLane)).toBe(false);await refuse(value,id);
  });
  it("refuses unsupported aux clip take assignment", async () => {
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="aux";value.expectedClipTakeLaneAssignment.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantClipTakeLaneAssignmentEligible(value.expectedClipTakeLaneAssignment,value.expectedTrack,value.expectedClip,value.expectedTakeLane)).toBe(false);await refuse(value,id);
  });
  it("refuses unsupported folder clip take assignment", async () => {
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="folder";value.expectedClipTakeLaneAssignment.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantClipTakeLaneAssignmentEligible(value.expectedClipTakeLaneAssignment,value.expectedTrack,value.expectedClip,value.expectedTakeLane)).toBe(false);await refuse(value,id);
  });
  it("refuses unsupported master clip take assignment", async () => {
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="master";value.expectedClipTakeLaneAssignment.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantClipTakeLaneAssignmentEligible(value.expectedClipTakeLaneAssignment,value.expectedTrack,value.expectedClip,value.expectedTakeLane)).toBe(false);await refuse(value,id);
  });
  it("refuses missing expected clip instead of a full original", async () => {
    const id=await prepared(),value=await request(id);const forged={...value}as Record<string,unknown>;delete forged.expectedClip;await refuse(forged,id);
  });
  it("refuses scalar ID expected clip instead of a full original", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown=selectedClipId;await refuse({...value,expectedClip:invalid},id);
  });
  it("refuses null expected clip instead of a full original", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown=null;await refuse({...value,expectedClip:invalid},id);
  });
  it("refuses zero expected clip instead of a full original", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown=0;await refuse({...value,expectedClip:invalid},id);
  });
  it("refuses Boolean expected clip instead of a full original", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown=false;await refuse({...value,expectedClip:invalid},id);
  });
  it("refuses array expected clip instead of a full original", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown=[];await refuse({...value,expectedClip:invalid},id);
  });
  it("refuses partial object expected clip instead of a full original", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown={id:selectedClipId,revision:0};await refuse({...value,expectedClip:invalid},id);
  });
  it("requires exact complete selected clip name originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedClip.name+=' changed';await refuse(value,id);
  });
  it("requires exact complete selected clip revision originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedClip.revision++;await refuse(value,id);
  });
  it("requires exact complete selected clip creator originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedClip.createdBy+=' changed';await refuse(value,id);
  });
  it("requires exact complete selected clip owner originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedClip.trackId=newSourceId;await refuse(value,id);
  });
  it("requires exact complete selected clip gain originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedClip.gainDb++;await refuse(value,id);
  });
  it("requires exact complete selected clip fade originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedClip.fadeIn.durationTicks++;await refuse(value,id);
  });
  it("requires exact complete selected clip source originals", async () => {
    const id=await prepared(),value=await request(id);if(value.expectedClip.kind==='audio')value.expectedClip.sourceStartSample++;await refuse(value,id);
  });
  it('rejects every caller-only authority key before effects', async () => {
    const id = await prepared();
    const extras = {
      clipId: 'forged', expectedClipRevision: 'forged', expectedTakeLaneId: 'forged',
      laneId: 'forged', trackId: 'forged', active: 'forged',
      expectedTrackRevision: 'forged', expectedLanes: 'forged', actor: 'forged',
      operations: 'forged', clips: 'forged', takeLanes: 'forged',
      compSegments: 'forged', compPlaybackEnabled: 'forged', routing: 'forged',
      provider: 'forged',
    };
    const packet = withRejectedAuthority(await request(id), extras);
    await refuse(packet, id);
  });
  it("producer pins the separate full chosen clip original", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId);capture.clip.gainDb++;expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("capture refuses omitted clip selector without coercion", async () => {
    const id=await prepared(),h=await local(id),invalid:unknown=undefined;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,invalid as string,selectedLaneId)).toThrow();
  });
  it("capture refuses number clip selector without coercion", async () => {
    const id=await prepared(),h=await local(id),invalid:unknown=1;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,invalid as string,selectedLaneId)).toThrow();
  });
  it("capture refuses Boolean clip selector without coercion", async () => {
    const id=await prepared(),h=await local(id),invalid:unknown=false;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,invalid as string,selectedLaneId)).toThrow();
  });
  it("capture refuses omitted track selector without coercion", async () => {
    const id=await prepared(),h=await local(id),invalid:unknown=undefined;expect(()=>captureFunction()(h.review,h.project,h.variant,invalid as string,selectedClipId,selectedLaneId)).toThrow();
  });
  it("capture refuses number track selector without coercion", async () => {
    const id=await prepared(),h=await local(id),invalid:unknown=1;expect(()=>captureFunction()(h.review,h.project,h.variant,invalid as string,selectedClipId,selectedLaneId)).toThrow();
  });
  it("capture refuses Boolean track selector without coercion", async () => {
    const id=await prepared(),h=await local(id),invalid:unknown=false;expect(()=>captureFunction()(h.review,h.project,h.variant,invalid as string,selectedClipId,selectedLaneId)).toThrow();
  });
  it("withholds nonreciprocal captured clip binding missing old membership", async () => {
    const id=await prepared(),value=await request(id);value.expectedClipTakeLaneAssignment.takeLanes[laneIds[0]].clipIds=[];expect(common.isHumanVariantClipTakeLaneAssignmentEligible(value.expectedClipTakeLaneAssignment,value.expectedTrack,value.expectedClip,value.expectedTakeLane)).toBe(false);await refuse(value,id);
  });
  it("withholds nonreciprocal captured clip binding duplicate old membership", async () => {
    const id=await prepared(),value=await request(id);value.expectedClipTakeLaneAssignment.takeLanes[laneIds[0]].clipIds.push(selectedClipId);expect(common.isHumanVariantClipTakeLaneAssignmentEligible(value.expectedClipTakeLaneAssignment,value.expectedTrack,value.expectedClip,value.expectedTakeLane)).toBe(false);await refuse(value,id);
  });
  it("withholds nonreciprocal captured clip binding two lane memberships", async () => {
    const id=await prepared(),value=await request(id);value.expectedClipTakeLaneAssignment.takeLanes[laneIds[1]].clipIds.push(selectedClipId);expect(common.isHumanVariantClipTakeLaneAssignmentEligible(value.expectedClipTakeLaneAssignment,value.expectedTrack,value.expectedClip,value.expectedTakeLane)).toBe(false);await refuse(value,id);
  });
  it("withholds nonreciprocal captured clip binding missing old lane", async () => {
    const id=await prepared(),value=await request(id);delete value.expectedClipTakeLaneAssignment.takeLanes[laneIds[0]];expect(common.isHumanVariantClipTakeLaneAssignmentEligible(value.expectedClipTakeLaneAssignment,value.expectedTrack,value.expectedClip,value.expectedTakeLane)).toBe(false);await refuse(value,id);
  });
  it("withholds nonreciprocal captured clip binding foreign old lane", async () => {
    const id=await prepared(),value=await request(id);value.expectedClipTakeLaneAssignment.takeLanes[laneIds[0]].trackId=newSourceId;expect(common.isHumanVariantClipTakeLaneAssignmentEligible(value.expectedClipTakeLaneAssignment,value.expectedTrack,value.expectedClip,value.expectedTakeLane)).toBe(false);await refuse(value,id);
  });
  it("withholds nonreciprocal captured clip binding missing owner clip membership", async () => {
    const id=await prepared(),value=await request(id);value.expectedTrack.clipIds=value.expectedTrack.clipIds.filter(id=>id!==selectedClipId);value.expectedClipTakeLaneAssignment.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantClipTakeLaneAssignmentEligible(value.expectedClipTakeLaneAssignment,value.expectedTrack,value.expectedClip,value.expectedTakeLane)).toBe(false);await refuse(value,id);
  });
  it("withholds incompatible full clip kind on audio owner", async () => {
    changeStoredMain(p=>makeInstrument(p));const id=await prepared(),value=await request(id);value.expectedTrack.kind="audio";value.expectedClipTakeLaneAssignment.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantClipTakeLaneAssignmentEligible(value.expectedClipTakeLaneAssignment,value.expectedTrack,value.expectedClip,value.expectedTakeLane)).toBe(false);await refuse(value,id);
  });
  it("withholds incompatible full clip kind on instrument owner", async () => {
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="instrument";value.expectedClipTakeLaneAssignment.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantClipTakeLaneAssignmentEligible(value.expectedClipTakeLaneAssignment,value.expectedTrack,value.expectedClip,value.expectedTakeLane)).toBe(false);await refuse(value,id);
  });
  it("withholds an unlaned original with hidden recorded lane membership", async () => {
    selectedClipId=clipIds[2];const id=await prepared(),value=await request(id);value.expectedClipTakeLaneAssignment.takeLanes[laneIds[0]].clipIds.push(selectedClipId);expect(common.isHumanVariantClipTakeLaneAssignmentEligible(value.expectedClipTakeLaneAssignment,value.expectedTrack,value.expectedClip,value.expectedTakeLane)).toBe(false);await refuse(value,id);
  });
  it("refuses missing expected lane instead of full original or null", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown=undefined;await refuse({...value,expectedTakeLane:invalid},id);
  });
  it("refuses scalar ID expected lane instead of full original or null", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown=laneIds[1];await refuse({...value,expectedTakeLane:invalid},id);
  });
  it("refuses None string expected lane instead of full original or null", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown='none';await refuse({...value,expectedTakeLane:invalid},id);
  });
  it("refuses zero expected lane instead of full original or null", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown=0;await refuse({...value,expectedTakeLane:invalid},id);
  });
  it("refuses Boolean expected lane instead of full original or null", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown=false;await refuse({...value,expectedTakeLane:invalid},id);
  });
  it("refuses array expected lane instead of full original or null", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown=[];await refuse({...value,expectedTakeLane:invalid},id);
  });
  it("refuses object expected lane instead of full original or null", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown={};await refuse({...value,expectedTakeLane:invalid},id);
  });
  it("requires exact clip take assignment track name originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedTrack.name+=' forged';await refuse(value,id);
  });
  it("requires exact clip take assignment track revision originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedTrack.revision++;await refuse(value,id);
  });
  it("requires exact clip take assignment track creation originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedTrack.createdAt='2026-10-15T10:00:00.000Z';await refuse(value,id);
  });
  it("requires exact clip take assignment full lane name originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedTakeLane!.name+=' forged';await refuse(value,id);
  });
  it("requires exact clip take assignment full lane revision originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedTakeLane!.revision++;await refuse(value,id);
  });
  it("requires exact clip take assignment full lane creator originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedTakeLane!.createdBy='forged';await refuse(value,id);
  });
  it("requires exact clip take assignment full lane owner originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedTakeLane!.trackId=newSourceId;await refuse(value,id);
  });
  it("requires exact clip take assignment context creation originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedClipTakeLaneAssignment.createdAt='2026-10-15T10:00:00.000Z';await refuse(value,id);
  });
  it("requires exact clip take assignment context project originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedClipTakeLaneAssignment.id='forged';await refuse(value,id);
  });
  it("requires exact clip take assignment peer active flag originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedClipTakeLaneAssignment.takeLanes[laneIds[0]].active=false;await refuse(value,id);
  });
  it("requires exact clip take assignment full clip name originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedClipTakeLaneAssignment.clips[clipIds[0]].name+=' forged';await refuse(value,id);
  });
  it("requires exact clip take assignment comp range originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedClipTakeLaneAssignment.compSegments[segmentIds[0]].endTick--;await refuse(value,id);
  });
  it("requires exact clip take assignment missing lane originals", async () => {
    const id=await prepared(),value=await request(id);delete value.expectedClipTakeLaneAssignment.takeLanes[laneIds[0]];await refuse(value,id);
  });
  it("requires exact clip take assignment missing clip originals", async () => {
    const id=await prepared(),value=await request(id);delete value.expectedClipTakeLaneAssignment.clips[clipIds[0]];await refuse(value,id);
  });
  it("requires exact clip take assignment dictionary identity originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedClipTakeLaneAssignment.takeLanes[laneIds[1]].id='wrong';await refuse(value,id);
  });
  it("requires exact clip take assignment extra context originals", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value.expectedClipTakeLaneAssignment,{actor:'forged'});await refuse(value,id);
  });
  it("refuses current clip take assignment track drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"track");await refuse(value,id);
  });
  it("refuses current clip take assignment parent drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"parent");await refuse(value,id);
  });
  it("refuses current clip take assignment device drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"device");await refuse(value,id);
  });
  it("refuses current clip take assignment order drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"order");await refuse(value,id);
  });
  it("refuses current clip take assignment sends drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"sends");await refuse(value,id);
  });
  it("refuses current clip take assignment peer drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"peer");await refuse(value,id);
  });
  it("refuses current clip take assignment clip drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"clip");await refuse(value,id);
  });
  it("refuses current clip take assignment lane drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"lane");await refuse(value,id);
  });
  it("refuses current clip take assignment segment drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"segment");await refuse(value,id);
  });
  it("producer pins clip take assignment context scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId),producer=producerFunction();capture.context.takeLanes[laneIds[0]].name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins clip take assignment track scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId),producer=producerFunction();capture.track.name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins clip take assignment lane scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId),producer=producerFunction();capture.lane!.name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins clip take assignment projectName scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId),producer=producerFunction();capture.projectName+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins clip take assignment variantName scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId),producer=producerFunction();capture.variantName+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins clip take assignment review-context scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId),producer=producerFunction();capture.review.comparison.variantClipTakeLaneAssignmentContext!.clips[clipIds[0]].name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins clip take assignment project-creation scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId),producer=producerFunction();const p={...h.project,createdAt:'2026-10-15T10:00:00.000Z'};expect(()=>producer(capture,p,h.variant)).toThrow();
  });
  it("producer pins clip take assignment variant-creation scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId),producer=producerFunction();const variant={...h.variant,createdAt:'2026-10-15T10:00:00.000Z'};expect(()=>producer(capture,h.project,variant)).toThrow();
  });
  it("producer pins clip take assignment missing-context scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId),producer=producerFunction();delete capture.review.comparison.variantClipTakeLaneAssignmentContext;expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("capture refuses omitted lane selector without implicit unlaned", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction(),invalid:unknown=undefined;expect(()=>capture(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string|null)).toThrow();
  });
  it("capture refuses number lane selector without implicit unlaned", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction(),invalid:unknown=1;expect(()=>capture(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string|null)).toThrow();
  });
  it("capture refuses Boolean lane selector without implicit unlaned", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction(),invalid:unknown=false;expect(()=>capture(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string|null)).toThrow();
  });
  it("refuses queued parent drift at clip take assignment admission", async () => {
    const id=await prepared(),value=await request(id),beforeMain=structuredClone(main()),beforeBytes=await snapshotBytes(),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,prepareCount=audio.prepareProject.mock.calls.length,queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,"parent");});const pending=projects.manageHumanVariants(value);await Promise.resolve();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);expect(main()).toEqual(beforeMain);expect(writes.mock.calls).toHaveLength(writeCount);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount);expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount);expect(await snapshotBytes()).toEqual(beforeBytes);
  });
  it("preserves late clip take assignment snapshot parent drift and attempted snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"parent");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectAssigned(before,candidate);
  });
  it("preserves late clip take assignment snapshot peer drift and attempted snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"peer");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectAssigned(before,candidate);
  });
  it("preserves late clip take assignment snapshot Main drift and attempted snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectAssigned(before,candidate);
  });
  it("preserves late clip take assignment graph parent drift and attempted snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"parent");};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectAssigned(before,candidate);
  });
  it("preserves late clip take assignment graph peer drift and attempted snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"peer");};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectAssigned(before,candidate);
  });
  it("preserves late clip take assignment graph Main drift and attempted snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectAssigned(before,candidate);
  });
  it("allows only one simultaneous captured clip take assignment commit", async () => {
    const id=await prepared(),value=await request(id),results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);expect((await projects.getBranch(id))!.takeLanes[laneIds[1]].revision).toBe(value.expectedTakeLane!.revision+1);
  });
  it("captures all123 complete track originals and retains every peer", async () => {
    changeStoredMain(p=>{for(let i=0;i<118;i++){const row=createTrack('audio','Recorded peer '+i,'#123456',HUMAN_ACTOR);p.tracks[row.id]=row;p.trackOrder.push(row.id);}});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId),before=(await projects.getBranch(id))!;expect(Object.keys(capture.context.tracks)).toHaveLength(123);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectAssigned(before,(await projects.getBranch(id))!);
  });
  it("uses captured branch clip take assignment originals when Main differs", async () => {
    const id=await prepared();changeStoredMain(p=>{p.trackOrder.reverse();p.tracks[sourceId].name+=' Main';});const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedLaneId),before=(await projects.getBranch(id))!;expect(capture.context.tracks[sourceId].name).not.toBe(h.project.tracks[sourceId].name);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectAssigned(before,(await projects.getBranch(id))!);expect(main().tracks).toEqual(h.project.tracks);expect(main().trackOrder).toEqual(h.project.trackOrder);
  });
  it("preserves armed frozen collapse monitor input and MIDI references while selecting a take", async () => {
    changeStoredMain(p=>{const row=p.tracks[sourceId];row.armed=true;row.frozen=true;row.collapsed=true;row.routing={...row.routing,inputDeviceId:'Recorded input <img src=x> &🙂',inputChannels:[0,7,0],midiInputDeviceId:'Recorded MIDI input',midiOutputDeviceId:'Recorded MIDI output',monitor:'on'};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectAssigned(before,(await projects.getBranch(id))!);
  });
  it("retains nested parent armed frozen collapse input and MIDI flags on clip take assignment", async () => {
    changeStoredMain(p=>{p.tracks[sourceId].parentId=parentId!;p.tracks[parentId!].childTrackIds=[sourceId];p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);const row=p.tracks[sourceId];row.armed=true;row.frozen=true;row.collapsed=true;row.routing={...row.routing,inputDeviceId:'Recorded input',inputChannels:[0,7,0],midiInputDeviceId:'Recorded MIDI input',midiOutputDeviceId:'Recorded MIDI output',monitor:'on'};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectAssigned(before,(await projects.getBranch(id))!);
  });
  it("preserves a literal lane ID none distinctly from explicit unlaned", async () => {
    changeStoredMain(p=>{const row=p.takeLanes[laneIds[1]],oldId=row.id;delete p.takeLanes[oldId];row.id='none';p.takeLanes.none=row;p.clips[clipIds[1]].takeLaneId='none';p.compSegments[segmentIds[1]].takeLaneId='none';laneIds[1]='none';selectedLaneId='none';});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,'none'),before=(await projects.getBranch(id))!;expect(capture.lane!.id).toBe('none');expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectAssigned(before,(await projects.getBranch(id))!);
  });

});
