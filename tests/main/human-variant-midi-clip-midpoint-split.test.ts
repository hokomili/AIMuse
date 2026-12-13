import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AIMuseProjectSchema, validateProjectIntegrity, createProject, entityBase, HUMAN_ACTOR, createTrack, type AIMuseProject, type ProjectTransaction, type Send, type SidechainRoute, type AudioClip, type TakeLane, type CompSegment, type MediaAsset, type MidiClip } from '@aimuse/core';
import { splitMidiContent } from '../../packages/core/src/midi-split';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type MidiClipMidpointSplitRequest = Extract<common.HumanVariantRequest, { action: 'split-midi-clip-midpoint' }>;
const originalAtomicWrite = persistence.atomicWriteFile;
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant MIDI clip midpoint split', () => {
  let root: string, serial = 0, projectId: string, peerId: string, sourceId: string, newSourceId: string, sourceFile: string, deviceId: string, parentId: string | null, laneIds: string[], clipIds: string[], segmentIds: string[], selectedClipId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_MIDI_CLIP_MIDPOINT_SPLIT_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T10:00:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-midi-midpoint-split-')); await mkdir(root, { recursive: true });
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
    seedComp(project); makeInstrument(project);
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
  const prepared = async () => { validateProjectIntegrity(main()); return (await projects.createBranch(projectId, 'MIDI clip midpoint proposal', HUMAN_ACTOR)).variantId; };
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function snapshotContext(p: AIMuseProject) { return AIMuseProjectSchema.pick({ id:true, createdAt:true, tracks:true, clips:true, takeLanes:true, compSegments:true }).strict().parse({id:p.id,createdAt:p.createdAt,tracks:p.tracks,clips:p.clips,takeLanes:p.takeLanes,compSegments:p.compSegments}); }
  async function request(id:string):Promise<MidiClipMidpointSplitRequest> {
    const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
    return {action:'split-midi-clip-midpoint',...frame(id),expectedComparison:comparison.comparisonCapture,expectedMidiClipMidpointSplit:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedClip:AIMuseProjectSchema.shape.clips.valueType.options[1].parse(context.clips[selectedClipId])};
  }
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){const fn=model.captureVariantMidiClipMidpointSplitDraft;expect(typeof fn).toBe('function');return fn;}
  function producerFunction(){const fn=model.variantMidiClipMidpointSplitRequest;expect(typeof fn).toBe('function');return fn;}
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
  function expectSplit(before:AIMuseProject,after:AIMuseProject) {
    const clip=before.clips[selectedClipId] as MidiClip,left=after.clips[selectedClipId] as MidiClip,newIds=Object.keys(after.clips).filter(id=>!Object.hasOwn(before.clips,id));
    expect(newIds).toHaveLength(1);const right=after.clips[newIds[0]] as MidiClip,offset=Math.floor(clip.durationTicks/2),parts=splitMidiContent(clip,right.id,offset,HUMAN_ACTOR,new Date().toISOString());
    expect(left).toEqual({...clip,revision:clip.revision+1,updatedAt:new Date().toISOString(),updatedBy:HUMAN_ACTOR.id,durationTicks:offset,fadeOut:{...clip.fadeOut,durationTicks:0},...parts.left});
    expect(right).toEqual({...clip,id:right.id,revision:0,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),createdBy:HUMAN_ACTOR.id,updatedBy:HUMAN_ACTOR.id,name:clip.name+' (right)',startTick:clip.startTick+offset,durationTicks:clip.durationTicks-offset,fadeIn:{...clip.fadeIn,durationTicks:0},...parts.right});
    const tracks=structuredClone(before.tracks),lanes=structuredClone(before.takeLanes),source=tracks[sourceId];source.clipIds.splice(source.clipIds.indexOf(clip.id)+1,0,right.id);
    if(clip.takeLaneId){const lane=lanes[clip.takeLaneId];lane.clipIds.splice(lane.clipIds.indexOf(clip.id)+1,0,right.id);}
    expect(after.tracks).toEqual(tracks);expect(after.takeLanes).toEqual(lanes);expect(after.trackOrder).toEqual(before.trackOrder);
    for(const[id,original]of Object.entries(before.clips))if(id!==selectedClipId)expect(after.clips[id]).toEqual(original);
    for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
    return {left,right,offset};
  }

  it("[611 baseline] admits seven strict full MIDI midpoint split originals",async()=>{
    const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedMidiClipMidpointSplit','expectedTrack','expectedClip'].sort());
  });
  it("[611 baseline] captures detached complete MIDI split originals and exact producer",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),before=structuredClone(capture),value=producerFunction()(capture,h.project,h.variant);expect(value).toEqual(await request(id));expect(capture.clip).toEqual(capture.context.clips[selectedClipId]);expect(capture.track).toEqual(capture.context.tracks[sourceId]);expect(capture.context).toEqual(h.review.comparison.variantMidiClipMidpointSplitContext);value.expectedClip.gainDb++;value.expectedMidiClipMidpointSplit.takeLanes[laneIds[0]].name+=' mutation';expect(capture).toEqual(before);
  });
  it("[611 baseline] splits one HUMAN MIDI midpoint with canonical history persistence and Main retained",async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),oldSnapshot=main().variants[id].snapshotAssetId,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,spy=vi.spyOn(projects as unknown as {applyBranchUnlocked(...args:unknown[]):Promise<unknown>},'applyBranchUnlocked');expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(spy).toHaveBeenCalledTimes(1);const tx=spy.mock.calls[0][1]as ProjectTransaction;expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.operations).toHaveLength(1);const op=tx.operations[0];expect(op.kind).toBe('clip.split');if(op.kind!=='clip.split')throw new Error('Expected split');const original=before.clips[selectedClipId];expect(op.clipId).toBe(selectedClipId);expect(op.tick).toBe(original.startTick+Math.floor(original.durationTicks/2));expect(op.expectedRevision).toBe(original.revision);expect(op.preserveMidiState).toBe(true);expect(op.preserveSource).toBeUndefined();expect(op.rightClip).toEqual({...original,id:op.rightClip.id,name:original.name+' (right)',revision:0,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),createdBy:HUMAN_ACTOR.id,updatedBy:HUMAN_ACTOR.id});expect(Object.hasOwn(before.clips,op.rightClip.id)).toBe(false);const after=(await projects.getBranch(id))!;expectSplit(before,after);for(const key of retainedKeys)expect(main()[key],key).toEqual(beforeMain[key]);for(const key of['clips','takeLanes','tracks','sends']as const)expect(main()[key]).toEqual(beforeMain[key]);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls+1);const newSnapshot=main().variants[id].snapshotAssetId;expect(newSnapshot).not.toBe(oldSnapshot);const bytes=await snapshotBytes();(projects as unknown as {branches:Map<string,unknown>}).branches.delete(id);expectSplit(before,(await projects.getBranch(id))!);expect(await projects.undo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);const undone=(await projects.getBranch(id))!;expect(undone.clips).toEqual(before.clips);expect(undone.tracks).toEqual(before.tracks);expect(undone.takeLanes).toEqual(before.takeLanes);expect(await projects.redo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'});expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);const redone=(await projects.getBranch(id))!;for(const key of['clips','tracks','takeLanes','compSegments']as const)expect(redone[key]).toEqual(after[key]);expect(await snapshotBytes()).toEqual(bytes);
  });
  it("splits complete unlooped MIDI on instrument with sources flags and references retained",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSplit(before,(await projects.getBranch(id))!);
  });
  it("splits complete unlooped MIDI on midi with sources flags and references retained",async()=>{
    changeStoredMain(p=>{p.tracks[sourceId].kind='midi';for(const clip of Object.values(p.clips))delete clip.takeLaneId;p.takeLanes={};p.compSegments={};p.sends={};p.sidechains={};});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSplit(before,(await projects.getBranch(id))!);
  });
  it("splits exact 2 ticks at the derived floor midpoint",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.durationTicks=2;clip.fadeIn.durationTicks=0;clip.fadeOut.durationTicks=0;clip.notes={};clip.noteOrder=[];clip.controls={};clip.controlOrder=[];clip.pitchBends={};clip.pitchBendOrder=[];});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.left.durationTicks).toBe(1);expect(parts.right.durationTicks).toBe(1);
  });
  it("splits exact 3 ticks at the derived floor midpoint",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.durationTicks=3;clip.fadeIn.durationTicks=0;clip.fadeOut.durationTicks=0;clip.notes={};clip.noteOrder=[];clip.controls={};clip.controlOrder=[];clip.pitchBends={};clip.pitchBendOrder=[];});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.left.durationTicks).toBe(1);expect(parts.right.durationTicks).toBe(2);
  });
  it("splits exact 1921 ticks at the derived floor midpoint",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.durationTicks=1921;clip.fadeIn.durationTicks=0;clip.fadeOut.durationTicks=0;clip.notes={};clip.noteOrder=[];clip.controls={};clip.controlOrder=[];clip.pitchBends={};clip.pitchBendOrder=[];});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectSplit(before,(await projects.getBranch(id))!);expect(parts.left.durationTicks).toBe(960);expect(parts.right.durationTicks).toBe(961);
  });
  it("splits a crossing note and carries CC and bend with rearticulated right identities",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,note=Object.values(clip.notes)[0];note.startTick=950;note.durationTicks=30;});const id=await prepared(),before=(await projects.getBranch(id))!,old=before.clips[selectedClipId]as MidiClip,oldNote=Object.values(old.notes)[0],cc=Object.values(old.controls)[0],bend=Object.values(old.pitchBends)[0];expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const {left,right}=expectSplit(before,(await projects.getBranch(id))!);expect(left.notes[oldNote.id]).toMatchObject({...oldNote,durationTicks:10,revision:oldNote.revision+1,updatedBy:HUMAN_ACTOR.id});const tail=Object.values(right.notes)[0];expect(tail.id).not.toBe(oldNote.id);expect(tail).toMatchObject({startTick:0,durationTicks:20,pitch:oldNote.pitch,velocity:oldNote.velocity,releaseVelocity:oldNote.releaseVelocity,channel:oldNote.channel,probability:oldNote.probability,revision:0,createdBy:HUMAN_ACTOR.id});expect(Object.values(right.controls)[0]).toMatchObject({tick:0,controller:cc.controller,value:cc.value,channel:cc.channel,revision:0,createdBy:HUMAN_ACTOR.id});expect(Object.values(right.pitchBends)[0]).toMatchObject({tick:0,value:bend.value,channel:bend.channel,revision:0});expect(right.noteOrder).toEqual([tail.id]);
  });
  it("moves an at-cut note and events without extra carried state",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;Object.values(clip.notes)[0].startTick=960;Object.values(clip.controls)[0].tick=960;Object.values(clip.pitchBends)[0].tick=960;});const id=await prepared(),before=(await projects.getBranch(id))!,old=before.clips[selectedClipId]as MidiClip,note=Object.values(old.notes)[0],cc=Object.values(old.controls)[0],bend=Object.values(old.pitchBends)[0];expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const {left,right}=expectSplit(before,(await projects.getBranch(id))!);expect(left.noteOrder).toEqual([]);expect(Object.keys(right.controls)).toEqual([cc.id]);expect(Object.keys(right.pitchBends)).toEqual([bend.id]);expect(right.notes[note.id]).toMatchObject({startTick:0,revision:note.revision+1});expect(right.controls[cc.id]).toMatchObject({tick:0,revision:cc.revision+1});expect(right.pitchBends[bend.id]).toMatchObject({tick:0,revision:bend.revision+1});
  });
  it("preserves ordered sibling clips and inactive take flags during insertion",async()=>{
    changeStoredMain(p=>{p.takeLanes[laneIds[0]].active=false;p.takeLanes[laneIds[1]].active=true;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!,parts=expectSplit(before,after);expect(after.takeLanes[laneIds[0]].clipIds).toEqual([selectedClipId,parts.right.id]);expect(after.tracks[sourceId].clipIds).toEqual([selectedClipId,parts.right.id,...clipIds.slice(1)]);
  });
  it("withholds captured MIDI midpoint looping",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip;clip.loopEnabled=true;value.expectedMidiClipMidpointSplit.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantMidiClipMidpointSplitContext=structuredClone(value.expectedMidiClipMidpointSplit);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured MIDI midpoint one tick",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip;clip.durationTicks=1;clip.fadeIn.durationTicks=0;clip.fadeOut.durationTicks=0;value.expectedMidiClipMidpointSplit.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantMidiClipMidpointSplitContext=structuredClone(value.expectedMidiClipMidpointSplit);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured MIDI midpoint unsafe end",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip;clip.startTick=Number.MAX_SAFE_INTEGER-1000;value.expectedMidiClipMidpointSplit.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantMidiClipMidpointSplitContext=structuredClone(value.expectedMidiClipMidpointSplit);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured MIDI midpoint fade in crosses midpoint",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip;clip.fadeIn.durationTicks=961;value.expectedMidiClipMidpointSplit.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantMidiClipMidpointSplitContext=structuredClone(value.expectedMidiClipMidpointSplit);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured MIDI midpoint fade out crosses midpoint",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip;clip.fadeOut.durationTicks=961;value.expectedMidiClipMidpointSplit.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantMidiClipMidpointSplitContext=structuredClone(value.expectedMidiClipMidpointSplit);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured MIDI midpoint automatic right name too long",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip;clip.name='界'.repeat(193);value.expectedMidiClipMidpointSplit.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantMidiClipMidpointSplitContext=structuredClone(value.expectedMidiClipMidpointSplit);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured MIDI midpoint note map identity",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip;Object.values(clip.notes)[0].id='different_note';value.expectedMidiClipMidpointSplit.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantMidiClipMidpointSplitContext=structuredClone(value.expectedMidiClipMidpointSplit);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured MIDI midpoint note order missing",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip;clip.noteOrder=[];value.expectedMidiClipMidpointSplit.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantMidiClipMidpointSplitContext=structuredClone(value.expectedMidiClipMidpointSplit);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured MIDI midpoint note order duplicate",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip;clip.noteOrder.push(clip.noteOrder[0]);value.expectedMidiClipMidpointSplit.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantMidiClipMidpointSplitContext=structuredClone(value.expectedMidiClipMidpointSplit);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured MIDI midpoint control order missing",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip;clip.controlOrder=[];value.expectedMidiClipMidpointSplit.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantMidiClipMidpointSplitContext=structuredClone(value.expectedMidiClipMidpointSplit);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured MIDI midpoint bend order missing",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip;clip.pitchBendOrder=[];value.expectedMidiClipMidpointSplit.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantMidiClipMidpointSplitContext=structuredClone(value.expectedMidiClipMidpointSplit);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured MIDI midpoint unsafe note duration",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip;Object.values(clip.notes)[0].durationTicks=Number.MAX_SAFE_INTEGER;value.expectedMidiClipMidpointSplit.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantMidiClipMidpointSplitContext=structuredClone(value.expectedMidiClipMidpointSplit);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured MIDI midpoint unsafe control tick",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip;Object.values(clip.controls)[0].tick=Number.MAX_SAFE_INTEGER+1;value.expectedMidiClipMidpointSplit.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantMidiClipMidpointSplitContext=structuredClone(value.expectedMidiClipMidpointSplit);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds captured MIDI midpoint unsafe bend tick",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip;Object.values(clip.pitchBends)[0].tick=Number.MAX_SAFE_INTEGER+1;value.expectedMidiClipMidpointSplit.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,clip)).toBe(false);const h=await local(id);h.review.comparison.variantMidiClipMidpointSplitContext=structuredClone(value.expectedMidiClipMidpointSplit);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId)).toThrow();await refuse(value,id);
  });
  it("withholds nonreciprocal MIDI midpoint missing membership",async()=>{
    const id=await prepared(),value=await request(id);value.expectedMidiClipMidpointSplit.takeLanes[laneIds[0]].clipIds=[];expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,value.expectedClip)).toBe(false);await refuse(value,id);
  });
  it("withholds nonreciprocal MIDI midpoint duplicate membership",async()=>{
    const id=await prepared(),value=await request(id);value.expectedMidiClipMidpointSplit.takeLanes[laneIds[0]].clipIds.push(selectedClipId);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,value.expectedClip)).toBe(false);await refuse(value,id);
  });
  it("withholds nonreciprocal MIDI midpoint foreign membership",async()=>{
    const id=await prepared(),value=await request(id);value.expectedMidiClipMidpointSplit.takeLanes[laneIds[0]].trackId=newSourceId;expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,value.expectedClip)).toBe(false);await refuse(value,id);
  });
  it("withholds nonreciprocal MIDI midpoint two memberships",async()=>{
    const id=await prepared(),value=await request(id);value.expectedMidiClipMidpointSplit.takeLanes[laneIds[1]].clipIds.push(selectedClipId);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,value.expectedClip)).toBe(false);await refuse(value,id);
  });
  it("refuses unsupported audio MIDI midpoint owner",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="audio";value.expectedMidiClipMidpointSplit.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,value.expectedClip)).toBe(false);await refuse(value,id);
  });
  it("refuses unsupported aux MIDI midpoint owner",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="aux";value.expectedMidiClipMidpointSplit.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,value.expectedClip)).toBe(false);await refuse(value,id);
  });
  it("refuses unsupported folder MIDI midpoint owner",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="folder";value.expectedMidiClipMidpointSplit.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,value.expectedClip)).toBe(false);await refuse(value,id);
  });
  it("refuses unsupported master MIDI midpoint owner",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="master";value.expectedMidiClipMidpointSplit.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantMidiClipMidpointSplitEligible(value.expectedMidiClipMidpointSplit,value.expectedTrack,value.expectedClip)).toBe(false);await refuse(value,id);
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
  it("requires exact MIDI midpoint split track name originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.name+=' forged';await refuse(value,id);
  });
  it("requires exact MIDI midpoint split track revision originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.revision++;await refuse(value,id);
  });
  it("requires exact MIDI midpoint split track creation originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.createdAt='2026-10-15T10:00:00.000Z';await refuse(value,id);
  });
  it("requires exact MIDI midpoint split context creation originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedMidiClipMidpointSplit.createdAt='2026-10-15T10:00:00.000Z';await refuse(value,id);
  });
  it("requires exact MIDI midpoint split context project originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedMidiClipMidpointSplit.id='forged';await refuse(value,id);
  });
  it("requires exact MIDI midpoint split peer active flag originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedMidiClipMidpointSplit.takeLanes[laneIds[0]].active=false;await refuse(value,id);
  });
  it("requires exact MIDI midpoint split full clip name originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedMidiClipMidpointSplit.clips[clipIds[0]].name+=' forged';await refuse(value,id);
  });
  it("requires exact MIDI midpoint split comp range originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedMidiClipMidpointSplit.compSegments[segmentIds[0]].endTick--;await refuse(value,id);
  });
  it("requires exact MIDI midpoint split missing lane originals",async()=>{
    const id=await prepared(),value=await request(id);delete value.expectedMidiClipMidpointSplit.takeLanes[laneIds[0]];await refuse(value,id);
  });
  it("requires exact MIDI midpoint split missing clip originals",async()=>{
    const id=await prepared(),value=await request(id);delete value.expectedMidiClipMidpointSplit.clips[clipIds[0]];await refuse(value,id);
  });
  it("requires exact MIDI midpoint split dictionary identity originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedMidiClipMidpointSplit.takeLanes[laneIds[1]].id='wrong';await refuse(value,id);
  });
  it("requires exact MIDI midpoint split extra context originals",async()=>{
    const id=await prepared(),value=await request(id);Object.assign(value.expectedMidiClipMidpointSplit,{actor:'forged'});await refuse(value,id);
  });
  it("refuses current MIDI midpoint split track drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"track");await refuse(value,id);
  });
  it("refuses current MIDI midpoint split parent drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"parent");await refuse(value,id);
  });
  it("refuses current MIDI midpoint split device drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"device");await refuse(value,id);
  });
  it("refuses current MIDI midpoint split order drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"order");await refuse(value,id);
  });
  it("refuses current MIDI midpoint split sends drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"sends");await refuse(value,id);
  });
  it("refuses current MIDI midpoint split peer drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"peer");await refuse(value,id);
  });
  it("refuses current MIDI midpoint split clip drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"clip");await refuse(value,id);
  });
  it("refuses current MIDI midpoint split lane drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"lane");await refuse(value,id);
  });
  it("refuses current MIDI midpoint split segment drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"segment");await refuse(value,id);
  });
  it("producer pins MIDI midpoint split context scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),producer=producerFunction();capture.context.takeLanes[laneIds[0]].name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins MIDI midpoint split track scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),producer=producerFunction();capture.track.name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins MIDI midpoint split projectName scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),producer=producerFunction();capture.projectName+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins MIDI midpoint split variantName scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),producer=producerFunction();capture.variantName+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins MIDI midpoint split review-context scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),producer=producerFunction();capture.review.comparison.variantMidiClipMidpointSplitContext!.clips[clipIds[0]].name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins MIDI midpoint split project-creation scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),producer=producerFunction();const p={...h.project,createdAt:'2026-10-15T10:00:00.000Z'};expect(()=>producer(capture,p,h.variant)).toThrow();
  });
  it("producer pins MIDI midpoint split variant-creation scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),producer=producerFunction();const variant={...h.variant,createdAt:'2026-10-15T10:00:00.000Z'};expect(()=>producer(capture,h.project,variant)).toThrow();
  });
  it("producer pins MIDI midpoint split missing-context scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),producer=producerFunction();delete capture.review.comparison.variantMidiClipMidpointSplitContext;expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("refuses queued parent drift at MIDI midpoint split admission",async()=>{
    const id=await prepared(),value=await request(id),beforeMain=structuredClone(main()),beforeBytes=await snapshotBytes(),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,prepareCount=audio.prepareProject.mock.calls.length,queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,"parent");});const pending=projects.manageHumanVariants(value);await Promise.resolve();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);expect(main()).toEqual(beforeMain);expect(writes.mock.calls).toHaveLength(writeCount);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount);expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount);expect(await snapshotBytes()).toEqual(beforeBytes);
  });
  it("preserves late MIDI midpoint split snapshot parent drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"parent");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSplit(before,candidate);
  });
  it("preserves late MIDI midpoint split graph parent drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"parent");};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectSplit(before,candidate);
  });
  it("allows only one simultaneous captured MIDI midpoint split commit",async()=>{
    const id=await prepared(),value=await request(id),results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);const after=(await projects.getBranch(id))!;expect(after.clips[selectedClipId].durationTicks).toBe(Math.floor(value.expectedClip.durationTicks/2));expect(Object.keys(after.clips)).toHaveLength(Object.keys(value.expectedMidiClipMidpointSplit.clips).length+1);
  });
  it("captures all123 complete track originals and retains every peer",async()=>{
    changeStoredMain(p=>{for(let i=0;i<118;i++){const row=createTrack('audio','Recorded peer '+i,'#123456',HUMAN_ACTOR);p.tracks[row.id]=row;p.trackOrder.push(row.id);}});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),before=(await projects.getBranch(id))!;expect(Object.keys(capture.context.tracks)).toHaveLength(123);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSplit(before,(await projects.getBranch(id))!);
  });
  it("uses captured branch MIDI midpoint split originals when Main differs",async()=>{
    const id=await prepared();changeStoredMain(p=>{p.trackOrder.reverse();p.tracks[sourceId].name+=' Main';});const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId),before=(await projects.getBranch(id))!;expect(capture.context.tracks[sourceId].name).not.toBe(h.project.tracks[sourceId].name);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSplit(before,(await projects.getBranch(id))!);expect(main().tracks).toEqual(h.project.tracks);expect(main().trackOrder).toEqual(h.project.trackOrder);
  });
  it("preserves armed frozen collapse monitor input and MIDI references while selecting a take",async()=>{
    changeStoredMain(p=>{const row=p.tracks[sourceId];row.armed=true;row.frozen=true;row.collapsed=true;row.routing={...row.routing,inputDeviceId:'Recorded input <img src=x> &🙂',inputChannels:[0,7,0],midiInputDeviceId:'Recorded MIDI input',midiOutputDeviceId:'Recorded MIDI output',monitor:'on'};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSplit(before,(await projects.getBranch(id))!);
  });
  it("retains nested parent armed frozen collapse input and MIDI flags on MIDI midpoint split",async()=>{
    changeStoredMain(p=>{p.tracks[sourceId].parentId=parentId!;p.tracks[parentId!].childTrackIds=[sourceId];p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);const row=p.tracks[sourceId];row.armed=true;row.frozen=true;row.collapsed=true;row.routing={...row.routing,inputDeviceId:'Recorded input',inputChannels:[0,7,0],midiInputDeviceId:'Recorded MIDI input',midiOutputDeviceId:'Recorded MIDI output',monitor:'on'};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectSplit(before,(await projects.getBranch(id))!);
  });

});
