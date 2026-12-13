import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AIMuseProjectSchema, validateProjectIntegrity, createProject, entityBase, HUMAN_ACTOR, createTrack, type AIMuseProject, type ProjectTransaction, type Send, type SidechainRoute, type AudioClip, type TakeLane, type CompSegment, type MediaAsset, type MidiClip } from '@aimuse/core';
import { captureNotePhrase, duplicateNotePhrase } from '../../src/renderer/midi-note-duplication';
import { musicalNoteValues } from '../../src/common/midi-note-clipboard';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type MidiNotePhraseDuplicationRequest = Extract<common.HumanVariantRequest, { action: 'duplicate-midi-note-phrase' }>;
const originalAtomicWrite = persistence.atomicWriteFile;
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant MIDI note phrase duplication', () => {
  let root: string, serial = 0, projectId: string, peerId: string, sourceId: string, newSourceId: string, sourceFile: string, deviceId: string, parentId: string | null, laneIds: string[], clipIds: string[], segmentIds: string[], selectedClipId: string, selectedNoteIds: string[], destinationTick: number;
  const evidenceRoot = process.env.AIMUSE_VARIANT_MIDI_NOTE_PHRASE_DUPLICATION_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T10:00:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-midi-note-phrase-duplication-')); await mkdir(root, { recursive: true });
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
    seedComp(project); makeInstrument(project); seedPhrase(project);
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
  const prepared = async () => { validateProjectIntegrity(main()); return (await projects.createBranch(projectId, 'MIDI note phrase duplication proposal', HUMAN_ACTOR)).variantId; };
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function snapshotContext(p: AIMuseProject) { return AIMuseProjectSchema.pick({ id:true, createdAt:true, tracks:true, clips:true, takeLanes:true, compSegments:true }).strict().parse({id:p.id,createdAt:p.createdAt,tracks:p.tracks,clips:p.clips,takeLanes:p.takeLanes,compSegments:p.compSegments}); }
  async function request(id:string):Promise<MidiNotePhraseDuplicationRequest> {
    const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
    return {action:'duplicate-midi-note-phrase',...frame(id),expectedComparison:comparison.comparisonCapture,expectedMidiNotePhraseDuplication:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedClip:AIMuseProjectSchema.shape.clips.valueType.options[1].parse(context.clips[selectedClipId]),noteIds:[...selectedNoteIds],destinationTick};
  }
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){const fn=model.captureVariantMidiNotePhraseDuplicationDraft;expect(typeof fn).toBe('function');return fn;}
  function producerFunction(){const fn=model.variantMidiNotePhraseDuplicationRequest;expect(typeof fn).toBe('function');return fn;}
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
  function drift(id:string,mode:'track'|'parent'|'device'|'order'|'sends'|'peer'|'clip'|'lane'|'segment'|'note') {
    const cached=privateBranch(id),p=structuredClone(cached.current);
    if(mode==='track')p.tracks[sourceId].gainDb++;else if(mode==='parent')p.tracks[parentId!].name+=' drift';else if(mode==='device')p.devices[deviceId].bypassed=!p.devices[deviceId].bypassed;else if(mode==='order')p.trackOrder.reverse();else if(mode==='sends')Object.values(p.sends)[0].gainDb++;else if(mode==='peer')p.sidechains[peerId].busIndex++;else if(mode==='clip')p.clips[clipIds[0]].name+=' drift';else if(mode==='lane')p.takeLanes[laneIds[0]].name+=' drift';else if(mode==='note')(p.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[0]].velocity+=0.01;else p.compSegments[segmentIds[0]].endTick--;
    cached.current=p;
  }
  function makeInstrument(p:AIMuseProject) {
    p.tracks[sourceId].kind='instrument';
    for(const clip of Object.values(p.clips).filter(row=>row.trackId===sourceId)) {
      const note={...entityBase('note',HUMAN_ACTOR),startTick:23,durationTicks:47,pitch:61,velocity:0.8123456789,releaseVelocity:0.123456789,channel:3,probability:0.875},control={...entityBase('cc',HUMAN_ACTOR),tick:29,controller:74,value:0.6123456789,channel:3},bend={...entityBase('bend',HUMAN_ACTOR),tick:31,value:-0.3123456789,channel:3};
      const midi:MidiClip={id:clip.id,revision:clip.revision,createdAt:clip.createdAt,updatedAt:clip.updatedAt,createdBy:clip.createdBy,updatedBy:clip.updatedBy,kind:'midi',trackId:clip.trackId,name:clip.name,color:clip.color,startTick:clip.startTick,durationTicks:clip.durationTicks,muted:clip.muted,gainDb:clip.gainDb,fadeIn:structuredClone(clip.fadeIn),fadeOut:structuredClone(clip.fadeOut),loopEnabled:clip.loopEnabled,...(clip.takeLaneId===undefined?{}:{takeLaneId:clip.takeLaneId}),notes:{[note.id]:note},noteOrder:[note.id],controls:{[control.id]:control},controlOrder:[control.id],pitchBends:{[bend.id]:bend},pitchBendOrder:[bend.id]};p.clips[clip.id]=midi;
    }
  }
  function seedPhrase(p:AIMuseProject) {
    const clip=p.clips[selectedClipId]as MidiClip,first=Object.values(clip.notes)[0],second={...entityBase('note',HUMAN_ACTOR),startTick:173,durationTicks:93,pitch:67,velocity:0.73456789,releaseVelocity:0.3456789,channel:12,probability:0.625},unselected={...entityBase('note',HUMAN_ACTOR),startTick:901,durationTicks:12,pitch:40,velocity:0.2,releaseVelocity:0.7,channel:1,probability:0.5};
    clip.notes[second.id]=second;clip.notes[unselected.id]=unselected;clip.noteOrder.push(second.id,unselected.id);selectedNoteIds=[second.id,first.id];destinationTick=960;
  }
  function expectDuplicated(before:AIMuseProject,after:AIMuseProject) {
    const original=before.clips[selectedClipId]as MidiClip,clip=after.clips[selectedClipId]as MidiClip,newIds=clip.noteOrder.filter(id=>!Object.hasOwn(original.notes,id)),phrase=captureNotePhrase(original,selectedNoteIds),copied=duplicateNotePhrase(original,phrase,String(destinationTick));
    expect(newIds).toHaveLength(selectedNoteIds.length);const added=Object.fromEntries(newIds.map((id,index)=>[id,{...musicalNoteValues(copied.notes[index]),id,revision:0,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),createdBy:HUMAN_ACTOR.id,updatedBy:HUMAN_ACTOR.id}]));
    expect(clip).toEqual({...original,revision:original.revision+selectedNoteIds.length,updatedAt:new Date().toISOString(),updatedBy:HUMAN_ACTOR.id,notes:{...original.notes,...added},noteOrder:[...original.noteOrder,...newIds]});
    expect(after.tracks).toEqual(before.tracks);expect(after.takeLanes).toEqual(before.takeLanes);expect(after.trackOrder).toEqual(before.trackOrder);
    for(const[id,row]of Object.entries(before.clips))if(id!==selectedClipId)expect(after.clips[id]).toEqual(row);
    for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
    return {original,clip,newIds,notes:newIds.map(id=>clip.notes[id]),phrase};
  }

  it("[615 baseline] admits nine strict full MIDI phrase duplication fields",async()=>{
    const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedMidiNotePhraseDuplication','expectedTrack','expectedClip','noteIds','destinationTick'].sort());
  });
  it("[615 baseline] captures detached full source and selected notes with authored destination producer",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),before=structuredClone(capture),value=producerFunction()(capture,h.project,h.variant,destinationTick);expect(value).toEqual(await request(id));expect(capture.notes).toEqual(selectedNoteIds.map(id=>capture.clip.notes[id]));expect(capture.noteIds).toEqual(selectedNoteIds);value.noteIds.reverse();value.expectedClip.notes[selectedNoteIds[0]].velocity=0.3;value.expectedMidiNotePhraseDuplication.takeLanes[laneIds[0]].name+=' mutation';expect(capture).toEqual(before);
  });
  it("[615 baseline] duplicates one HUMAN phrase transaction with canonical history persistence and Main retained",async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),oldSnapshot=main().variants[id].snapshotAssetId,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,spy=vi.spyOn(projects as unknown as {applyBranchUnlocked(...args:unknown[]):Promise<unknown>},'applyBranchUnlocked');expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(spy).toHaveBeenCalledTimes(1);const tx=spy.mock.calls[0][1]as ProjectTransaction;expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.operations).toHaveLength(selectedNoteIds.length);const original=before.clips[selectedClipId]as MidiClip,start=Math.min(...selectedNoteIds.map(id=>original.notes[id].startTick));for(const[ index,op]of tx.operations.entries()){expect(op.kind).toBe('midi.note.add');if(op.kind!=='midi.note.add')throw new Error('Expected note add');const note=original.notes[selectedNoteIds[index]];expect(op.clipId).toBe(selectedClipId);expect(op.expectedRevision).toBe(original.revision+index);expect(Object.hasOwn(original.notes,op.note.id)).toBe(false);expect(op.note).toEqual({...musicalNoteValues(note),startTick:destinationTick+(note.startTick-start),id:op.note.id,revision:0,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),createdBy:HUMAN_ACTOR.id,updatedBy:HUMAN_ACTOR.id});}const after=(await projects.getBranch(id))!;expectDuplicated(before,after);for(const key of retainedKeys)expect(main()[key],key).toEqual(beforeMain[key]);for(const key of['clips','takeLanes','tracks','sends']as const)expect(main()[key]).toEqual(beforeMain[key]);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls+1);const newSnapshot=main().variants[id].snapshotAssetId;expect(newSnapshot).not.toBe(oldSnapshot);const bytes=await snapshotBytes();(projects as unknown as {branches:Map<string,unknown>}).branches.delete(id);expectDuplicated(before,(await projects.getBranch(id))!);expect(await projects.undo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);const undone=(await projects.getBranch(id))!;for(const key of['clips','tracks','takeLanes','compSegments']as const)expect(undone[key]).toEqual(before[key]);expect(await projects.redo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'});expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);const redone=(await projects.getBranch(id))!;for(const key of['clips','tracks','takeLanes','compSegments']as const)expect(redone[key]).toEqual(after[key]);expect(await snapshotBytes()).toEqual(bytes);
  });
  it("preserves explicit selection order relative timing and every musical expression field",async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(parts.notes.map(note=>note.startTick)).toEqual([1110,960]);expect(parts.notes.map(note=>note.durationTicks)).toEqual([93,47]);expect(parts.notes.map(note=>note.pitch)).toEqual([67,61]);expect(parts.notes.map(note=>note.channel)).toEqual([12,3]);expect(parts.notes.map(note=>note.probability)).toEqual([0.625,0.875]);expect(parts.clip.controls).toEqual(parts.original.controls);expect(parts.clip.pitchBends).toEqual(parts.original.pitchBends);
  });
  it("supports unlaned MIDI owner without assigning new clips or take memberships",async()=>{
    changeStoredMain(p=>{p.tracks[sourceId].kind='midi';for(const clip of Object.values(p.clips))delete clip.takeLaneId;p.takeLanes={};p.compSegments={};p.sends={};p.sidechains={};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(parts.notes).toHaveLength(2);
  });
  it("supports instrument owner with complete recorded lanes and comp retained",async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(parts.clip.takeLaneId).toBe(parts.original.takeLaneId);
  });
  it("duplicates at explicit destination 0 including overlap or stored outside clip",async()=>{
    destinationTick=0;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(Math.min(...parts.notes.map(note=>note.startTick))).toBe(destinationTick);
  });
  it("duplicates at explicit destination 23 including overlap or stored outside clip",async()=>{
    destinationTick=23;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(Math.min(...parts.notes.map(note=>note.startTick))).toBe(destinationTick);
  });
  it("duplicates at explicit destination 2400 including overlap or stored outside clip",async()=>{
    destinationTick=2400;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(Math.min(...parts.notes.map(note=>note.startTick))).toBe(destinationTick);
  });
  it("duplicates a looped clip without changing the loop playback range",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.loopEnabled=true;clip.loopLengthTicks=480;});destinationTick=500;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(parts.clip.loopEnabled).toBe(true);expect(parts.clip.loopLengthTicks).toBe(480);expect(Math.max(...parts.notes.map(note=>note.startTick+note.durationTicks))).toBeGreaterThan(480);
  });
  it("duplicates retained notes on a one-tick clip without extending arrangement length",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.durationTicks=1;clip.fadeIn.durationTicks=0;clip.fadeOut.durationTicks=0;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(parts.clip.durationTicks).toBe(1);
  });
  it("accepts full 200-character source clip name without adding a clip suffix",async()=>{
    changeStoredMain(p=>{p.clips[selectedClipId].name='界'.repeat(200);});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(parts.clip.name).toHaveLength(200);
  });
  it("accepts one explicit note and keeps every unselected original",async()=>{
    selectedNoteIds=[selectedNoteIds[1]];const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(parts.notes).toHaveLength(1);
  });
  it("accepts exactly 512 source notes as one canonical bounded transaction",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes={};clip.noteOrder=[];for(let i=0;i<512;i++){const note={...entityBase('note',HUMAN_ACTOR),startTick:i*2+1,durationTicks:1+i%3,pitch:i%128,velocity:0.75,releaseVelocity:0.125,channel:i%16,probability:0.7};clip.notes[note.id]=note;clip.noteOrder.push(note.id);}selectedNoteIds=[...clip.noteOrder].reverse();});destinationTick=9000;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(parts.notes).toHaveLength(512);expect(Object.keys(parts.clip.notes)).toHaveLength(1024);
  });
  it("accepts maximum exact local destination with last copied end at safe integer bound",async()=>{
    const clip=main().clips[selectedClipId]as MidiClip,selected=selectedNoteIds.map(id=>clip.notes[id]),span=Math.max(...selected.map(note=>note.startTick+note.durationTicks))-Math.min(...selected.map(note=>note.startTick));destinationTick=Number.MAX_SAFE_INTEGER-span;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(Math.max(...parts.notes.map(note=>note.startTick+note.durationTicks))).toBe(Number.MAX_SAFE_INTEGER);
  });
  it("retains own-map note IDs named revision and updatedAt",async()=>{
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;for(const[index,id]of[...selectedNoteIds].entries()){const next=index===0?'revision':'updatedAt',note=clip.notes[id];delete clip.notes[id];clip.notes[next]={...note,id:next};clip.noteOrder=clip.noteOrder.map(value=>value===id?next:value);selectedNoteIds[index]=next;}});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(parts.original.notes.revision).toBeDefined();expect(parts.clip.notes.revision).toEqual(parts.original.notes.revision);
  });
  it("exposes musical-only preview with source originals separate from new identities",async()=>{
    const id=await prepared(),value=await request(id),preview=common.humanVariantMidiNotePhraseDuplicationPreview(value.expectedClip,value.noteIds,value.destinationTick);expect(preview).toEqual({clipId:selectedClipId,sourceNoteIds:selectedNoteIds,sourceStartTick:23,sourceEndTick:266,destinationTick:960,destinationEndTick:1203,proposedNotes:selectedNoteIds.map(id=>({...musicalNoteValues(value.expectedClip.notes[id]),startTick:960+(value.expectedClip.notes[id].startTick-23)}))});expect(preview.proposedNotes.every(note=>Object.keys(note).sort().join(',')===['startTick','durationTicks','pitch','velocity','releaseVelocity','channel','probability'].sort().join(','))).toBe(true);
  });
  it("refuses negative MIDI phrase destination",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown=-1;Object.assign(value,{destinationTick:invalid});expect(common.isHumanVariantMidiNotePhraseDuplicationDestinationValid(value.expectedClip,value.noteIds,invalid as number)).toBe(false);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);expect(()=>producerFunction()(capture,h.project,h.variant,invalid as number)).toThrow();await refuse(value,id);
  });
  it("refuses fraction MIDI phrase destination",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown=0.5;Object.assign(value,{destinationTick:invalid});expect(common.isHumanVariantMidiNotePhraseDuplicationDestinationValid(value.expectedClip,value.noteIds,invalid as number)).toBe(false);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);expect(()=>producerFunction()(capture,h.project,h.variant,invalid as number)).toThrow();await refuse(value,id);
  });
  it("refuses numeric string MIDI phrase destination",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown='960';Object.assign(value,{destinationTick:invalid});expect(common.isHumanVariantMidiNotePhraseDuplicationDestinationValid(value.expectedClip,value.noteIds,invalid as number)).toBe(false);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);expect(()=>producerFunction()(capture,h.project,h.variant,invalid as number)).toThrow();await refuse(value,id);
  });
  it("refuses blank string MIDI phrase destination",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown='';Object.assign(value,{destinationTick:invalid});expect(common.isHumanVariantMidiNotePhraseDuplicationDestinationValid(value.expectedClip,value.noteIds,invalid as number)).toBe(false);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);expect(()=>producerFunction()(capture,h.project,h.variant,invalid as number)).toThrow();await refuse(value,id);
  });
  it("refuses Boolean MIDI phrase destination",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown=true;Object.assign(value,{destinationTick:invalid});expect(common.isHumanVariantMidiNotePhraseDuplicationDestinationValid(value.expectedClip,value.noteIds,invalid as number)).toBe(false);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);expect(()=>producerFunction()(capture,h.project,h.variant,invalid as number)).toThrow();await refuse(value,id);
  });
  it("refuses null MIDI phrase destination",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown=null;Object.assign(value,{destinationTick:invalid});expect(common.isHumanVariantMidiNotePhraseDuplicationDestinationValid(value.expectedClip,value.noteIds,invalid as number)).toBe(false);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);expect(()=>producerFunction()(capture,h.project,h.variant,invalid as number)).toThrow();await refuse(value,id);
  });
  it("refuses undefined MIDI phrase destination",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown=undefined;Object.assign(value,{destinationTick:invalid});expect(common.isHumanVariantMidiNotePhraseDuplicationDestinationValid(value.expectedClip,value.noteIds,invalid as number)).toBe(false);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);expect(()=>producerFunction()(capture,h.project,h.variant,invalid as number)).toThrow();await refuse(value,id);
  });
  it("refuses NaN MIDI phrase destination",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown=NaN;Object.assign(value,{destinationTick:invalid});expect(common.isHumanVariantMidiNotePhraseDuplicationDestinationValid(value.expectedClip,value.noteIds,invalid as number)).toBe(false);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);expect(()=>producerFunction()(capture,h.project,h.variant,invalid as number)).toThrow();await refuse(value,id);
  });
  it("refuses Infinity MIDI phrase destination",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown=Infinity;Object.assign(value,{destinationTick:invalid});expect(common.isHumanVariantMidiNotePhraseDuplicationDestinationValid(value.expectedClip,value.noteIds,invalid as number)).toBe(false);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);expect(()=>producerFunction()(capture,h.project,h.variant,invalid as number)).toThrow();await refuse(value,id);
  });
  it("refuses unsafe integer MIDI phrase destination",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown=Number.MAX_SAFE_INTEGER+1;Object.assign(value,{destinationTick:invalid});expect(common.isHumanVariantMidiNotePhraseDuplicationDestinationValid(value.expectedClip,value.noteIds,invalid as number)).toBe(false);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);expect(()=>producerFunction()(capture,h.project,h.variant,invalid as number)).toThrow();await refuse(value,id);
  });
  it("refuses overflowing end MIDI phrase destination",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown=Number.MAX_SAFE_INTEGER-242;Object.assign(value,{destinationTick:invalid});expect(common.isHumanVariantMidiNotePhraseDuplicationDestinationValid(value.expectedClip,value.noteIds,invalid as number)).toBe(false);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);expect(()=>producerFunction()(capture,h.project,h.variant,invalid as number)).toThrow();await refuse(value,id);
  });
  it("refuses omitted recorded note selection without fallback",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown=undefined;Object.assign(value,{noteIds:invalid});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);const h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string[])).toThrow();await refuse(value,id);
  });
  it("refuses null recorded note selection without fallback",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown=null;Object.assign(value,{noteIds:invalid});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);const h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string[])).toThrow();await refuse(value,id);
  });
  it("refuses scalar recorded note selection without fallback",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown=selectedNoteIds[0];Object.assign(value,{noteIds:invalid});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);const h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string[])).toThrow();await refuse(value,id);
  });
  it("refuses Boolean recorded note selection without fallback",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown=true;Object.assign(value,{noteIds:invalid});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);const h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string[])).toThrow();await refuse(value,id);
  });
  it("refuses empty recorded note selection without fallback",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown=[];Object.assign(value,{noteIds:invalid});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);const h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string[])).toThrow();await refuse(value,id);
  });
  it("refuses duplicate recorded note selection without fallback",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown=[selectedNoteIds[0],selectedNoteIds[0]];Object.assign(value,{noteIds:invalid});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);const h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string[])).toThrow();await refuse(value,id);
  });
  it("refuses foreign recorded note selection without fallback",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown=['unknown_note'];Object.assign(value,{noteIds:invalid});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);const h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string[])).toThrow();await refuse(value,id);
  });
  it("refuses coerced recorded note selection without fallback",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown=[1];Object.assign(value,{noteIds:invalid});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);const h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string[])).toThrow();await refuse(value,id);
  });
  it("refuses oversized recorded note selection without fallback",async()=>{
    const id=await prepared(),value=await request(id),invalid:unknown=Array.from({length:513},(_,i)=>'note_'+i);Object.assign(value,{noteIds:invalid});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);const h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string[])).toThrow();await refuse(value,id);
  });
  it('rejects every caller-only authority key before effects', async () => {
    const id = await prepared();
    const extras = {
      actor: 'forged', operations: 'forged', clipboard: 'forged',
      notes: 'forged', noteValues: 'forged', noteId: 'forged',
      sourceStartTick: 'forged', sourceEndTick: 'forged', destinationClipId: 'forged',
      destinationTrackId: 'forged', expectedNotes: 'forged', preserveMidiState: 'forged',
      clipId: 'forged', expectedClipRevision: 'forged', expectedTakeLaneId: 'forged',
    };
    const packet = withRejectedAuthority(await request(id), extras);
    await refuse(packet, id);
  });
  it("withholds invalid phrase source note map identity",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNotePhraseDuplication;Object.values(clip.notes)[0].id='wrong_note';context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNotePhraseDuplicationEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNotePhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid phrase source missing note order",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNotePhraseDuplication;clip.noteOrder=[];context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNotePhraseDuplicationEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNotePhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid phrase source duplicate note order",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNotePhraseDuplication;clip.noteOrder.push(clip.noteOrder[0]);context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNotePhraseDuplicationEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNotePhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid phrase source missing controller order",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNotePhraseDuplication;clip.controlOrder=[];context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNotePhraseDuplicationEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNotePhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid phrase source missing bend order",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNotePhraseDuplication;clip.pitchBendOrder=[];context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNotePhraseDuplicationEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNotePhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid phrase source unsafe note end",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNotePhraseDuplication;clip.notes[selectedNoteIds[0]].durationTicks=Number.MAX_SAFE_INTEGER;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNotePhraseDuplicationEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNotePhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid phrase source unsafe clip end",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNotePhraseDuplication;clip.startTick=Number.MAX_SAFE_INTEGER-1000;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNotePhraseDuplicationEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNotePhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid phrase source unsafe revision sequence",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNotePhraseDuplication;clip.revision=Number.MAX_SAFE_INTEGER;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNotePhraseDuplicationEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNotePhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid phrase source missing track membership",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNotePhraseDuplication;value.expectedTrack.clipIds=value.expectedTrack.clipIds.filter(id=>id!==clip.id);context.tracks[sourceId]=structuredClone(value.expectedTrack);context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNotePhraseDuplicationEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNotePhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid phrase source duplicate track membership",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNotePhraseDuplication;value.expectedTrack.clipIds.push(clip.id);context.tracks[sourceId]=structuredClone(value.expectedTrack);context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNotePhraseDuplicationEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNotePhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid phrase source missing take membership",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNotePhraseDuplication;context.takeLanes[laneIds[0]].clipIds=[];context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNotePhraseDuplicationEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNotePhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid phrase source duplicate take membership",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNotePhraseDuplication;context.takeLanes[laneIds[0]].clipIds.push(clip.id);context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNotePhraseDuplicationEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNotePhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid phrase source foreign take owner",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNotePhraseDuplication;context.takeLanes[laneIds[0]].trackId=newSourceId;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNotePhraseDuplicationEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNotePhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid phrase source two take memberships",async()=>{
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNotePhraseDuplication;context.takeLanes[laneIds[1]].clipIds.push(clip.id);context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNotePhraseDuplicationEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNotePhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("refuses unsupported audio MIDI phrase owner",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="audio";value.expectedMidiNotePhraseDuplication.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantMidiNotePhraseDuplicationEligible(value.expectedMidiNotePhraseDuplication,value.expectedTrack,value.expectedClip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNotePhraseDuplicationContext=value.expectedMidiNotePhraseDuplication;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("refuses unsupported aux MIDI phrase owner",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="aux";value.expectedMidiNotePhraseDuplication.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantMidiNotePhraseDuplicationEligible(value.expectedMidiNotePhraseDuplication,value.expectedTrack,value.expectedClip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNotePhraseDuplicationContext=value.expectedMidiNotePhraseDuplication;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("refuses unsupported folder MIDI phrase owner",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="folder";value.expectedMidiNotePhraseDuplication.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantMidiNotePhraseDuplicationEligible(value.expectedMidiNotePhraseDuplication,value.expectedTrack,value.expectedClip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNotePhraseDuplicationContext=value.expectedMidiNotePhraseDuplication;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("refuses unsupported master MIDI phrase owner",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="master";value.expectedMidiNotePhraseDuplication.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantMidiNotePhraseDuplicationEligible(value.expectedMidiNotePhraseDuplication,value.expectedTrack,value.expectedClip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNotePhraseDuplicationContext=value.expectedMidiNotePhraseDuplication;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("producer pins captured selection order",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);capture.noteIds.reverse();expect(()=>producerFunction()(capture,h.project,h.variant,destinationTick)).toThrow();
  });
  it("producer pins captured selection missing",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);capture.noteIds=[];expect(()=>producerFunction()(capture,h.project,h.variant,destinationTick)).toThrow();
  });
  it("producer pins captured selected originals order",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);capture.notes.reverse();expect(()=>producerFunction()(capture,h.project,h.variant,destinationTick)).toThrow();
  });
  it("producer pins captured selected velocity",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);capture.notes[0].velocity=0.3;expect(()=>producerFunction()(capture,h.project,h.variant,destinationTick)).toThrow();
  });
  it("producer pins captured selected metadata",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);capture.notes[0].updatedBy='forged';expect(()=>producerFunction()(capture,h.project,h.variant,destinationTick)).toThrow();
  });
  it("producer pins captured selected extra authority",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);Object.assign(capture.notes[0],{actor:'forged'});expect(()=>producerFunction()(capture,h.project,h.variant,destinationTick)).toThrow();
  });
  it("producer pins captured selected missing",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);capture.notes.pop();expect(()=>producerFunction()(capture,h.project,h.variant,destinationTick)).toThrow();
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
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);capture.clip.gainDb++;expect(()=>producerFunction()(capture,h.project,h.variant,destinationTick)).toThrow();
  });
  it("capture refuses omitted clip selector without coercion",async()=>{
    const id=await prepared(),h=await local(id),invalid:unknown=undefined;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,invalid as string,selectedNoteIds)).toThrow();
  });
  it("capture refuses number clip selector without coercion",async()=>{
    const id=await prepared(),h=await local(id),invalid:unknown=1;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,invalid as string,selectedNoteIds)).toThrow();
  });
  it("capture refuses Boolean clip selector without coercion",async()=>{
    const id=await prepared(),h=await local(id),invalid:unknown=false;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,invalid as string,selectedNoteIds)).toThrow();
  });
  it("capture refuses omitted track selector without coercion",async()=>{
    const id=await prepared(),h=await local(id),invalid:unknown=undefined;expect(()=>captureFunction()(h.review,h.project,h.variant,invalid as string,selectedClipId,selectedNoteIds)).toThrow();
  });
  it("capture refuses number track selector without coercion",async()=>{
    const id=await prepared(),h=await local(id),invalid:unknown=1;expect(()=>captureFunction()(h.review,h.project,h.variant,invalid as string,selectedClipId,selectedNoteIds)).toThrow();
  });
  it("capture refuses Boolean track selector without coercion",async()=>{
    const id=await prepared(),h=await local(id),invalid:unknown=false;expect(()=>captureFunction()(h.review,h.project,h.variant,invalid as string,selectedClipId,selectedNoteIds)).toThrow();
  });
  it("requires exact MIDI note phrase duplication track name originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.name+=' forged';await refuse(value,id);
  });
  it("requires exact MIDI note phrase duplication track revision originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.revision++;await refuse(value,id);
  });
  it("requires exact MIDI note phrase duplication track creation originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedTrack.createdAt='2026-10-15T10:00:00.000Z';await refuse(value,id);
  });
  it("requires exact MIDI note phrase duplication context creation originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedMidiNotePhraseDuplication.createdAt='2026-10-15T10:00:00.000Z';await refuse(value,id);
  });
  it("requires exact MIDI note phrase duplication context project originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedMidiNotePhraseDuplication.id='forged';await refuse(value,id);
  });
  it("requires exact MIDI note phrase duplication peer active flag originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedMidiNotePhraseDuplication.takeLanes[laneIds[0]].active=false;await refuse(value,id);
  });
  it("requires exact MIDI note phrase duplication full clip name originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedMidiNotePhraseDuplication.clips[clipIds[0]].name+=' forged';await refuse(value,id);
  });
  it("requires exact MIDI note phrase duplication comp range originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedMidiNotePhraseDuplication.compSegments[segmentIds[0]].endTick--;await refuse(value,id);
  });
  it("requires exact MIDI note phrase duplication missing lane originals",async()=>{
    const id=await prepared(),value=await request(id);delete value.expectedMidiNotePhraseDuplication.takeLanes[laneIds[0]];await refuse(value,id);
  });
  it("requires exact MIDI note phrase duplication missing clip originals",async()=>{
    const id=await prepared(),value=await request(id);delete value.expectedMidiNotePhraseDuplication.clips[clipIds[0]];await refuse(value,id);
  });
  it("requires exact MIDI note phrase duplication dictionary identity originals",async()=>{
    const id=await prepared(),value=await request(id);value.expectedMidiNotePhraseDuplication.takeLanes[laneIds[1]].id='wrong';await refuse(value,id);
  });
  it("requires exact MIDI note phrase duplication extra context originals",async()=>{
    const id=await prepared(),value=await request(id);Object.assign(value.expectedMidiNotePhraseDuplication,{actor:'forged'});await refuse(value,id);
  });
  it("refuses current MIDI note phrase duplication track drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"track");await refuse(value,id);
  });
  it("refuses current MIDI note phrase duplication parent drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"parent");await refuse(value,id);
  });
  it("refuses current MIDI note phrase duplication device drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"device");await refuse(value,id);
  });
  it("refuses current MIDI note phrase duplication order drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"order");await refuse(value,id);
  });
  it("refuses current MIDI note phrase duplication sends drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"sends");await refuse(value,id);
  });
  it("refuses current MIDI note phrase duplication peer drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"peer");await refuse(value,id);
  });
  it("refuses current MIDI note phrase duplication clip drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"clip");await refuse(value,id);
  });
  it("refuses current MIDI note phrase duplication lane drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"lane");await refuse(value,id);
  });
  it("refuses current MIDI note phrase duplication segment drift",async()=>{
    const id=await prepared(),value=await request(id);drift(id,"segment");await refuse(value,id);
  });
  it("producer pins MIDI note phrase duplication context scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),producer=producerFunction();capture.context.takeLanes[laneIds[0]].name+=' changed';expect(()=>producer(capture,h.project,h.variant,destinationTick)).toThrow();
  });
  it("producer pins MIDI note phrase duplication track scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),producer=producerFunction();capture.track.name+=' changed';expect(()=>producer(capture,h.project,h.variant,destinationTick)).toThrow();
  });
  it("producer pins MIDI note phrase duplication projectName scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),producer=producerFunction();capture.projectName+=' changed';expect(()=>producer(capture,h.project,h.variant,destinationTick)).toThrow();
  });
  it("producer pins MIDI note phrase duplication variantName scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),producer=producerFunction();capture.variantName+=' changed';expect(()=>producer(capture,h.project,h.variant,destinationTick)).toThrow();
  });
  it("producer pins MIDI note phrase duplication review-context scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),producer=producerFunction();capture.review.comparison.variantMidiNotePhraseDuplicationContext!.clips[clipIds[0]].name+=' changed';expect(()=>producer(capture,h.project,h.variant,destinationTick)).toThrow();
  });
  it("producer pins MIDI note phrase duplication project-creation scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),producer=producerFunction();const p={...h.project,createdAt:'2026-10-15T10:00:00.000Z'};expect(()=>producer(capture,p,h.variant,destinationTick)).toThrow();
  });
  it("producer pins MIDI note phrase duplication variant-creation scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),producer=producerFunction();const variant={...h.variant,createdAt:'2026-10-15T10:00:00.000Z'};expect(()=>producer(capture,h.project,variant,destinationTick)).toThrow();
  });
  it("producer pins MIDI note phrase duplication missing-context scope",async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),producer=producerFunction();delete capture.review.comparison.variantMidiNotePhraseDuplicationContext;expect(()=>producer(capture,h.project,h.variant,destinationTick)).toThrow();
  });
  it("refuses queued parent drift at MIDI note phrase duplication admission",async()=>{
    const id=await prepared(),value=await request(id),beforeMain=structuredClone(main()),beforeBytes=await snapshotBytes(),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,prepareCount=audio.prepareProject.mock.calls.length,queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,"parent");});const pending=projects.manageHumanVariants(value);await Promise.resolve();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);expect(main()).toEqual(beforeMain);expect(writes.mock.calls).toHaveLength(writeCount);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount);expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount);expect(await snapshotBytes()).toEqual(beforeBytes);
  });
  it("preserves late MIDI note phrase duplication snapshot parent drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"parent");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectDuplicated(before,candidate);
  });
  it("preserves late MIDI note phrase duplication snapshot peer drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"peer");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectDuplicated(before,candidate);
  });
  it("preserves late MIDI note phrase duplication snapshot Main drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectDuplicated(before,candidate);
  });
  it("preserves late MIDI note phrase duplication graph parent drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"parent");};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectDuplicated(before,candidate);
  });
  it("preserves late MIDI note phrase duplication graph peer drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"peer");};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectDuplicated(before,candidate);
  });
  it("preserves late MIDI note phrase duplication graph Main drift and attempted snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectDuplicated(before,candidate);
  });
  it("allows only one simultaneous captured MIDI note phrase duplication commit",async()=>{
    const id=await prepared(),value=await request(id),results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);const after=(await projects.getBranch(id))!,clip=after.clips[selectedClipId]as MidiClip;expect(clip.revision).toBe(value.expectedClip.revision+selectedNoteIds.length);expect(Object.keys(clip.notes)).toHaveLength(Object.keys(value.expectedClip.notes).length+selectedNoteIds.length);expect(after.tracks[sourceId]).toEqual(value.expectedTrack);expect(Object.keys(after.clips)).toHaveLength(Object.keys(value.expectedMidiNotePhraseDuplication.clips).length);
  });
  it("captures all123 complete track originals and retains every peer",async()=>{
    changeStoredMain(p=>{for(let i=0;i<118;i++){const row=createTrack('audio','Recorded peer '+i,'#123456',HUMAN_ACTOR);p.tracks[row.id]=row;p.trackOrder.push(row.id);}});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),before=(await projects.getBranch(id))!;expect(Object.keys(capture.context.tracks)).toHaveLength(123);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,destinationTick))).toMatchObject({kind:'edit',result:{status:'committed'}});expectDuplicated(before,(await projects.getBranch(id))!);
  });
  it("uses captured branch MIDI note phrase duplication originals when Main differs",async()=>{
    const id=await prepared();changeStoredMain(p=>{p.trackOrder.reverse();p.tracks[sourceId].name+=' Main';});const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),before=(await projects.getBranch(id))!;expect(capture.context.tracks[sourceId].name).not.toBe(h.project.tracks[sourceId].name);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,destinationTick))).toMatchObject({kind:'edit',result:{status:'committed'}});expectDuplicated(before,(await projects.getBranch(id))!);expect(main().tracks).toEqual(h.project.tracks);expect(main().trackOrder).toEqual(h.project.trackOrder);
  });
  it("preserves armed frozen collapse monitor input and MIDI references during note duplication",async()=>{
    changeStoredMain(p=>{const row=p.tracks[sourceId];row.armed=true;row.frozen=true;row.collapsed=true;row.routing={...row.routing,inputDeviceId:'Recorded input <img src=x> &🙂',inputChannels:[0,7,0],midiInputDeviceId:'Recorded MIDI input',midiOutputDeviceId:'Recorded MIDI output',monitor:'on'};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectDuplicated(before,(await projects.getBranch(id))!);
  });
  it("retains nested parent armed frozen collapse input and MIDI flags on MIDI note phrase duplication",async()=>{
    changeStoredMain(p=>{p.tracks[sourceId].parentId=parentId!;p.tracks[parentId!].childTrackIds=[sourceId];p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);const row=p.tracks[sourceId];row.armed=true;row.frozen=true;row.collapsed=true;row.routing={...row.routing,inputDeviceId:'Recorded input',inputChannels:[0,7,0],midiInputDeviceId:'Recorded MIDI input',midiOutputDeviceId:'Recorded MIDI output',monitor:'on'};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectDuplicated(before,(await projects.getBranch(id))!);
  });
  it("refuses missing full phrase source clip original",async()=>{
    const id=await prepared(),value=await request(id);Object.assign(value,{expectedClip:undefined});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses null full phrase source clip original",async()=>{
    const id=await prepared(),value=await request(id);Object.assign(value,{expectedClip:null});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses scalar full phrase source clip original",async()=>{
    const id=await prepared(),value=await request(id);Object.assign(value,{expectedClip:7});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses Boolean full phrase source clip original",async()=>{
    const id=await prepared(),value=await request(id);Object.assign(value,{expectedClip:true});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses array full phrase source clip original",async()=>{
    const id=await prepared(),value=await request(id);Object.assign(value,{expectedClip:[]});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses current selected note drift before phrase duplication",async()=>{
    const id=await prepared(),value=await request(id);drift(id,'note');await refuse(value,id);
  });
  it("preserves late snapshot selected note drift and attempted phrase snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,'note');};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!]).toEqual(before.tracks[parentId!]);expect((after.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[0]].velocity).toBe((before.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[0]].velocity+0.01);expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectDuplicated(before,candidate);
  });
  it("preserves late graph selected note drift and attempted phrase snapshot",async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,'note');};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!]).toEqual(before.tracks[parentId!]);expect((after.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[0]].velocity).toBe((before.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[0]].velocity+0.01);expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectDuplicated(before,candidate);
  });

});
