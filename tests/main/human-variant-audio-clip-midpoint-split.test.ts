import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AIMuseProjectSchema, validateProjectIntegrity, createProject, entityBase, HUMAN_ACTOR, createTrack, ticksToSamples, type AIMuseProject, type ProjectTransaction, type Send, type SidechainRoute, type AudioClip, type TakeLane, type CompSegment, type MediaAsset } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type AudioClipMidpointSplitRequest = Extract<common.HumanVariantRequest, { action: 'split-audio-clip-midpoint' }>;
const originalAtomicWrite = persistence.atomicWriteFile;
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant audio clip midpoint split', () => {
  let root: string, serial = 0, projectId: string, peerId: string, sourceId: string, newSourceId: string, sourceFile: string, deviceId: string, parentId: string | null, laneIds: string[], clipIds: string[], segmentIds: string[], selectedClipId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_AUDIO_CLIP_MIDPOINT_SPLIT_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T10:00:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-audio-midpoint-split-')); await mkdir(root, { recursive: true });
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
  const prepared = async () => { validateProjectIntegrity(main()); return (await projects.createBranch(projectId, 'audio clip midpoint proposal', HUMAN_ACTOR)).variantId; };
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function snapshotContext(p: AIMuseProject) { return AIMuseProjectSchema.pick({ id:true, createdAt:true, tracks:true, clips:true, takeLanes:true, compSegments:true, assets:true, settings:true, tempoEvents:true, tempoOrder:true }).strict().parse({id:p.id,createdAt:p.createdAt,tracks:p.tracks,clips:p.clips,takeLanes:p.takeLanes,compSegments:p.compSegments,assets:p.assets,settings:p.settings,tempoEvents:p.tempoEvents,tempoOrder:p.tempoOrder}); }
  async function request(id:string):Promise<AudioClipMidpointSplitRequest> {
    const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
    return {action:'split-audio-clip-midpoint',...frame(id),expectedComparison:comparison.comparisonCapture,expectedAudioClipMidpointSplit:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedClip:AIMuseProjectSchema.shape.clips.valueType.options[0].parse(context.clips[selectedClipId])};
  }
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){const fn=model.captureVariantAudioClipMidpointSplitDraft;expect(typeof fn).toBe('function');return fn;}
  function producerFunction(){const fn=model.variantAudioClipMidpointSplitRequest;expect(typeof fn).toBe('function');return fn;}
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
    const makeClip=(takeLaneId?:string):AudioClip=>({...entityBase('clip',HUMAN_ACTOR),trackId:sourceId,kind:'audio',name:'Full literal audio <img src=x> &🙂',color:'#765432',startTick:0,durationTicks:1920,muted:false,gainDb:-4.123456789,fadeIn:{durationTicks:12,curve:'equal-power'},fadeOut:{durationTicks:24,curve:'s-curve'},loopEnabled:false,takeLaneId,assetId:asset.id,sourceStartSample:17,sourceDurationSamples:80000,transposeSemitones:1.125,stretchMode:'repitch',reverse:true,warpMarkers:[]});
    const clips=[makeClip(a.id),makeClip(b.id),makeClip()];clipIds=clips.map(c=>c.id);selectedClipId=clipIds[0];p.clips=Object.fromEntries(clips.map(c=>[c.id,c]));p.tracks[sourceId].clipIds=[...clipIds];a.clipIds=[clipIds[0]];b.clipIds=[clipIds[1]];
    const first:CompSegment={...entityBase('comp',HUMAN_ACTOR),trackId:sourceId,takeLaneId:a.id,startTick:0,endTick:480},second:CompSegment={...entityBase('comp',HUMAN_ACTOR),trackId:sourceId,takeLaneId:b.id,startTick:960,endTick:1920};segmentIds=[first.id,second.id];p.compSegments={[first.id]:first,[second.id]:second};
  }
  function drift(id:string,mode:'track'|'parent'|'device'|'order'|'sends'|'peer'|'clip'|'lane'|'segment'|'asset'|'settings'|'tempo') {
    const cached=privateBranch(id),p=structuredClone(cached.current);
    if(mode==='track')p.tracks[sourceId].gainDb++;else if(mode==='parent')p.tracks[parentId!].name+=' drift';else if(mode==='device')p.devices[deviceId].bypassed=!p.devices[deviceId].bypassed;else if(mode==='order')p.trackOrder.reverse();else if(mode==='sends')Object.values(p.sends)[0].gainDb++;else if(mode==='peer')p.sidechains[peerId].busIndex++;else if(mode==='clip')p.clips[clipIds[0]].name+=' drift';else if(mode==='lane')p.takeLanes[laneIds[0]].name+=' drift';else if(mode==='asset')p.assets[(p.clips[selectedClipId]as AudioClip).assetId].sampleRate=44100;else if(mode==='settings')p.settings.sampleRate=96000;else if(mode==='tempo')p.tempoEvents[p.tempoOrder[0]].bpm++;else p.compSegments[segmentIds[0]].endTick--;
    cached.current=p;
  }
  function expectSplit(before:AIMuseProject,after:AIMuseProject) {
    const clip=before.clips[selectedClipId] as AudioClip,left=after.clips[selectedClipId] as AudioClip,newIds=Object.keys(after.clips).filter(id=>!Object.hasOwn(before.clips,id));
    expect(newIds).toHaveLength(1);const right=after.clips[newIds[0]] as AudioClip,offset=Math.floor(clip.durationTicks/2),sourceEnd=clip.sourceStartSample+clip.sourceDurationSamples;
    const consumed=Math.round((ticksToSamples(before,clip.startTick+offset)-ticksToSamples(before,clip.startTick))*before.assets[clip.assetId].sampleRate!/before.settings.sampleRate*2**(clip.transposeSemitones/12));
    expect(left).toEqual({...clip,revision:clip.revision+1,updatedAt:new Date().toISOString(),updatedBy:HUMAN_ACTOR.id,durationTicks:offset,sourceStartSample:clip.reverse?sourceEnd-consumed:clip.sourceStartSample,sourceDurationSamples:consumed,fadeOut:{...clip.fadeOut,durationTicks:0}});
    expect(right).toEqual({...clip,id:right.id,revision:0,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),createdBy:HUMAN_ACTOR.id,updatedBy:HUMAN_ACTOR.id,name:clip.name+' (right)',startTick:clip.startTick+offset,durationTicks:clip.durationTicks-offset,sourceStartSample:clip.reverse?clip.sourceStartSample:clip.sourceStartSample+consumed,sourceDurationSamples:clip.sourceDurationSamples-consumed,fadeIn:{...clip.fadeIn,durationTicks:0}});
    const tracks=structuredClone(before.tracks),lanes=structuredClone(before.takeLanes),source=tracks[sourceId];source.clipIds.splice(source.clipIds.indexOf(clip.id)+1,0,right.id);
    if(clip.takeLaneId){const lane=lanes[clip.takeLaneId];lane.clipIds.splice(lane.clipIds.indexOf(clip.id)+1,0,right.id);}
    expect(after.tracks).toEqual(tracks);expect(after.takeLanes).toEqual(lanes);expect(after.trackOrder).toEqual(before.trackOrder);
    for(const[id,original]of Object.entries(before.clips))if(id!==selectedClipId)expect(after.clips[id]).toEqual(original);
    for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
    return {left,right,offset,consumed};
  }

  it("[613 baseline] admits seven strict full audio midpoint split originals",async()=>{
    const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedAudioClipMidpointSplit','expectedTrack','expectedClip'].sort());
  });
  it("[613 baseline] captures detached complete audio split originals and exact producer",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),before=structuredClone(capture),value=producerFunction()(capture,h.project,h.variant);expect(value).toEqual(await request(id));expect(capture.clip).toEqual(capture.context.clips[selectedClipId]);expect(capture.track).toEqual(capture.context.tracks[sourceId]);expect(capture.context).toEqual(h.review.comparison.variantAudioClipMidpointSplitContext);value.expectedClip.gainDb++;value.expectedAudioClipMidpointSplit.takeLanes[laneIds[0]].name+=' mutation';value.expectedAudioClipMidpointSplit.assets[value.expectedClip.assetId].sampleRate=44100;value.expectedAudioClipMidpointSplit.settings.metronomeEnabled=!value.expectedAudioClipMidpointSplit.settings.metronomeEnabled;value.expectedAudioClipMidpointSplit.tempoEvents[value.expectedAudioClipMidpointSplit.tempoOrder[0]].bpm++;expect(capture).toEqual(before);
  });
  it("[613 baseline] splits one HUMAN audio midpoint with canonical history persistence and Main retained",async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),oldSnapshot=main().variants[id].snapshotAssetId,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,spy=vi.spyOn(projects as unknown as {applyBranchUnlocked(...args:unknown[]):Promise<unknown>},'applyBranchUnlocked');expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(spy).toHaveBeenCalledTimes(1);const tx=spy.mock.calls[0][1]as ProjectTransaction;expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.operations).toHaveLength(1);const op=tx.operations[0];expect(op.kind).toBe('clip.split');if(op.kind!=='clip.split')throw new Error('Expected split');const original=before.clips[selectedClipId];expect(op.clipId).toBe(selectedClipId);expect(op.tick).toBe(original.startTick+Math.floor(original.durationTicks/2));expect(op.expectedRevision).toBe(original.revision);expect(op.preserveSource).toBe(true);expect(op.preserveMidiState).toBeUndefined();expect(op.rightClip).toEqual({...original,id:op.rightClip.id,name:original.name+' (right)',revision:0,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),createdBy:HUMAN_ACTOR.id,updatedBy:HUMAN_ACTOR.id});expect(Object.hasOwn(before.clips,op.rightClip.id)).toBe(false);const after=(await projects.getBranch(id))!;expectSplit(before,after);for(const key of retainedKeys)expect(main()[key],key).toEqual(beforeMain[key]);for(const key of['clips','takeLanes','tracks','sends']as const)expect(main()[key]).toEqual(beforeMain[key]);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls+1);const newSnapshot=main().variants[id].snapshotAssetId;expect(newSnapshot).not.toBe(oldSnapshot);const bytes=await snapshotBytes();(projects as unknown as {branches:Map<string,unknown>}).branches.delete(id);expectSplit(before,(await projects.getBranch(id))!);expect(await projects.undo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);const undone=(await projects.getBranch(id))!;expect(undone.clips).toEqual(before.clips);expect(undone.tracks).toEqual(before.tracks);expect(undone.takeLanes).toEqual(before.takeLanes);expect(await projects.redo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'});expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);const redone=(await projects.getBranch(id))!;for(const key of['clips','tracks','takeLanes','compSegments']as const)expect(redone[key]).toEqual(after[key]);expect(await snapshotBytes()).toEqual(bytes);
  });
  it("splits trimmed forward WAV at the recorded midpoint",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as AudioClip;clip.reverse=false;clip.transposeSemitones=0;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.consumed).toBe(24000);expect(parts.left.sourceDurationSamples+parts.right.sourceDurationSamples).toBe(80000);expect(parts.left.sourceStartSample).toBe(17);expect(parts.right.sourceStartSample).toBe(24017);
  });
  it("splits trimmed reverse WAV at the recorded midpoint",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as AudioClip;clip.reverse=true;clip.transposeSemitones=0;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.consumed).toBe(24000);expect(parts.left.sourceDurationSamples+parts.right.sourceDurationSamples).toBe(80000);expect(parts.left.sourceStartSample).toBe(56017);expect(parts.right.sourceStartSample).toBe(17);
  });
  it("splits exact 2 audio ticks at the derived floor midpoint",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as AudioClip;clip.durationTicks=2;clip.fadeIn.durationTicks=0;clip.fadeOut.durationTicks=0;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.left.durationTicks).toBe(1);expect(parts.right.durationTicks).toBe(1);
  });
  it("splits exact 3 audio ticks at the derived floor midpoint",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as AudioClip;clip.durationTicks=3;clip.fadeIn.durationTicks=0;clip.fadeOut.durationTicks=0;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.left.durationTicks).toBe(1);expect(parts.right.durationTicks).toBe(2);
  });
  it("splits exact 1921 audio ticks at the derived floor midpoint",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as AudioClip;clip.durationTicks=1921;clip.fadeIn.durationTicks=0;clip.fadeOut.durationTicks=0;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.left.durationTicks).toBe(960);expect(parts.right.durationTicks).toBe(961);
  });
  it("converts 44100 Hz source at project rate 44100 without changing source metadata",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as AudioClip;clip.transposeSemitones=0;p.assets[clip.assetId].sampleRate=44100;p.settings.sampleRate=44100;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.consumed).toBe(22050);
  });
  it("converts 44100 Hz source at project rate 48000 without changing source metadata",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as AudioClip;clip.transposeSemitones=0;p.assets[clip.assetId].sampleRate=44100;p.settings.sampleRate=48000;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.consumed).toBe(22050);
  });
  it("converts 44100 Hz source at project rate 96000 without changing source metadata",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as AudioClip;clip.transposeSemitones=0;p.assets[clip.assetId].sampleRate=44100;p.settings.sampleRate=96000;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.consumed).toBe(22050);
  });
  it("accepts supported WAV metadata rate boundary 8000",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as AudioClip;clip.transposeSemitones=0;clip.sourceDurationSamples=200000;p.assets[clip.assetId].durationSamples=250000;p.assets[clip.assetId].sampleRate=8000;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.consumed).toBe(4000);
  });
  it("accepts supported WAV metadata rate boundary 192000",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as AudioClip;clip.transposeSemitones=0;clip.sourceDurationSamples=200000;p.assets[clip.assetId].durationSamples=250000;p.assets[clip.assetId].sampleRate=192000;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.consumed).toBe(96000);
  });
  it("retains audio transposition boundary -48 in exact sample partition",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as AudioClip;clip.transposeSemitones=-48;clip.sourceDurationSamples=1000000;p.assets[clip.assetId].durationSamples=2000000;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.consumed).toBe(1500);
  });
  it("retains audio transposition boundary 48 in exact sample partition",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as AudioClip;clip.transposeSemitones=48;clip.sourceDurationSamples=1000000;p.assets[clip.assetId].durationSamples=2000000;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.consumed).toBe(384000);
  });
  it("uses absolute rounded tempo-ramp sample positions at a nonzero source clip start",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as AudioClip;clip.startTick=480;clip.transposeSemitones=0;for(const row of Object.values(p.clips))delete row.takeLaneId;p.takeLanes={};p.compSegments={};const first=p.tempoEvents[p.tempoOrder[0]];first.tick=0;first.bpm=120;first.curve='linear';const second={...entityBase('tempo',HUMAN_ACTOR),tick:3840,bpm:240,curve:'step' as const};p.tempoEvents[second.id]=second;p.tempoOrder.push(second.id);});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.consumed).toBe(Math.round(48000*2*Math.log(1.375))-Math.round(48000*2*Math.log(1.125)));expect(parts.consumed).not.toBe(Math.round(48000*2*Math.log(1.375/1.125)));expect(parts.left.takeLaneId).toBeUndefined();expect(parts.right.takeLaneId).toBeUndefined();
  });
  it("reviews derived source intervals without future clip or editor identity authority",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),preview=common.humanVariantAudioClipMidpointSplitSourcePreview(capture.context,capture.clip);expect(preview).toEqual({clipId:selectedClipId,splitTick:960,leftDurationTicks:960,rightDurationTicks:960,sourceFramesConsumed:Math.round(24000*2**(1.125/12)),leftSourceStartSample:80017-Math.round(24000*2**(1.125/12)),leftSourceDurationSamples:Math.round(24000*2**(1.125/12)),rightSourceStartSample:17,rightSourceDurationSamples:80000-Math.round(24000*2**(1.125/12)),rightClipName:capture.clip.name+' (right)'});expect(Object.keys(preview).some(key=>/revision|created|updated|rightClipId/i.test(key))).toBe(false);
  });
  it("accepts absent optional source duration metadata without changing the captured asset",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as AudioClip;delete p.assets[clip.assetId].durationSamples;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.consumed).toBeGreaterThan(0);
  });
  it("retains clip flags and recorded source metadata with audio Comp mode enabled",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as AudioClip;p.assets[clip.assetId].source='recording';p.assets[clip.assetId].channels=7;clip.loopLengthTicks=777;clip.muted=true;p.tracks[sourceId].compPlaybackEnabled=true;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.left.loopLengthTicks).toBe(777);expect(parts.right.loopLengthTicks).toBe(777);expect(parts.right.muted).toBe(true);
  });
  it("preserves ordered sibling clips and inactive take flags during insertion",async()=>{
    changeStoredMain(p=>{p.takeLanes[laneIds[0]].active=false;p.takeLanes[laneIds[1]].active=true;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!,parts=expectSplit(before,after);expect(after.takeLanes[laneIds[0]].clipIds).toEqual([selectedClipId,parts.right.id]);expect(after.tracks[sourceId].clipIds).toEqual([selectedClipId,parts.right.id,...clipIds.slice(1)]);
  });
  it("withholds captured audio midpoint looping",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;clip.loopEnabled=true;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint one tick",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;clip.durationTicks=1;clip.fadeIn.durationTicks=0;clip.fadeOut.durationTicks=0;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint unsafe end",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;clip.startTick=Number.MAX_SAFE_INTEGER-1000;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint fade in crosses midpoint",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;clip.fadeIn.durationTicks=961;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint fade out crosses midpoint",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;clip.fadeOut.durationTicks=961;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint automatic right name too long",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;clip.name='界'.repeat(193);context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint stretch mode",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;clip.stretchMode='stretch';context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint warp markers",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;clip.warpMarkers=[{...entityBase('warp',HUMAN_ACTOR),sourceSample:24,projectTick:24}];context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint unsafe source start",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;clip.sourceStartSample=Number.MAX_SAFE_INTEGER;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint unsafe source duration",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;clip.sourceDurationSamples=Number.MAX_SAFE_INTEGER+1;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint unsafe source end",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;clip.sourceStartSample=Number.MAX_SAFE_INTEGER-50;clip.sourceDurationSamples=100;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint source exceeds metadata",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;clip.sourceDurationSamples=96000;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint cut exhausts source",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;clip.sourceDurationSamples=1;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint cut rounds to zero source frames",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;clip.durationTicks=2;clip.fadeIn.durationTicks=0;clip.fadeOut.durationTicks=0;clip.transposeSemitones=-48;context.assets[clip.assetId].sampleRate=8000;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint missing source asset",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;delete context.assets[clip.assetId];context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint non audio asset",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;context.assets[clip.assetId].kind='midi';context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint non WAV asset",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;context.assets[clip.assetId].mimeType='audio/flac';context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint missing source rate",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;delete context.assets[clip.assetId].sampleRate;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint source rate below range",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;context.assets[clip.assetId].sampleRate=7999;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint source rate above range",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;context.assets[clip.assetId].sampleRate=192001;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint unsafe asset duration",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;context.assets[clip.assetId].durationSamples=Number.MAX_SAFE_INTEGER+1;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint missing tempo order",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;context.tempoOrder=[];context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint duplicate tempo order",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;context.tempoOrder.push(context.tempoOrder[0]);context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint unknown tempo order",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;context.tempoOrder=['unknown_tempo'];context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint unsafe tempo tick",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;context.tempoEvents[context.tempoOrder[0]].tick=Number.MAX_SAFE_INTEGER+1;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured audio midpoint unsafe absolute sample positions",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedAudioClipMidpointSplit;clip.startTick=Number.MAX_SAFE_INTEGER-2000;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(context,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=structuredClone(context);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds nonreciprocal audio midpoint missing membership",async()=>{
    const id=await prepared(),value=await request(id);value.expectedAudioClipMidpointSplit.takeLanes[laneIds[0]].clipIds=[];expect(common.isHumanVariantAudioClipMidpointSplitEligible(value.expectedAudioClipMidpointSplit,value.expectedTrack,value.expectedClip)).toBe(false);await refuse(value,id);
  });
  it("withholds nonreciprocal audio midpoint duplicate membership",async()=>{
    const id=await prepared(),value=await request(id);value.expectedAudioClipMidpointSplit.takeLanes[laneIds[0]].clipIds.push(selectedClipId);expect(common.isHumanVariantAudioClipMidpointSplitEligible(value.expectedAudioClipMidpointSplit,value.expectedTrack,value.expectedClip)).toBe(false);await refuse(value,id);
  });
  it("withholds nonreciprocal audio midpoint foreign membership",async()=>{
    const id=await prepared(),value=await request(id);value.expectedAudioClipMidpointSplit.takeLanes[laneIds[0]].trackId=newSourceId;expect(common.isHumanVariantAudioClipMidpointSplitEligible(value.expectedAudioClipMidpointSplit,value.expectedTrack,value.expectedClip)).toBe(false);await refuse(value,id);
  });
  it("withholds nonreciprocal audio midpoint two memberships",async()=>{
    const id=await prepared(),value=await request(id);value.expectedAudioClipMidpointSplit.takeLanes[laneIds[1]].clipIds.push(selectedClipId);expect(common.isHumanVariantAudioClipMidpointSplitEligible(value.expectedAudioClipMidpointSplit,value.expectedTrack,value.expectedClip)).toBe(false);await refuse(value,id);
  });
  it("refuses unsupported midi audio midpoint owner",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="midi";value.expectedAudioClipMidpointSplit.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantAudioClipMidpointSplitEligible(value.expectedAudioClipMidpointSplit,value.expectedTrack,value.expectedClip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=value.expectedAudioClipMidpointSplit;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("refuses unsupported instrument audio midpoint owner",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="instrument";value.expectedAudioClipMidpointSplit.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantAudioClipMidpointSplitEligible(value.expectedAudioClipMidpointSplit,value.expectedTrack,value.expectedClip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=value.expectedAudioClipMidpointSplit;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("refuses unsupported aux audio midpoint owner",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="aux";value.expectedAudioClipMidpointSplit.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantAudioClipMidpointSplitEligible(value.expectedAudioClipMidpointSplit,value.expectedTrack,value.expectedClip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=value.expectedAudioClipMidpointSplit;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("refuses unsupported folder audio midpoint owner",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="folder";value.expectedAudioClipMidpointSplit.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantAudioClipMidpointSplitEligible(value.expectedAudioClipMidpointSplit,value.expectedTrack,value.expectedClip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=value.expectedAudioClipMidpointSplit;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("refuses unsupported master audio midpoint owner",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="master";value.expectedAudioClipMidpointSplit.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantAudioClipMidpointSplitEligible(value.expectedAudioClipMidpointSplit,value.expectedTrack,value.expectedClip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=value.expectedAudioClipMidpointSplit;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it('rejects every caller-only authority key before effects', async () => {
    const id = await prepared();
    const extras = {
      tick: 'forged', rightClip: 'forged', rightClipId: 'forged',
      name: 'forged', preserveMidiState: 'forged', preserveSource: 'forged',
      actor: 'forged', operations: 'forged', provider: 'forged',
      expectedTakeLane: 'forged', clipId: 'forged', expectedClipRevision: 'forged',
      expectedTakeLaneId: 'forged',
    };
    const packet = withRejectedAuthority(await request(id), extras);
    await refuse(packet, id);
  });
  it("refuses missing selected MIDI original",async()=>{
    const id=await prepared();await refuse({...await request(id),expectedClip:undefined},id);
  });
  it("refuses null selected MIDI original",async()=>{
    const id=await prepared();await refuse({...await request(id),expectedClip:null},id);
  });
  it("refuses scalar selected MIDI original",async()=>{
    const id=await prepared();await refuse({...await request(id),expectedClip:selectedClipId},id);
  });
  it("refuses Boolean selected MIDI original",async()=>{
    const id=await prepared();await refuse({...await request(id),expectedClip:false},id);
  });
  it("refuses array selected MIDI original",async()=>{
    const id=await prepared();await refuse({...await request(id),expectedClip:[]},id);
  });
  it("supports exactly the 192 character original automatic naming boundary",async()=>{
    changeStoredMain(p=>{p.clips[selectedClipId].name='界'.repeat(192);});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(expectSplit(before,(await projects.getBranch(id))!).right.name).toHaveLength(200);
  });
  it("requires exact complete selected clip name originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedClip.name+=' changed';await refuse(value,id);
  });
  it("requires exact complete selected clip revision originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedClip.revision++;await refuse(value,id);
  });
  it("requires exact complete selected clip creator originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedClip.createdBy+=' changed';await refuse(value,id);
  });
  it("requires exact complete selected clip owner originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedClip.trackId=newSourceId;await refuse(value,id);
  });
  it("requires exact complete selected clip gain originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedClip.gainDb++;await refuse(value,id);
  });
  it("requires exact complete selected clip fade originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedClip.fadeIn.durationTicks++;await refuse(value,id);
  });
  it("producer pins the separate full chosen clip original",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId);capture.clip.gainDb++;expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("capture refuses omitted clip selector without coercion",async()=>{
    const id=await prepared(),h=await local(id),invalid:unknown=undefined;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,invalid as string)).toThrow();
  });
  it("capture refuses number clip selector without coercion",async()=>{
    const id=await prepared(),h=await local(id),invalid:unknown=1;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,invalid as string)).toThrow();
  });
  it("capture refuses Boolean clip selector without coercion",async()=>{
    const id=await prepared(),h=await local(id),invalid:unknown=false;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,invalid as string)).toThrow();
  });
  it("capture refuses omitted track selector without coercion",async()=>{
    const id=await prepared(),h=await local(id),invalid:unknown=undefined;expect(()=>captureFunction()(h.review,h.project,h.variant,invalid as string,selectedClipId)).toThrow();
  });
  it("capture refuses number track selector without coercion",async()=>{
    const id=await prepared(),h=await local(id),invalid:unknown=1;expect(()=>captureFunction()(h.review,h.project,h.variant,invalid as string,selectedClipId)).toThrow();
  });
  it("capture refuses Boolean track selector without coercion",async()=>{
    const id=await prepared(),h=await local(id),invalid:unknown=false;expect(()=>captureFunction()(h.review,h.project,h.variant,invalid as string,selectedClipId)).toThrow();
  });
  it("requires exact audio midpoint split track name originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.name+=' forged';await refuse(value,id);
  });
  it("requires exact audio midpoint split track revision originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.revision++;await refuse(value,id);
  });
  it("requires exact audio midpoint split track creation originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.createdAt='2026-10-15T10:00:00.000Z';await refuse(value,id);
  });
  it("requires exact audio midpoint split context creation originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedAudioClipMidpointSplit.createdAt='2026-10-15T10:00:00.000Z';await refuse(value,id);
  });
  it("requires exact audio midpoint split context project originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedAudioClipMidpointSplit.id='forged';await refuse(value,id);
  });
  it("requires exact audio midpoint split peer active flag originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedAudioClipMidpointSplit.takeLanes[laneIds[0]].active=false;await refuse(value,id);
  });
  it("requires exact audio midpoint split full clip name originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedAudioClipMidpointSplit.clips[clipIds[0]].name+=' forged';await refuse(value,id);
  });
  it("requires exact audio midpoint split comp range originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedAudioClipMidpointSplit.compSegments[segmentIds[0]].endTick--;await refuse(value,id);
  });
  it("requires exact audio midpoint split missing lane originals",async()=>{
    const id=await prepared(),value=await request(id);delete value.expectedAudioClipMidpointSplit.takeLanes[laneIds[0]];await refuse(value,id);
  });
  it("requires exact audio midpoint split missing clip originals",async()=>{
    const id=await prepared(),value=await request(id);delete value.expectedAudioClipMidpointSplit.clips[clipIds[0]];await refuse(value,id);
  });
  it("requires exact audio midpoint split dictionary identity originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedAudioClipMidpointSplit.takeLanes[laneIds[1]].id='wrong';await refuse(value,id);
  });
  it("requires exact audio midpoint split extra context originals",async()=>{
    const id=await prepared(),value=await request(id);Object.assign(value.expectedAudioClipMidpointSplit,{actor:'forged'});await refuse(value,id);
  });
  it("refuses current audio midpoint split track drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"track");await refuse(value,id);
  });
  it("refuses current audio midpoint split parent drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"parent");await refuse(value,id);
  });
  it("refuses current audio midpoint split device drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"device");await refuse(value,id);
  });
  it("refuses current audio midpoint split order drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"order");await refuse(value,id);
  });
  it("refuses current audio midpoint split sends drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"sends");await refuse(value,id);
  });
  it("refuses current audio midpoint split peer drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"peer");await refuse(value,id);
  });
  it("refuses current audio midpoint split clip drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"clip");await refuse(value,id);
  });
  it("refuses current audio midpoint split lane drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"lane");await refuse(value,id);
  });
  it("refuses current audio midpoint split segment drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"segment");await refuse(value,id);
  });
  it("producer pins audio midpoint split context scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),producer=producerFunction();capture.context.takeLanes[laneIds[0]].name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins audio midpoint split track scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),producer=producerFunction();capture.track.name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins audio midpoint split projectName scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),producer=producerFunction();capture.projectName+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins audio midpoint split variantName scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),producer=producerFunction();capture.variantName+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins audio midpoint split review-context scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),producer=producerFunction();capture.review.comparison.variantAudioClipMidpointSplitContext!.clips[clipIds[0]].name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins audio midpoint split project-creation scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),producer=producerFunction();const p={...h.project,createdAt:'2026-10-15T10:00:00.000Z'};expect(()=>producer(capture,p,h.variant)).toThrow();
  });
  it("producer pins audio midpoint split variant-creation scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),producer=producerFunction();const variant={...h.variant,createdAt:'2026-10-15T10:00:00.000Z'};expect(()=>producer(capture,h.project,variant)).toThrow();
  });
  it("producer pins audio midpoint split missing-context scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),producer=producerFunction();delete capture.review.comparison.variantAudioClipMidpointSplitContext;expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("refuses stale audio midpoint split comparison project frame",async()=>{
    const id=await prepared(),value=await request(id);value.expectedProject.revision++;await refuse(value,id);
  });
  it("refuses stale audio midpoint split comparison variant frame",async()=>{
    const id=await prepared(),value=await request(id);value.expectedVariant.revision++;await refuse(value,id);
  });
  it("refuses stale audio midpoint split comparison hash frame",async()=>{
    const id=await prepared(),value=await request(id);value.expectedComparison.stateSha256='a'.repeat(64);await refuse(value,id);
  });
  it("refuses queued parent drift at audio midpoint split admission",async()=>{
    const id=await prepared(),value=await request(id),beforeMain=structuredClone(main()),beforeBytes=await snapshotBytes(),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,prepareCount=audio.prepareProject.mock.calls.length,queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,"parent");});const pending=projects.manageHumanVariants(value);await Promise.resolve();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);expect(main()).toEqual(beforeMain);expect(writes.mock.calls).toHaveLength(writeCount);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount);expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount);expect(await snapshotBytes()).toEqual(beforeBytes);
  });
  it("refuses queued order drift at audio midpoint split admission",async()=>{
    const id=await prepared(),value=await request(id),beforeMain=structuredClone(main()),beforeBytes=await snapshotBytes(),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,prepareCount=audio.prepareProject.mock.calls.length,queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,"order");});const pending=projects.manageHumanVariants(value);await Promise.resolve();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);expect(main()).toEqual(beforeMain);expect(writes.mock.calls).toHaveLength(writeCount);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount);expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount);expect(await snapshotBytes()).toEqual(beforeBytes);
  });
  it("refuses queued peer drift at audio midpoint split admission",async()=>{
    const id=await prepared(),value=await request(id),beforeMain=structuredClone(main()),beforeBytes=await snapshotBytes(),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,prepareCount=audio.prepareProject.mock.calls.length,queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,"peer");});const pending=projects.manageHumanVariants(value);await Promise.resolve();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);expect(main()).toEqual(beforeMain);expect(writes.mock.calls).toHaveLength(writeCount);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount);expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount);expect(await snapshotBytes()).toEqual(beforeBytes);
  });
  it("preserves late audio midpoint split snapshot parent drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"parent");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSplit(before,candidate);
  });
  it("preserves late audio midpoint split snapshot peer drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"peer");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSplit(before,candidate);
  });
  it("preserves late audio midpoint split snapshot Main drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSplit(before,candidate);
  });
  it("preserves late audio midpoint split graph parent drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"parent");};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSplit(before,candidate);
  });
  it("preserves late audio midpoint split graph peer drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"peer");};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSplit(before,candidate);
  });
  it("preserves late audio midpoint split graph Main drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSplit(before,candidate);
  });
  it("allows only one simultaneous captured audio midpoint split commit",async()=>{
    const id=await prepared(),value=await request(id),results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);const after=(await projects.getBranch(id))!;expect(after.clips[selectedClipId].durationTicks).toBe(Math.floor(value.expectedClip.durationTicks/2));expect(Object.keys(after.clips)).toHaveLength(Object.keys(value.expectedAudioClipMidpointSplit.clips).length+1);
  });
  it("captures all123 complete track originals and retains every peer",async()=>{
    changeStoredMain(p=>{for(let i=0;i<118;i++){const row=createTrack('audio','Recorded peer '+i,'#123456',HUMAN_ACTOR);p.tracks[row.id]=row;p.trackOrder.push(row.id);}});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),before=(await projects.getBranch(id))!;expect(Object.keys(capture.context.tracks)).toHaveLength(123);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSplit(before,(await projects.getBranch(id))!);
  });
  it("uses captured branch audio midpoint split originals when Main differs",async()=>{
    const id=await prepared();changeStoredMain(p=>{p.trackOrder.reverse();p.tracks[sourceId].name+=' Main';});const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),before=(await projects.getBranch(id))!;expect(capture.context.tracks[sourceId].name).not.toBe(h.project.tracks[sourceId].name);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSplit(before,(await projects.getBranch(id))!);expect(main().tracks).toEqual(h.project.tracks);expect(main().trackOrder).toEqual(h.project.trackOrder);
  });
  it("preserves armed frozen collapse monitor input and MIDI references during audio midpoint splitting",async()=>{
    changeStoredMain(p=>{const row=p.tracks[sourceId];row.armed=true;row.frozen=true;row.collapsed=true;row.routing={...row.routing,inputDeviceId:'Recorded input <img src=x> &🙂',inputChannels:[0,7,0],midiInputDeviceId:'Recorded MIDI input',midiOutputDeviceId:'Recorded MIDI output',monitor:'on'};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSplit(before,(await projects.getBranch(id))!);
  });
  it("retains nested parent armed frozen collapse input and MIDI flags on audio midpoint split",async()=>{
    changeStoredMain(p=>{p.tracks[sourceId].parentId=parentId!;p.tracks[parentId!].childTrackIds=[sourceId];p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);const row=p.tracks[sourceId];row.armed=true;row.frozen=true;row.collapsed=true;row.routing={...row.routing,inputDeviceId:'Recorded input',inputChannels:[0,7,0],midiInputDeviceId:'Recorded MIDI input',midiOutputDeviceId:'Recorded MIDI output',monitor:'on'};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSplit(before,(await projects.getBranch(id))!);
  });
  it("accepts midpoint exactly at both recorded fade boundaries",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as AudioClip;clip.fadeIn.durationTicks=960;clip.fadeOut.durationTicks=960;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.left.fadeIn.durationTicks).toBe(960);expect(parts.right.fadeOut.durationTicks).toBe(960);
  });
  it("accepts source range ending exactly at the recorded asset duration",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as AudioClip;p.assets[clip.assetId].durationSamples=clip.sourceStartSample+clip.sourceDurationSamples;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.left.sourceDurationSamples+parts.right.sourceDurationSamples).toBe(80000);
  });
  it("refuses a cut consuming exactly the complete source interval",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip;clip.transposeSemitones=0;clip.sourceDurationSamples=24000;value.expectedAudioClipMidpointSplit.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantAudioClipMidpointSplitEligible(value.expectedAudioClipMidpointSplit,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=value.expectedAudioClipMidpointSplit;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("refuses malformed full audio asset identity context",async()=>{
    const id=await prepared(),value=await request(id),context=value.expectedAudioClipMidpointSplit;const asset=context.assets[value.expectedClip.assetId];asset.id='forged_source';expect(common.HumanVariantAudioClipMidpointSplitContextSchema.safeParse(context).success).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("refuses malformed full audio tempo identity context",async()=>{
    const id=await prepared(),value=await request(id),context=value.expectedAudioClipMidpointSplit;context.tempoEvents[context.tempoOrder[0]].id='forged_tempo';expect(common.HumanVariantAudioClipMidpointSplitContextSchema.safeParse(context).success).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("refuses malformed full audio settings extra authority context",async()=>{
    const id=await prepared(),value=await request(id),context=value.expectedAudioClipMidpointSplit;Object.assign(context.settings,{sourceFramesConsumed:5});expect(common.HumanVariantAudioClipMidpointSplitContextSchema.safeParse(context).success).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("refuses malformed full audio asset extra authority context",async()=>{
    const id=await prepared(),value=await request(id),context=value.expectedAudioClipMidpointSplit;Object.assign(context.assets[value.expectedClip.assetId],{sampleCut:5});expect(common.HumanVariantAudioClipMidpointSplitContextSchema.safeParse(context).success).toBe(false);const h=await local(id);h.review.comparison.variantAudioClipMidpointSplitContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("pins complete captured audio asset hash originals",async()=>{
    const id=await prepared(),value=await request(id),context=value.expectedAudioClipMidpointSplit;context.assets[value.expectedClip.assetId].sha256='a'.repeat(64);await refuse(value,id);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId);capture.context=structuredClone(context);expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("pins complete captured audio asset source rate originals",async()=>{
    const id=await prepared(),value=await request(id),context=value.expectedAudioClipMidpointSplit;context.assets[value.expectedClip.assetId].sampleRate=44100;await refuse(value,id);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId);capture.context=structuredClone(context);expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("pins complete captured audio asset source duration originals",async()=>{
    const id=await prepared(),value=await request(id),context=value.expectedAudioClipMidpointSplit;context.assets[value.expectedClip.assetId].durationSamples=100000;await refuse(value,id);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId);capture.context=structuredClone(context);expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("pins complete captured audio settings originals",async()=>{
    const id=await prepared(),value=await request(id),context=value.expectedAudioClipMidpointSplit;context.settings.sampleRate=96000;await refuse(value,id);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId);capture.context=structuredClone(context);expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("pins complete captured audio tempo value originals",async()=>{
    const id=await prepared(),value=await request(id),context=value.expectedAudioClipMidpointSplit;context.tempoEvents[context.tempoOrder[0]].bpm++;await refuse(value,id);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId);capture.context=structuredClone(context);expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("pins complete captured audio tempo curve originals",async()=>{
    const id=await prepared(),value=await request(id),context=value.expectedAudioClipMidpointSplit;context.tempoEvents[context.tempoOrder[0]].curve='linear';await refuse(value,id);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId);capture.context=structuredClone(context);expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("refuses current audio midpoint split asset dependency drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"asset");await refuse(value,id);
  });
  it("refuses queued asset dependency drift at audio midpoint split admission",async()=>{
    const id=await prepared(),value=await request(id),beforeMain=structuredClone(main()),beforeBytes=await snapshotBytes(),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,prepareCount=audio.prepareProject.mock.calls.length,queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,"asset");});const pending=projects.manageHumanVariants(value);await Promise.resolve();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);expect(main()).toEqual(beforeMain);expect(writes.mock.calls).toHaveLength(writeCount);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount);expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount);expect(await snapshotBytes()).toEqual(beforeBytes);
  });
  it("preserves late audio midpoint split snapshot asset dependency drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"asset");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!]).toEqual(before.tracks[parentId!]);expect(after.assets[(before.clips[selectedClipId]as AudioClip).assetId].sampleRate).toBe(44100);expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSplit(before,candidate);
  });
  it("preserves late audio midpoint split graph asset dependency drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"asset");};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!]).toEqual(before.tracks[parentId!]);expect(after.assets[(before.clips[selectedClipId]as AudioClip).assetId].sampleRate).toBe(44100);expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSplit(before,candidate);
  });
  it("refuses current audio midpoint split settings dependency drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"settings");await refuse(value,id);
  });
  it("refuses queued settings dependency drift at audio midpoint split admission",async()=>{
    const id=await prepared(),value=await request(id),beforeMain=structuredClone(main()),beforeBytes=await snapshotBytes(),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,prepareCount=audio.prepareProject.mock.calls.length,queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,"settings");});const pending=projects.manageHumanVariants(value);await Promise.resolve();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);expect(main()).toEqual(beforeMain);expect(writes.mock.calls).toHaveLength(writeCount);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount);expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount);expect(await snapshotBytes()).toEqual(beforeBytes);
  });
  it("preserves late audio midpoint split snapshot settings dependency drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"settings");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!]).toEqual(before.tracks[parentId!]);expect(after.settings.sampleRate).toBe(96000);expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSplit(before,candidate);
  });
  it("preserves late audio midpoint split graph settings dependency drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"settings");};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!]).toEqual(before.tracks[parentId!]);expect(after.settings.sampleRate).toBe(96000);expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSplit(before,candidate);
  });
  it("refuses current audio midpoint split tempo dependency drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"tempo");await refuse(value,id);
  });
  it("refuses queued tempo dependency drift at audio midpoint split admission",async()=>{
    const id=await prepared(),value=await request(id),beforeMain=structuredClone(main()),beforeBytes=await snapshotBytes(),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,prepareCount=audio.prepareProject.mock.calls.length,queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,"tempo");});const pending=projects.manageHumanVariants(value);await Promise.resolve();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);expect(main()).toEqual(beforeMain);expect(writes.mock.calls).toHaveLength(writeCount);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount);expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount);expect(await snapshotBytes()).toEqual(beforeBytes);
  });
  it("preserves late audio midpoint split snapshot tempo dependency drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"tempo");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!]).toEqual(before.tracks[parentId!]);expect(after.tempoEvents[after.tempoOrder[0]].bpm).toBe(before.tempoEvents[before.tempoOrder[0]].bpm+1);expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSplit(before,candidate);
  });
  it("preserves late audio midpoint split graph tempo dependency drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"tempo");};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!]).toEqual(before.tracks[parentId!]);expect(after.tempoEvents[after.tempoOrder[0]].bpm).toBe(before.tempoEvents[before.tempoOrder[0]].bpm+1);expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSplit(before,candidate);
  });

});
