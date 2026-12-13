import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AIMuseProjectSchema, captureAudioCompPlayback, audioCompPlaybackSegments, validateProjectIntegrity, createProject, entityBase, HUMAN_ACTOR, createTrack, type AIMuseProject, type ProjectTransaction, type Send, type SidechainRoute, type AudioClip, type TakeLane, type CompSegment, type MediaAsset } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type AudioCompRequest = Extract<common.HumanVariantRequest, { action: 'edit-audio-comp-playback' }>;
const originalAtomicWrite = persistence.atomicWriteFile;
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','clips','takeLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant audio comp playback', () => {
  let root: string, serial = 0, projectId: string, peerId: string, sourceId: string, newSourceId: string, sourceFile: string, deviceId: string, parentId: string | null, laneIds: string[], clipIds: string[], segmentIds: string[], enabled: boolean;
  const evidenceRoot = process.env.AIMUSE_VARIANT_AUDIO_COMP_PLAYBACK_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T10:00:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-audio-comp-')); await mkdir(root, { recursive: true });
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
    const folder=createTrack('folder','Destination folder <img src=x> &🙂','#315b9c',HUMAN_ACTOR);parentId=folder.id;enabled=true;project.tracks[folder.id]=folder;project.trackOrder.push(folder.id);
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
  const prepared = async () => { validateProjectIntegrity(main()); return (await projects.createBranch(projectId, 'Audio comp mode proposal', HUMAN_ACTOR)).variantId; };
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function snapshotContext(p: AIMuseProject) { return AIMuseProjectSchema.pick({ id:true, createdAt:true, tracks:true, clips:true, takeLanes:true, compSegments:true }).strict().parse({id:p.id,createdAt:p.createdAt,tracks:p.tracks,clips:p.clips,takeLanes:p.takeLanes,compSegments:p.compSegments}); }
  async function request(id:string):Promise<AudioCompRequest> {
    const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
    return {action:'edit-audio-comp-playback',...frame(id),expectedComparison:comparison.comparisonCapture,expectedAudioCompPlayback:context,expectedTrack:structuredClone(context.tracks[sourceId]),compPlaybackEnabled:enabled};
  }
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){const fn=model.captureVariantAudioCompPlaybackEditDraft;expect(typeof fn).toBe('function');return fn;}
  function producerFunction(){const fn=model.variantAudioCompPlaybackEditRequest;expect(typeof fn).toBe('function');return fn;}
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
    const a:TakeLane={...entityBase('take',HUMAN_ACTOR),trackId:sourceId,name:'Full active recorded take <img src=x> &🙂',clipIds:[],active:true},b:TakeLane={...entityBase('take',HUMAN_ACTOR),trackId:sourceId,name:'Full inactive recorded take',clipIds:[],active:false};laneIds=[a.id,b.id];p.takeLanes={[a.id]:a,[b.id]:b};
    const makeClip=(takeLaneId?:string):AudioClip=>({...entityBase('clip',HUMAN_ACTOR),trackId:sourceId,kind:'audio',name:'Full literal audio <img src=x> &🙂',color:'#765432',startTick:0,durationTicks:1920,muted:false,gainDb:-4.123456789,fadeIn:{durationTicks:12,curve:'equal-power'},fadeOut:{durationTicks:24,curve:'s-curve'},loopEnabled:false,takeLaneId,assetId:asset.id,sourceStartSample:17,sourceDurationSamples:80000,transposeSemitones:1.125,stretchMode:'stretch',reverse:true,warpMarkers:[]});
    const clips=[makeClip(a.id),makeClip(b.id),makeClip()];clipIds=clips.map(c=>c.id);p.clips=Object.fromEntries(clips.map(c=>[c.id,c]));p.tracks[sourceId].clipIds=[...clipIds];a.clipIds=[clipIds[0]];b.clipIds=[clipIds[1]];
    const first:CompSegment={...entityBase('comp',HUMAN_ACTOR),trackId:sourceId,takeLaneId:a.id,startTick:0,endTick:480},second:CompSegment={...entityBase('comp',HUMAN_ACTOR),trackId:sourceId,takeLaneId:b.id,startTick:960,endTick:1920};segmentIds=[first.id,second.id];p.compSegments={[first.id]:first,[second.id]:second};
  }
  function drift(id:string,mode:'track'|'parent'|'device'|'order'|'sends'|'peer'|'clip'|'lane'|'segment') {
    const cached=privateBranch(id),p=structuredClone(cached.current);
    if(mode==='track')p.tracks[sourceId].gainDb++;else if(mode==='parent')p.tracks[parentId!].name+=' drift';else if(mode==='device')p.devices[deviceId].bypassed=!p.devices[deviceId].bypassed;else if(mode==='order')p.trackOrder.reverse();else if(mode==='sends')Object.values(p.sends)[0].gainDb++;else if(mode==='peer')p.sidechains[peerId].busIndex++;else if(mode==='clip')p.clips[clipIds[0]].name+=' drift';else if(mode==='lane')p.takeLanes[laneIds[0]].name+=' drift';else p.compSegments[segmentIds[0]].endTick--;
    cached.current=p;
  }
  function expectedChanged(before:AIMuseProject,chosen=enabled) {
    const after=structuredClone(before),row=after.tracks[sourceId];row.compPlaybackEnabled=chosen;row.revision++;row.updatedAt=new Date().toISOString();row.updatedBy=HUMAN_ACTOR.id;return after;
  }
  function expectChanged(before:AIMuseProject,after:AIMuseProject,chosen=enabled) {
    const expected=expectedChanged(before,chosen);expect(JSON.parse(JSON.stringify(after.tracks))).toEqual(JSON.parse(JSON.stringify(expected.tracks)));expect(after.trackOrder).toEqual(before.trackOrder);
    for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
  }

  it("[603 baseline] admits only strict full comp context original track and explicit boolean",async()=>{
const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedAudioCompPlayback','expectedTrack','compPlaybackEnabled'].sort());
  });

  it("[603 baseline] captures detached full comp originals and exact producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=structuredClone(capture),producer=producerFunction(),value=producer(capture,h.project,h.variant,enabled);expect(value).toEqual(await request(id));expect(capture.track).toEqual(capture.context.tracks[sourceId]);expect(capture.context).toEqual(h.review.comparison.variantAudioCompPlaybackContext);expect(capture.review.observedProject).toBe(h.project);value.expectedAudioCompPlayback.clips[clipIds[0]].name+=' packet mutation';value.expectedTrack.name+=' packet mutation';expect(capture).toEqual(before);
  });

  it("[603 baseline] changes one HUMAN comp mode with actual capture history persistence and Main retained",async()=>{
const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),oldSnapshot=main().variants[id].snapshotAssetId,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length;const spy=vi.spyOn(projects as unknown as {applyBranchUnlocked(...args:unknown[]):Promise<unknown>},'applyBranchUnlocked');expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(spy).toHaveBeenCalledTimes(1);const tx=spy.mock.calls[0][1] as ProjectTransaction;expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.operations).toEqual([{kind:'track.update',trackId:sourceId,changes:{compPlaybackEnabled:true},expectedRevision:before.tracks[sourceId].revision,expectedAudioComp:captureAudioCompPlayback(before,sourceId)}]);const after=(await projects.getBranch(id))!;expectChanged(before,after);for(const key of retainedKeys)expect(main()[key],key).toEqual(beforeMain[key]);expect(main().tracks).toEqual(beforeMain.tracks);expect(main().trackOrder).toEqual(beforeMain.trackOrder);expect(main().sends).toEqual(beforeMain.sends);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls+1);const newSnapshot=main().variants[id].snapshotAssetId;expect(newSnapshot).not.toBe(oldSnapshot);const bytes=await snapshotBytes();(projects as unknown as {branches:Map<string,unknown>}).branches.delete(id);expectChanged(before,(await projects.getBranch(id))!);expect(await projects.undo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect((await projects.getBranch(id))!.tracks).toEqual(before.tracks);expect(await projects.redo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'});expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);expectChanged(before,(await projects.getBranch(id))!);expect(await snapshotBytes()).toEqual(bytes);
  });

  it("changes audio comp playback from explicit Off",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].compPlaybackEnabled=false;});enabled=true;const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,enabled))).toMatchObject({kind:'edit',result:{status:'committed'}});expectChanged(before,(await projects.getBranch(id))!);
  });

  it("changes audio comp playback from explicit On",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].compPlaybackEnabled=true;});enabled=false;const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,enabled))).toMatchObject({kind:'edit',result:{status:'committed'}});expectChanged(before,(await projects.getBranch(id))!);
  });

  it("enables an empty audio comp without inventing takes or clips",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].clipIds=[];p.clips={};p.takeLanes={};p.compSegments={};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectChanged(before,(await projects.getBranch(id))!);
  });

  it("enables audio comp with gaps inactive selected lane and unlaned clip retained",async()=>{
const id=await prepared(),before=(await projects.getBranch(id))!,h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId);expect(audioCompPlaybackSegments(capture.context,sourceId)).toHaveLength(2);expect(capture.context.takeLanes[laneIds[1]].active).toBe(false);expect(capture.context.compSegments[segmentIds[1]].startTick).toBe(960);expect(capture.context.clips[clipIds[2]].takeLaneId).toBeUndefined();expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,true))).toMatchObject({kind:'edit',result:{status:'committed'}});expectChanged(before,(await projects.getBranch(id))!);
  });

  it("disables after old overlapping comp edits while retaining all ranges",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].compPlaybackEnabled=true;p.compSegments[segmentIds[1]].startTick=240;});enabled=false;const id=await prepared(),before=(await projects.getBranch(id))!,h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId);expect(()=>audioCompPlaybackSegments(capture.context,sourceId)).toThrow(/overlap/);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,false))).toMatchObject({kind:'edit',result:{status:'committed'}});expectChanged(before,(await projects.getBranch(id))!);
  });

  it("refuses enabling comp with overlap whole subject",async()=>{
const id=await prepared(),cached=privateBranch(id),p=structuredClone(cached.current);p.compSegments[segmentIds[1]].startTick=240;cached.current=p;const h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId)).toThrow();await refuse(value,id);
  });

  it("refuses enabling comp with reverse-range whole subject",async()=>{
const id=await prepared(),cached=privateBranch(id),p=structuredClone(cached.current);p.compSegments[segmentIds[0]].endTick=0;cached.current=p;const h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId)).toThrow();await refuse(value,id);
  });

  it("refuses enabling comp with missing-lane whole subject",async()=>{
const id=await prepared(),cached=privateBranch(id),p=structuredClone(cached.current);p.compSegments[segmentIds[0]].takeLaneId='missing_lane';cached.current=p;const h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId)).toThrow();await refuse(value,id);
  });

  it("refuses enabling comp with missing-track-member whole subject",async()=>{
const id=await prepared(),cached=privateBranch(id),p=structuredClone(cached.current);p.tracks[sourceId].clipIds.pop();cached.current=p;const h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId)).toThrow();await refuse(value,id);
  });

  it("refuses enabling comp with missing-lane-member whole subject",async()=>{
const id=await prepared(),cached=privateBranch(id),p=structuredClone(cached.current);p.takeLanes[laneIds[0]].clipIds=[];cached.current=p;const h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId)).toThrow();await refuse(value,id);
  });

  it("refuses enabling comp with foreign-clip whole subject",async()=>{
const id=await prepared(),cached=privateBranch(id),p=structuredClone(cached.current);p.clips[clipIds[0]].trackId=newSourceId;cached.current=p;const h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId)).toThrow();await refuse(value,id);
  });

  it("refuses enabling comp with foreign-lane whole subject",async()=>{
const id=await prepared(),cached=privateBranch(id),p=structuredClone(cached.current);p.takeLanes[laneIds[0]].trackId=newSourceId;cached.current=p;const h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId)).toThrow();await refuse(value,id);
  });

  it("refuses enabling comp with selected-midi whole subject",async()=>{
const id=await prepared(),cached=privateBranch(id),p=structuredClone(cached.current);const clip=p.clips[clipIds[0]];p.clips[clip.id]={...entityBase('clip',HUMAN_ACTOR),id:clip.id,kind:'midi',trackId:sourceId,name:'Recorded MIDI in take',color:'#123456',startTick:0,durationTicks:1920,muted:false,gainDb:0,fadeIn:{durationTicks:0,curve:'linear'},fadeOut:{durationTicks:0,curve:'linear'},loopEnabled:false,takeLaneId:laneIds[0],notes:{},noteOrder:[],controls:{},controlOrder:[],pitchBends:{},pitchBendOrder:[]};cached.current=p;const h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId)).toThrow();await refuse(value,id);
  });

  it("refuses enabling comp with duplicate-track-members whole subject",async()=>{
const id=await prepared(),cached=privateBranch(id),p=structuredClone(cached.current);p.tracks[sourceId].clipIds.push(clipIds[0]);cached.current=p;const h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId)).toThrow();await refuse(value,id);
  });

  it("refuses enabling comp with duplicate-lane-members whole subject",async()=>{
const id=await prepared(),cached=privateBranch(id),p=structuredClone(cached.current);p.takeLanes[laneIds[0]].clipIds.push(clipIds[0]);cached.current=p;const h=await local(id),capture=captureFunction(),value=await request(id);expect(()=>capture(h.review,h.project,h.variant,sourceId)).toThrow();await refuse(value,id);
  });

  it("refuses non-audio instrument comp mode without effects",async()=>{
const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction();value.expectedTrack={...value.expectedTrack,kind:"instrument"};value.expectedAudioCompPlayback.tracks[sourceId]={...value.expectedTrack};h.review.comparison.variantAudioCompPlaybackContext=value.expectedAudioCompPlayback;expect(()=>capture(h.review,h.project,h.variant,sourceId)).toThrow();await refuse(value,id);
  });

  it("refuses non-audio midi comp mode without effects",async()=>{
const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction();value.expectedTrack={...value.expectedTrack,kind:"midi"};value.expectedAudioCompPlayback.tracks[sourceId]={...value.expectedTrack};h.review.comparison.variantAudioCompPlaybackContext=value.expectedAudioCompPlayback;expect(()=>capture(h.review,h.project,h.variant,sourceId)).toThrow();await refuse(value,id);
  });

  it("refuses non-audio aux comp mode without effects",async()=>{
const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction();value.expectedTrack={...value.expectedTrack,kind:"aux"};value.expectedAudioCompPlayback.tracks[sourceId]={...value.expectedTrack};h.review.comparison.variantAudioCompPlaybackContext=value.expectedAudioCompPlayback;expect(()=>capture(h.review,h.project,h.variant,sourceId)).toThrow();await refuse(value,id);
  });

  it("refuses non-audio folder comp mode without effects",async()=>{
const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction();value.expectedTrack={...value.expectedTrack,kind:"folder"};value.expectedAudioCompPlayback.tracks[sourceId]={...value.expectedTrack};h.review.comparison.variantAudioCompPlaybackContext=value.expectedAudioCompPlayback;expect(()=>capture(h.review,h.project,h.variant,sourceId)).toThrow();await refuse(value,id);
  });

  it("refuses non-audio master comp mode without effects",async()=>{
const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction();value.expectedTrack={...value.expectedTrack,kind:"master"};value.expectedAudioCompPlayback.tracks[sourceId]={...value.expectedTrack};h.review.comparison.variantAudioCompPlaybackContext=value.expectedAudioCompPlayback;expect(()=>capture(h.review,h.project,h.variant,sourceId)).toThrow();await refuse(value,id);
  });

  it("refuses strict comp mode missing",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),value=await request(id),invalid:unknown=undefined;expect(()=>producer(capture,h.project,h.variant,invalid as boolean)).toThrow();await refuse({...value,compPlaybackEnabled:invalid},id);
  });

  it("refuses strict comp mode zero",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),value=await request(id),invalid:unknown=0;expect(()=>producer(capture,h.project,h.variant,invalid as boolean)).toThrow();await refuse({...value,compPlaybackEnabled:invalid},id);
  });

  it("refuses strict comp mode one",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),value=await request(id),invalid:unknown=1;expect(()=>producer(capture,h.project,h.variant,invalid as boolean)).toThrow();await refuse({...value,compPlaybackEnabled:invalid},id);
  });

  it("refuses strict comp mode string true",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),value=await request(id),invalid:unknown='true';expect(()=>producer(capture,h.project,h.variant,invalid as boolean)).toThrow();await refuse({...value,compPlaybackEnabled:invalid},id);
  });

  it("refuses strict comp mode Comp string",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),value=await request(id),invalid:unknown='comp';expect(()=>producer(capture,h.project,h.variant,invalid as boolean)).toThrow();await refuse({...value,compPlaybackEnabled:invalid},id);
  });

  it("refuses strict comp mode Legacy string",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),value=await request(id),invalid:unknown='legacy';expect(()=>producer(capture,h.project,h.variant,invalid as boolean)).toThrow();await refuse({...value,compPlaybackEnabled:invalid},id);
  });

  it("refuses strict comp mode null",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),value=await request(id),invalid:unknown=null;expect(()=>producer(capture,h.project,h.variant,invalid as boolean)).toThrow();await refuse({...value,compPlaybackEnabled:invalid},id);
  });

  it("refuses strict comp mode array",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),value=await request(id),invalid:unknown=[];expect(()=>producer(capture,h.project,h.variant,invalid as boolean)).toThrow();await refuse({...value,compPlaybackEnabled:invalid},id);
  });

  it("refuses strict comp mode object",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),value=await request(id),invalid:unknown={};expect(()=>producer(capture,h.project,h.variant,invalid as boolean)).toThrow();await refuse({...value,compPlaybackEnabled:invalid},id);
  });

  it("refuses effective unchanged implicit Legacy comp mode",async()=>{
changeStoredMain(p=>{delete p.tracks[sourceId].compPlaybackEnabled; });const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),value=await request(id);expect(()=>producer(capture,h.project,h.variant,false)).toThrow();await refuse({...value,compPlaybackEnabled:false},id);
  });

  it("refuses effective unchanged explicit Off comp mode",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].compPlaybackEnabled=false; });const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),value=await request(id);expect(()=>producer(capture,h.project,h.variant,false)).toThrow();await refuse({...value,compPlaybackEnabled:false},id);
  });

  it("refuses effective unchanged explicit On comp mode",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].compPlaybackEnabled=true; });const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),value=await request(id);expect(()=>producer(capture,h.project,h.variant,true)).toThrow();await refuse({...value,compPlaybackEnabled:true},id);
  });

  it('rejects every caller-only authority key before effects', async () => {
    const id = await prepared();
    const extras = {
      actor: 'forged', operations: 'forged', expectedAudioComp: 'forged',
      expectedRevision: 'forged', trackId: 'forged', clips: 'forged',
      takeLanes: 'forged', compSegments: 'forged', active: 'forged',
      startTick: 'forged', endTick: 'forged', routing: 'forged',
      armed: 'forged', frozen: 'forged',
    };
    const packet = withRejectedAuthority(await request(id), extras);
    await refuse(packet, id);
  });














  it("requires exact comp playback track name originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedTrack.name+=' forged';await refuse(value,id);
  });

  it("requires exact comp playback track creation originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedTrack.createdAt='2026-10-15T10:00:00.000Z';await refuse(value,id);
  });

  it("requires exact comp playback track revision originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedTrack.revision++;await refuse(value,id);
  });

  it("requires exact comp playback context project originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedAudioCompPlayback.id='forged_project';await refuse(value,id);
  });

  it("requires exact comp playback context creation originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedAudioCompPlayback.createdAt='2026-10-15T10:00:00.000Z';await refuse(value,id);
  });

  it("requires exact comp playback full clip name originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedAudioCompPlayback.clips[clipIds[0]].name+=' forged';await refuse(value,id);
  });

  it("requires exact comp playback full clip precision originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedAudioCompPlayback.clips[clipIds[0]].gainDb++;await refuse(value,id);
  });

  it("requires exact comp playback full take name originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedAudioCompPlayback.takeLanes[laneIds[0]].name+=' forged';await refuse(value,id);
  });

  it("requires exact comp playback full segment metadata originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedAudioCompPlayback.compSegments[segmentIds[0]].updatedBy='forged';await refuse(value,id);
  });

  it("requires exact comp playback unrelated full track originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedAudioCompPlayback.tracks[newSourceId].name+=' forged';await refuse(value,id);
  });

  it("requires exact comp playback missing clip originals",async()=>{
const id=await prepared(),value=await request(id);delete value.expectedAudioCompPlayback.clips[clipIds[0]];await refuse(value,id);
  });

  it("requires exact comp playback missing take originals",async()=>{
const id=await prepared(),value=await request(id);delete value.expectedAudioCompPlayback.takeLanes[laneIds[0]];await refuse(value,id);
  });

  it("requires exact comp playback missing segment originals",async()=>{
const id=await prepared(),value=await request(id);delete value.expectedAudioCompPlayback.compSegments[segmentIds[0]];await refuse(value,id);
  });

  it("requires exact comp playback extra context originals",async()=>{
const id=await prepared(),value=await request(id);Object.assign(value.expectedAudioCompPlayback,{actor:'forged'});await refuse(value,id);
  });

  it("requires exact comp playback own-map identity originals",async()=>{
const id=await prepared(),value=await request(id);value.expectedAudioCompPlayback.clips[clipIds[0]].id='forged_clip';await refuse(value,id);
  });

  it("withholds comp context when full original identity is inconsistent",async()=>{
const id=await prepared(),branch=(await projects.getBranch(id))!,build=common.buildHumanVariantAudioCompPlaybackContext;expect(typeof build).toBe('function');branch.takeLanes[laneIds[0]].id='wrong';expect(build(branch)).toBeUndefined();
  });

  it("refuses current comp playback track drift",async()=>{
const id=await prepared(),value=await request(id);drift(id,"track");await refuse(value,id);
  });

  it("refuses current comp playback parent drift",async()=>{
const id=await prepared(),value=await request(id);drift(id,"parent");await refuse(value,id);
  });

  it("refuses current comp playback device drift",async()=>{
const id=await prepared(),value=await request(id);drift(id,"device");await refuse(value,id);
  });

  it("refuses current comp playback order drift",async()=>{
const id=await prepared(),value=await request(id);drift(id,"order");await refuse(value,id);
  });

  it("refuses current comp playback sends drift",async()=>{
const id=await prepared(),value=await request(id);drift(id,"sends");await refuse(value,id);
  });

  it("refuses current comp playback peer drift",async()=>{
const id=await prepared(),value=await request(id);drift(id,"peer");await refuse(value,id);
  });

  it("refuses current comp playback clip drift",async()=>{
const id=await prepared(),value=await request(id);drift(id,"clip");await refuse(value,id);
  });

  it("refuses current comp playback lane drift",async()=>{
const id=await prepared(),value=await request(id);drift(id,"lane");await refuse(value,id);
  });

  it("refuses current comp playback segment drift",async()=>{
const id=await prepared(),value=await request(id);drift(id,"segment");await refuse(value,id);
  });

  it("producer pins comp playback projectName scope",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction();capture.projectName+=' drift';expect(()=>producer(capture,h.project,h.variant,true)).toThrow();
  });

  it("producer pins comp playback variantName scope",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction();capture.variantName+=' drift';expect(()=>producer(capture,h.project,h.variant,true)).toThrow();
  });

  it("producer pins comp playback track scope",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction();capture.track.name+=' drift';expect(()=>producer(capture,h.project,h.variant,true)).toThrow();
  });

  it("producer pins comp playback context scope",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction();capture.context.takeLanes[laneIds[0]].name+=' drift';expect(()=>producer(capture,h.project,h.variant,true)).toThrow();
  });

  it("producer pins comp playback review-context scope",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction();capture.review.comparison.variantAudioCompPlaybackContext!.clips[clipIds[0]].name+=' drift';expect(()=>producer(capture,h.project,h.variant,true)).toThrow();
  });

  it("producer pins comp playback project-creation scope",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction();const p={...h.project,createdAt:'2026-10-15T10:00:00.000Z'};expect(()=>producer(capture,p,h.variant,true)).toThrow();
  });

  it("producer pins comp playback variant-creation scope",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction();const variant={...h.variant,createdAt:'2026-10-15T10:00:00.000Z'};expect(()=>producer(capture,h.project,variant,true)).toThrow();
  });

  it("producer pins comp playback variant-revision scope",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction();const variant={...h.variant,revision:h.variant.revision+1};expect(()=>producer(capture,h.project,variant,true)).toThrow();
  });

  it("producer pins comp playback missing-context scope",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction();delete capture.review.comparison.variantAudioCompPlaybackContext;expect(()=>producer(capture,h.project,h.variant,true)).toThrow();
  });




  it("refuses queued parent drift at comp playback admission",async()=>{
const id=await prepared(),value=await request(id),beforeMain=structuredClone(main()),beforeBytes=await snapshotBytes(),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,prepareCount=audio.prepareProject.mock.calls.length,queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,"parent");});const pending=projects.manageHumanVariants(value);await Promise.resolve();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);expect(main()).toEqual(beforeMain);expect(writes.mock.calls).toHaveLength(writeCount);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount);expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount);expect(await snapshotBytes()).toEqual(beforeBytes);
  });



  it("preserves late comp playback snapshot parent drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"parent");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectChanged(before,candidate);
  });

  it("preserves late comp playback snapshot peer drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"peer");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectChanged(before,candidate);
  });

  it("preserves late comp playback snapshot Main drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectChanged(before,candidate);
  });

  it("preserves late comp playback graph parent drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"parent");};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectChanged(before,candidate);
  });

  it("preserves late comp playback graph peer drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"peer");};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectChanged(before,candidate);
  });

  it("preserves late comp playback graph Main drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectChanged(before,candidate);
  });

  it("allows only one simultaneous captured comp playback mode commit",async()=>{
const id=await prepared(),value=await request(id),results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision+1);
  });

  it("captures all123 complete track originals and retains every peer",async()=>{
changeStoredMain(p=>{for(let i=0;i<118;i++){const row=createTrack('audio','Recorded peer '+i,'#123456',HUMAN_ACTOR);p.tracks[row.id]=row;p.trackOrder.push(row.id);}});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=(await projects.getBranch(id))!;expect(Object.keys(capture.context.tracks)).toHaveLength(123);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,enabled))).toMatchObject({kind:'edit',result:{status:'committed'}});expectChanged(before,(await projects.getBranch(id))!);
  });

  it("uses captured branch comp playback originals when Main differs",async()=>{
const id=await prepared();changeStoredMain(p=>{p.trackOrder.reverse();p.tracks[sourceId].name+=' Main';});const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=(await projects.getBranch(id))!;expect(capture.context.tracks[sourceId].name).not.toBe(h.project.tracks[sourceId].name);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,enabled))).toMatchObject({kind:'edit',result:{status:'committed'}});expectChanged(before,(await projects.getBranch(id))!);expect(main().tracks).toEqual(h.project.tracks);expect(main().trackOrder).toEqual(h.project.trackOrder);
  });

  it("preserves armed frozen collapse monitor input and MIDI references while changing comp mode",async()=>{
changeStoredMain(p=>{const row=p.tracks[sourceId];row.armed=true;row.frozen=true;row.collapsed=true;row.routing={...row.routing,inputDeviceId:'Recorded input <img src=x> &🙂',inputChannels:[0,7,0],midiInputDeviceId:'Recorded MIDI input',midiOutputDeviceId:'Recorded MIDI output',monitor:'on'};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectChanged(before,(await projects.getBranch(id))!);
  });

  it("keeps nested audio parent and complete musical references on comp mode change",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].parentId=parentId!;p.tracks[parentId!].childTrackIds=[sourceId];p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);p.tracks[sourceId].armed=true;p.tracks[sourceId].frozen=true;p.tracks[sourceId].collapsed=true;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectChanged(before,(await projects.getBranch(id))!);
  });

  it("capture does not mutate or alias complete comp comparison originals",async()=>{
const id=await prepared(),h=await local(id),before=structuredClone(h.review.comparison),capture=captureFunction()(h.review,h.project,h.variant,sourceId);expect(h.review.comparison).toEqual(before);h.review.comparison.variantAudioCompPlaybackContext!.compSegments[segmentIds[0]].endTick--;expect(capture.context.compSegments[segmentIds[0]].endTick).toBe(before.variantAudioCompPlaybackContext!.compSegments[segmentIds[0]].endTick);expect(capture.review.comparison).toEqual(before);
  });

  it("strict boolean predicate never infers a comp mode",async()=>{
const id=await prepared(),value=await request(id),predicate=common.isHumanVariantAudioCompPlaybackEditEligible;expect(typeof predicate).toBe('function');expect(predicate(value.expectedAudioCompPlayback,value.expectedTrack,'true' as unknown as boolean)).toBe(false);
  });

});
