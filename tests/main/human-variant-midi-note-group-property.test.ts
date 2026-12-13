import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AIMuseProjectSchema, validateProjectIntegrity, createProject, entityBase, HUMAN_ACTOR, createTrack, applyProjectTransaction, type AIMuseProject, type ProjectTransaction, type Send, type SidechainRoute, type AudioClip, type TakeLane, type CompSegment, type MediaAsset, type MidiClip } from '@aimuse/core';
import { noteGroupProperty } from '../../src/renderer/midi-note-group';
import { musicalNoteValues } from '../../src/common/midi-note-clipboard';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type MidiNoteGroupPropertyRequest = Extract<common.HumanVariantRequest, { action: 'edit-midi-note-group-property' }>;
const originalAtomicWrite = persistence.atomicWriteFile;
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant MIDI note group property', () => {
  let root: string, serial = 0, projectId: string, peerId: string, sourceId: string, newSourceId: string, sourceFile: string, deviceId: string, parentId: string | null, laneIds: string[], clipIds: string[], segmentIds: string[], selectedClipId: string, selectedNoteIds: string[];
  let authoredChange: common.HumanVariantMidiNoteGroupPropertyChange;
  const evidenceRoot = process.env.AIMUSE_VARIANT_MIDI_NOTE_GROUP_PROPERTY_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    authoredChange={property:'pitch',value:70};
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T10:00:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-midi-note-group-property-')); await mkdir(root, { recursive: true });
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
  const prepared = async () => { validateProjectIntegrity(main()); return (await projects.createBranch(projectId, 'MIDI note group property proposal', HUMAN_ACTOR)).variantId; };
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function snapshotContext(p: AIMuseProject) { return AIMuseProjectSchema.pick({ id:true, createdAt:true, tracks:true, clips:true, takeLanes:true, compSegments:true }).strict().parse({id:p.id,createdAt:p.createdAt,tracks:p.tracks,clips:p.clips,takeLanes:p.takeLanes,compSegments:p.compSegments}); }
  async function request(id:string):Promise<MidiNoteGroupPropertyRequest> {
    const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
    return {action:'edit-midi-note-group-property',...frame(id),expectedComparison:comparison.comparisonCapture,expectedMidiNoteGroupProperty:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedClip:AIMuseProjectSchema.shape.clips.valueType.options[1].parse(context.clips[selectedClipId]),noteIds:[...selectedNoteIds],primaryNoteId:selectedNoteIds[0],change:{...authoredChange}};
  }
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){const fn=model.captureVariantMidiNoteGroupPropertyDraft;expect(typeof fn).toBe('function');return (review:model.VariantReview,project:AIMuseProject,variant:AIMuseProject['variants'][string]|undefined,trackId:string,clipId:string,ids:string[],primaryId=selectedNoteIds[0])=>fn(review,project,variant,trackId,clipId,ids,primaryId);}
  function producerFunction(){const fn=model.variantMidiNoteGroupPropertyRequest;expect(typeof fn).toBe('function');return (captured:ReturnType<typeof model.captureVariantMidiNoteGroupPropertyDraft>,project:AIMuseProject,variant:AIMuseProject['variants'][string]|undefined,change=authoredChange)=>fn(captured,project,variant,change);}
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
    clip.notes[second.id]=second;clip.notes[unselected.id]=unselected;clip.noteOrder.push(second.id,unselected.id);selectedNoteIds=[second.id,first.id];
  }



  function canonicalProperty(before:AIMuseProject,selection=selectedNoteIds,change=authoredChange,primary=selection[0]) {
    const clip=before.clips[selectedClipId]as MidiClip,tx:ProjectTransaction={id:'expected_main_group_property',clientOperationId:'expected_main_group_property',projectId:before.id,actor:HUMAN_ACTOR,label:'Edit MIDI notes',createdAt:new Date().toISOString(),checkpointPolicy:'none',operations:noteGroupProperty(clip,selection,primary,change.property,change.value)};
    return applyProjectTransaction(before,tx,{authenticatedActor:HUMAN_ACTOR}).project;
  }
  function expectEdited(before:AIMuseProject,after:AIMuseProject,change=authoredChange,selection=selectedNoteIds,primary=selection[0]) {
    const original=before.clips[selectedClipId]as MidiClip,clip=after.clips[selectedClipId]as MidiClip,canonical=canonicalProperty(before,selection,change,primary),expected=canonical.clips[selectedClipId]as MidiClip,operations=noteGroupProperty(original,selection,primary,change.property,change.value),touched=operations.map(op=>'noteId'in op?op.noteId:'');
    expect(clip).toEqual(expected);expect(clip.revision).toBe(original.revision+operations.length);expect(clip.noteOrder).toEqual(original.noteOrder);expect(Object.keys(clip.notes)).toEqual(Object.keys(original.notes));expect(clip.controls).toEqual(original.controls);expect(clip.controlOrder).toEqual(original.controlOrder);expect(clip.pitchBends).toEqual(original.pitchBends);expect(clip.pitchBendOrder).toEqual(original.pitchBendOrder);
    for(const[id,note]of Object.entries(original.notes))if(touched.includes(id)){expect(clip.notes[id].revision).toBe(note.revision+1);expect(clip.notes[id].updatedBy).toBe(HUMAN_ACTOR.id);expect(clip.notes[id].createdAt).toBe(note.createdAt);expect(clip.notes[id].createdBy).toBe(note.createdBy);}else expect(clip.notes[id]).toEqual(note);
    expect(after.tracks).toEqual(before.tracks);expect(after.takeLanes).toEqual(before.takeLanes);expect(after.trackOrder).toEqual(before.trackOrder);
    for(const[id,row]of Object.entries(before.clips))if(id!==selectedClipId)expect(after.clips[id]).toEqual(row);
    for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
    return {original,clip,notes:selection.map(id=>clip.notes[id]),selectedOriginals:selection.map(id=>original.notes[id]),canonical,operations,touched};
  }
  function previewFor(value:MidiNoteGroupPropertyRequest) { return common.humanVariantMidiNoteGroupPropertyPreview(value.expectedClip,value.noteIds,value.primaryNoteId,value.change); }
  function expectPreviewOracle(value:MidiNoteGroupPropertyRequest) {
    const before=value.expectedClip,preview=previewFor(value),operations=noteGroupProperty(before as MidiClip,value.noteIds,value.primaryNoteId,value.change.property,value.change.value);
    expect(preview.canonicalTouchedNoteIds).toEqual(operations.map(op=>'noteId'in op?op.noteId:''));expect(preview.canonicalClipRevisionIncrement).toBe(operations.length);expect(preview.canonicalTouchedNoteCount).toBe(operations.length);
    const core=operations.length ? canonicalProperty({...main(),clips:{...main().clips,[before.id]:before as MidiClip}},value.noteIds,value.change,value.primaryNoteId).clips[selectedClipId]as MidiClip : before as MidiClip;
    expect(preview.proposedNotes).toEqual(value.noteIds.map(id=>({sourceNoteId:id,...musicalNoteValues(core.notes[id])})));
    return preview;
  }

  it("[633 baseline] strict ten-field group property schema captures full originals and explicit primary", async () => {
    const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(value))).toHaveLength(10);expect(Object.keys(value.expectedMidiNoteGroupProperty)).toEqual(['id','createdAt','tracks','clips','takeLanes','compSegments']);expect(value.noteIds).toEqual(selectedNoteIds);expect(value.primaryNoteId).toBe(selectedNoteIds[0]);expect(value.change).toEqual({property:'pitch',value:70});
  });
  it("[633 baseline] detached group property capture requires separately authored change and primary originals", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);expect(capture.primaryNoteId).toBe(selectedNoteIds[0]);expect(capture.primaryNote).toEqual(capture.clip.notes[selectedNoteIds[0]]);expect(Object.hasOwn(capture,'change')).toBe(false);const packet=producerFunction()(capture,h.project,h.variant);expect(packet.change).toEqual({property:'pitch',value:70});const saved=structuredClone(packet);capture.primaryNote.pitch++;capture.notes[0].velocity=0;capture.context.tracks[sourceId].name+=' changed';expect(packet).toEqual(saved);expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("[633 baseline] canonical Main group property operation and Core result agree with independent pitch values", async () => {
    const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),response=await projects.manageHumanVariants(value);expect(response).toMatchObject({kind:'edit',result:{status:'committed'}});const preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.pitch)).toEqual([70,64]);expect(preview.sourceStartTick).toBe(23);expect(preview.sourceEndTick).toBe(266);expect(preview.canonicalClipRevisionIncrement).toBe(2);const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.pitch)).toEqual([70,64]);expect(r.operations).toEqual(selectedNoteIds.map((noteId,index)=>({kind:'midi.note.update',clipId:selectedClipId,noteId,changes:{pitch:index===0?70:64},expectedRevision:value.expectedClip.revision+index})));
  });
  it("matches unchanged Main pitch shared upper bound", async () => {
    authoredChange={property:'pitch',value:127};const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.pitch)).toEqual([127,121]);expect(preview.boundedDelta).toBe(60);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.pitch)).toEqual([127,121]);
  });
  it("matches unchanged Main pitch shared lower bound", async () => {
    authoredChange={property:'pitch',value:0};const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.pitch)).toEqual([6,0]);expect(preview.boundedDelta).toBe(-61);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.pitch)).toEqual([6,0]);
  });
  it("matches unchanged Main start shared lower bound", async () => {
    authoredChange={property:'startTick',value:0};const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.startTick)).toEqual([150,0]);expect(preview.boundedDelta).toBe(-23);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.startTick)).toEqual([150,0]);
  });
  it("matches unchanged Main duration shared lower bound", async () => {
    authoredChange={property:'durationTicks',value:1};const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.durationTicks)).toEqual([47,1]);expect(preview.boundedDelta).toBe(-46);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.durationTicks)).toEqual([47,1]);
  });
  it("matches unchanged Main velocity absolute normalized", async () => {
    authoredChange={property:'velocity',value:0.5};const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.velocity)).toEqual([0.5,0.5]);expect(preview.boundedDelta).toBe(undefined);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.velocity)).toEqual([0.5,0.5]);
  });
  it("matches unchanged Main channel absolute wire zero", async () => {
    authoredChange={property:'channel',value:0};const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.channel)).toEqual([0,0]);expect(preview.boundedDelta).toBe(undefined);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.channel)).toEqual([0,0]);
  });
  it("matches unchanged Main channel absolute wire fifteen", async () => {
    authoredChange={property:'channel',value:15};const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.channel)).toEqual([15,15]);expect(preview.boundedDelta).toBe(undefined);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.channel)).toEqual([15,15]);
  });
  it("matches unchanged Main velocity absolute silence", async () => {
    authoredChange={property:'velocity',value:0};const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.velocity)).toEqual([0,0]);expect(preview.boundedDelta).toBe(undefined);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.velocity)).toEqual([0,0]);
  });
  it("matches unchanged Main velocity absolute full", async () => {
    authoredChange={property:'velocity',value:1};const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.velocity)).toEqual([1,1]);expect(preview.boundedDelta).toBe(undefined);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.velocity)).toEqual([1,1]);
  });
  it("matches unchanged Main start shared forward delta", async () => {
    authoredChange={property:'startTick',value:200};const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.startTick)).toEqual([200,50]);expect(preview.boundedDelta).toBe(27);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.startTick)).toEqual([200,50]);
  });
  it("matches unchanged Main duration shared forward delta", async () => {
    authoredChange={property:'durationTicks',value:100};const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.durationTicks)).toEqual([100,54]);expect(preview.boundedDelta).toBe(7);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.notes.map(n=>n.durationTicks)).toEqual([100,54]);
  });
  it("uses explicitly selected nonfirst primary without inferring caller first", async () => {
    const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);value.primaryNoteId=selectedNoteIds[1];const preview=expectPreviewOracle(value);expect(preview.proposedNotes.map(n=>n.pitch)).toEqual([76,70]);expect(preview.effectivePrimaryValue).toBe(70);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!,value.change,value.noteIds,value.primaryNoteId);
  });
  it("Main numeric ID operation order differs from caller preview order for pitch", async () => {
    const id=await prepared(),branch=privateBranch(id),clip=branch.current.clips[selectedClipId]as MidiClip,[b,a]=selectedNoteIds.map(id=>clip.notes[id]);clip.notes={'10':{...b,id:'10'},'2':{...a,id:'2'},keep:{...clip.notes[clip.noteOrder.at(-1)!],id:'keep'}};clip.noteOrder=['10','keep','2'];selectedNoteIds=['10','2'];const before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.sourceNoteIds).toEqual(['10','2']);expect(preview.proposedNotes.map(n=>n.sourceNoteId)).toEqual(['10','2']);expect(preview.canonicalTouchedNoteIds).toEqual(['2','10']);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
  });
  it("Main numeric ID velocity updates preserve caller operation order", async () => {
    authoredChange={property:'velocity',value:0.5};const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip,[b,a]=selectedNoteIds.map(id=>clip.notes[id]);clip.notes={'10':{...b,id:'10'},'2':{...a,id:'2'},keep:{...clip.notes[clip.noteOrder.at(-1)!],id:'keep'}};clip.noteOrder=['10','keep','2'];selectedNoteIds=['10','2'];const before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.canonicalTouchedNoteIds).toEqual(['10','2']);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
  });
  it("withholds whole musical no-op for pitch", async () => {
    const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip,primary=clip.notes[selectedNoteIds[0]];authoredChange={property:'pitch',value:primary.pitch};const value=await request(id);expect(expectPreviewOracle(value).changedCount).toBe(0);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();await refuse(value,id);
  });
  it("withholds whole musical no-op for startTick", async () => {
    const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip,primary=clip.notes[selectedNoteIds[0]];authoredChange={property:'startTick',value:primary.startTick};const value=await request(id);expect(expectPreviewOracle(value).changedCount).toBe(0);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();await refuse(value,id);
  });
  it("withholds whole musical no-op for durationTicks", async () => {
    const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip,primary=clip.notes[selectedNoteIds[0]];authoredChange={property:'durationTicks',value:primary.durationTicks};const value=await request(id);expect(expectPreviewOracle(value).changedCount).toBe(0);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();await refuse(value,id);
  });
  it("withholds whole musical no-op for velocity", async () => {
    const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip,primary=clip.notes[selectedNoteIds[0]];authoredChange={property:'velocity',value:primary.velocity};for(const noteId of selectedNoteIds)clip.notes[noteId].velocity=primary.velocity;const value=await request(id);expect(expectPreviewOracle(value).changedCount).toBe(0);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();await refuse(value,id);
  });
  it("withholds whole musical no-op for channel", async () => {
    const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip,primary=clip.notes[selectedNoteIds[0]];authoredChange={property:'channel',value:primary.channel};for(const noteId of selectedNoteIds)clip.notes[noteId].channel=primary.channel;const value=await request(id);expect(expectPreviewOracle(value).changedCount).toBe(0);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();await refuse(value,id);
  });
  it("unchanged primary velocity still edits changed peer with exact one-step cost", async () => {
    const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip;authoredChange={property:'velocity',value:clip.notes[selectedNoteIds[0]].velocity};clip.notes[selectedNoteIds[0]].revision=Number.MAX_SAFE_INTEGER;clip.revision=Number.MAX_SAFE_INTEGER-1;const before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.changedNoteIds).toEqual([selectedNoteIds[1]]);expect(preview.canonicalClipRevisionIncrement).toBe(1);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.clip.notes[selectedNoteIds[0]]).toEqual(r.original.notes[selectedNoteIds[0]]);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);
  });
  it("unchanged primary channel still edits changed peer with exact one-step cost", async () => {
    const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip;authoredChange={property:'channel',value:clip.notes[selectedNoteIds[0]].channel};clip.notes[selectedNoteIds[0]].revision=Number.MAX_SAFE_INTEGER;clip.revision=Number.MAX_SAFE_INTEGER-1;const before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.changedNoteIds).toEqual([selectedNoteIds[1]]);expect(preview.canonicalClipRevisionIncrement).toBe(1);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectEdited(before,(await projects.getBranch(id))!);expect(r.clip.notes[selectedNoteIds[0]]).toEqual(r.original.notes[selectedNoteIds[0]]);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);
  });
  it("refuses touched selected maximum note revision before side effects", async () => {
    const id=await prepared();(privateBranch(id).current.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[1]].revision=Number.MAX_SAFE_INTEGER;const value=await request(id);expect(()=>previewFor(value)).toThrow();await refuse(value,id);
  });
  it("refuses complete multi-update clip revision cost before side effects", async () => {
    const id=await prepared();privateBranch(id).current.clips[selectedClipId].revision=Number.MAX_SAFE_INTEGER-1;const value=await request(id);expect(()=>previewFor(value)).toThrow();await refuse(value,id);
  });
  it("bounds shared start delta by safe maximum note end", async () => {
    authoredChange={property:'startTick',value:Number.MAX_SAFE_INTEGER};const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip;clip.notes[selectedNoteIds[0]].startTick=Number.MAX_SAFE_INTEGER-100;const before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.boundedDelta).toBe(7);expect(preview.proposedEndTick).toBe(Number.MAX_SAFE_INTEGER);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
  });
  it("bounds shared duration delta by safe maximum note end", async () => {
    authoredChange={property:'durationTicks',value:Number.MAX_SAFE_INTEGER};const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip;clip.notes[selectedNoteIds[0]].startTick=Number.MAX_SAFE_INTEGER-100;const before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.boundedDelta).toBe(7);expect(preview.effectivePrimaryValue).toBe(100);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
  });
  it("supports explicit single selected primary with all expressions and context retained", async () => {
    const id=await prepared();selectedNoteIds=[selectedNoteIds[1]];const before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).canonicalTouchedNoteCount).toBe(1);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
  });
  it("supports exactly512 explicitly chosen notes with changed-only sequential updates", async () => {
    const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip,seed=clip.notes[selectedNoteIds[0]];clip.notes=Object.fromEntries(Array.from({length:512},(_,i)=>{const note={...structuredClone(seed),id:'selected_group_'+i,startTick:i*4,durationTicks:3,pitch:60+(i%5)};return[note.id,note];}));clip.noteOrder=Object.keys(clip.notes);selectedNoteIds=[...clip.noteOrder].reverse();authoredChange={property:'channel',value:0};const before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).canonicalTouchedNoteCount).toBe(512);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
  });
  it("retains stored notes outside audible clip bounds and zero arrangement movement", async () => {
    const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip;clip.durationTicks=40;const before=(await projects.getBranch(id))!,value=await request(id);expect(previewFor(value).proposedEndTick).toBe(266);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
  });
  it("Undo Redo and cold persistence preserve full group edit and Main123", async () => {
    const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),oldSnapshot=main().variants[id].snapshotAssetId,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,spy=vi.spyOn(projects as unknown as {applyBranchUnlocked(...args:unknown[]):Promise<unknown>},'applyBranchUnlocked');expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(spy).toHaveBeenCalledTimes(1);const tx=spy.mock.calls[0][1]as ProjectTransaction,original=before.clips[selectedClipId]as MidiClip;expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.operations).toEqual(noteGroupProperty(original,selectedNoteIds,selectedNoteIds[0],authoredChange.property,authoredChange.value));const after=(await projects.getBranch(id))!;expectEdited(before,after);for(const key of retainedKeys)expect(main()[key],key).toEqual(beforeMain[key]);for(const key of['clips','takeLanes','tracks','sends']as const)expect(main()[key]).toEqual(beforeMain[key]);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls+1);const newSnapshot=main().variants[id].snapshotAssetId;expect(newSnapshot).not.toBe(oldSnapshot);const bytes=await snapshotBytes();(projects as unknown as {branches:Map<string,unknown>}).branches.delete(id);expectEdited(before,(await projects.getBranch(id))!);expect(await projects.undo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);const undone=(await projects.getBranch(id))!;for(const key of['clips','tracks','takeLanes','compSegments']as const)expect(undone[key]).toEqual(before[key]);expect(await projects.redo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'});expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);const redone=(await projects.getBranch(id))!;for(const key of['clips','tracks','takeLanes','compSegments']as const)expect(redone[key]).toEqual(after[key]);expect(await snapshotBytes()).toEqual(bytes);
  });
  it("refuses omitted group property change without defaults", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:undefined});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses null group property change without defaults", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:null});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses number group property change without defaults", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:1});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses Boolean group property change without defaults", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:true});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses array group property change without defaults", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:[]});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses empty group property change without defaults", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses unknown property group property change without defaults", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'gain',value:1}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses missing value group property change without defaults", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'pitch'}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses missing property group property change without defaults", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{value:70}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses extra nested authority group property change without defaults", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'pitch',value:70,actor:'agent'}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid pitch target 0", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'pitch',value:-1}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid pitch target 1", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'pitch',value:128}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid pitch target 2", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'pitch',value:1.5}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid pitch target 3", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'pitch',value:'70'}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid startTick target 0", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'startTick',value:-1}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid startTick target 1", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'startTick',value:Number.MAX_SAFE_INTEGER+1}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid startTick target 2", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'startTick',value:1.5}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid startTick target 3", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'startTick',value:'200'}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid durationTicks target 0", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'durationTicks',value:0}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid durationTicks target 1", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'durationTicks',value:-1}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid durationTicks target 2", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'durationTicks',value:Number.MAX_SAFE_INTEGER+1}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid durationTicks target 3", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'durationTicks',value:1.5}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid velocity target 0", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'velocity',value:-0.01}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid velocity target 1", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'velocity',value:1.01}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid velocity target 2", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'velocity',value:NaN}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid velocity target 3", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'velocity',value:Infinity}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid velocity target 4", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'velocity',value:'0.5'}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid channel target 0", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'channel',value:-1}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid channel target 1", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'channel',value:16}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid channel target 2", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'channel',value:1.5}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses invalid channel target 3", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{change:{property:'channel',value:'2'}});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses omitted explicit primary without fallback", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{primaryNoteId:undefined});await refuse(value,id);const h=await local(id),bad:unknown=undefined;expect(()=>model.captureVariantMidiNoteGroupPropertyDraft(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds,bad as string)).toThrow();
  });
  it("refuses null explicit primary without fallback", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{primaryNoteId:null});await refuse(value,id);const h=await local(id),bad:unknown=null;expect(()=>model.captureVariantMidiNoteGroupPropertyDraft(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds,bad as string)).toThrow();
  });
  it("refuses number explicit primary without fallback", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{primaryNoteId:1});await refuse(value,id);const h=await local(id),bad:unknown=1;expect(()=>model.captureVariantMidiNoteGroupPropertyDraft(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds,bad as string)).toThrow();
  });
  it("refuses Boolean explicit primary without fallback", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{primaryNoteId:true});await refuse(value,id);const h=await local(id),bad:unknown=true;expect(()=>model.captureVariantMidiNoteGroupPropertyDraft(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds,bad as string)).toThrow();
  });
  it("refuses empty explicit primary without fallback", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{primaryNoteId:''});await refuse(value,id);const h=await local(id),bad:unknown='';expect(()=>model.captureVariantMidiNoteGroupPropertyDraft(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds,bad as string)).toThrow();
  });
  it("refuses foreign explicit primary without fallback", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{primaryNoteId:'foreign-primary'});await refuse(value,id);const h=await local(id),bad:unknown='foreign-primary';expect(()=>model.captureVariantMidiNoteGroupPropertyDraft(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds,bad as string)).toThrow();
  });
  it("refuses unselected explicit primary without fallback", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{primaryNoteId:(value.expectedClip.noteOrder.find(id=>!value.noteIds.includes(id)))!});await refuse(value,id);const h=await local(id),bad:unknown=value.primaryNoteId;expect(()=>model.captureVariantMidiNoteGroupPropertyDraft(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds,bad as string)).toThrow();
  });
  it("producer pins primary id", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);capture.primaryNoteId=selectedNoteIds[1];expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins primary original id", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);capture.primaryNote.id=selectedNoteIds[1];expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins primary original velocity", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);capture.primaryNote.velocity=0;expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins primary original metadata", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);capture.primaryNote.updatedBy='tampered';expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins missing primary original", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);Object.assign(capture,{primaryNote:undefined});expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("producer refuses omitted authored change instead of current primary value", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),missing:unknown=undefined;expect(()=>model.variantMidiNoteGroupPropertyRequest(capture,h.project,h.variant,missing as common.HumanVariantMidiNoteGroupPropertyChange)).toThrow();
  });
  it('rejects every caller-only authority key before effects', async () => {
    const id = await prepared();
    const extras = {
      actor: 'caller_authored', operations: 'caller_authored', clipboard: 'caller_authored',
      notes: 'caller_authored', noteValues: 'caller_authored', sourceNoteIds: 'caller_authored',
      sourceStartTick: 'caller_authored', proposedEndTick: 'caller_authored', expectedNotes: 'caller_authored',
      expectedRevision: 'caller_authored', destinationTick: 'caller_authored', timeScale: 'caller_authored',
      gapTicks: 'caller_authored', offsetTicks: 'caller_authored', seed: 'caller_authored',
      allNotes: 'caller_authored', scope: 'all', settings: 'caller_authored',
      gridTicks: 1, strength: 1, semitones: 'caller_authored',
      timingTicks: 'caller_authored', velocityAmount: 'caller_authored', orderedSourceNoteIds: 'caller_authored',
      canonicalTouchedNoteIds: 'caller_authored', stepTicks: 'caller_authored', removedCount: 'caller_authored',
      remainingNoteOrder: 'caller_authored', remainingNoteCount: 'caller_authored', removedNotes: 'caller_authored',
      canonicalClipRevisionIncrement: 'caller_authored', clipId: 'forged', expectedClipRevision: 'forged',
      expectedTakeLaneId: 'forged',
    };
    const packet = withRejectedAuthority(await request(id), extras);
    await refuse(packet, id);
  });
  it("refuses omitted recorded note selection without fallback", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown=undefined;Object.assign(value,{noteIds:invalid});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);const h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string[])).toThrow();await refuse(value,id);
  });
  it("refuses null recorded note selection without fallback", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown=null;Object.assign(value,{noteIds:invalid});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);const h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string[])).toThrow();await refuse(value,id);
  });
  it("refuses scalar recorded note selection without fallback", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown=selectedNoteIds[0];Object.assign(value,{noteIds:invalid});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);const h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string[])).toThrow();await refuse(value,id);
  });
  it("refuses Boolean recorded note selection without fallback", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown=true;Object.assign(value,{noteIds:invalid});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);const h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string[])).toThrow();await refuse(value,id);
  });
  it("refuses empty recorded note selection without fallback", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown=[];Object.assign(value,{noteIds:invalid});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);const h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string[])).toThrow();await refuse(value,id);
  });
  it("refuses duplicate recorded note selection without fallback", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown=[selectedNoteIds[0],selectedNoteIds[0]];Object.assign(value,{noteIds:invalid});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);const h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string[])).toThrow();await refuse(value,id);
  });
  it("refuses foreign recorded note selection without fallback", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown=['unknown_note'];Object.assign(value,{noteIds:invalid});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);const h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string[])).toThrow();await refuse(value,id);
  });
  it("refuses coerced recorded note selection without fallback", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown=[1];Object.assign(value,{noteIds:invalid});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);const h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string[])).toThrow();await refuse(value,id);
  });
  it("refuses oversized recorded note selection without fallback", async () => {
    const id=await prepared(),value=await request(id),invalid:unknown=Array.from({length:513},(_,i)=>'note_'+i);Object.assign(value,{noteIds:invalid});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);const h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,invalid as string[])).toThrow();await refuse(value,id);
  });
  it("withholds invalid note group property source note map identity", async () => {
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNoteGroupProperty;Object.values(clip.notes)[0].id='wrong_note';context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNoteGroupPropertyEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNoteGroupPropertyContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid note group property source missing note order", async () => {
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNoteGroupProperty;clip.noteOrder=[];context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNoteGroupPropertyEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNoteGroupPropertyContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid note group property source duplicate note order", async () => {
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNoteGroupProperty;clip.noteOrder.push(clip.noteOrder[0]);context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNoteGroupPropertyEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNoteGroupPropertyContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid note group property source missing controller order", async () => {
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNoteGroupProperty;clip.controlOrder=[];context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNoteGroupPropertyEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNoteGroupPropertyContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid note group property source missing bend order", async () => {
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNoteGroupProperty;clip.pitchBendOrder=[];context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNoteGroupPropertyEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNoteGroupPropertyContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid note group property source unsafe note end", async () => {
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNoteGroupProperty;clip.notes[selectedNoteIds[0]].durationTicks=Number.MAX_SAFE_INTEGER;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNoteGroupPropertyEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNoteGroupPropertyContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid note group property source unsafe clip end", async () => {
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNoteGroupProperty;clip.startTick=Number.MAX_SAFE_INTEGER-1000;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNoteGroupPropertyEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNoteGroupPropertyContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid note group property source unsafe canonical clip revision", async () => {
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNoteGroupProperty;clip.revision=Number.MAX_SAFE_INTEGER;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNoteGroupPropertyEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNoteGroupPropertyContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid note group property source missing track membership", async () => {
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNoteGroupProperty;value.expectedTrack.clipIds=value.expectedTrack.clipIds.filter(id=>id!==clip.id);context.tracks[sourceId]=structuredClone(value.expectedTrack);context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNoteGroupPropertyEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNoteGroupPropertyContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid note group property source duplicate track membership", async () => {
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNoteGroupProperty;value.expectedTrack.clipIds.push(clip.id);context.tracks[sourceId]=structuredClone(value.expectedTrack);context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNoteGroupPropertyEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNoteGroupPropertyContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid note group property source missing take membership", async () => {
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNoteGroupProperty;context.takeLanes[laneIds[0]].clipIds=[];context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNoteGroupPropertyEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNoteGroupPropertyContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid note group property source duplicate take membership", async () => {
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNoteGroupProperty;context.takeLanes[laneIds[0]].clipIds.push(clip.id);context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNoteGroupPropertyEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNoteGroupPropertyContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid note group property source foreign take owner", async () => {
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNoteGroupProperty;context.takeLanes[laneIds[0]].trackId=newSourceId;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNoteGroupPropertyEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNoteGroupPropertyContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("withholds invalid note group property source two take memberships", async () => {
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiNoteGroupProperty;context.takeLanes[laneIds[1]].clipIds.push(clip.id);context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiNoteGroupPropertyEligible(context,value.expectedTrack,clip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNoteGroupPropertyContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("refuses unsupported audio MIDI note group property owner", async () => {
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="audio";value.expectedMidiNoteGroupProperty.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantMidiNoteGroupPropertyEligible(value.expectedMidiNoteGroupProperty,value.expectedTrack,value.expectedClip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNoteGroupPropertyContext=value.expectedMidiNoteGroupProperty;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("refuses unsupported aux MIDI note group property owner", async () => {
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="aux";value.expectedMidiNoteGroupProperty.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantMidiNoteGroupPropertyEligible(value.expectedMidiNoteGroupProperty,value.expectedTrack,value.expectedClip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNoteGroupPropertyContext=value.expectedMidiNoteGroupProperty;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("refuses unsupported folder MIDI note group property owner", async () => {
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="folder";value.expectedMidiNoteGroupProperty.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantMidiNoteGroupPropertyEligible(value.expectedMidiNoteGroupProperty,value.expectedTrack,value.expectedClip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNoteGroupPropertyContext=value.expectedMidiNoteGroupProperty;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("refuses unsupported master MIDI note group property owner", async () => {
    const id=await prepared(),value=await request(id);value.expectedTrack.kind="master";value.expectedMidiNoteGroupProperty.tracks[sourceId]=structuredClone(value.expectedTrack);expect(common.isHumanVariantMidiNoteGroupPropertyEligible(value.expectedMidiNoteGroupProperty,value.expectedTrack,value.expectedClip,value.noteIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiNoteGroupPropertyContext=value.expectedMidiNoteGroupProperty;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds)).toThrow();await refuse(value,id);
  });
  it("producer pins captured selection order", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);capture.noteIds.reverse();expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins captured selection missing", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);capture.noteIds=[];expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins captured selected originals order", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);capture.notes.reverse();expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins captured selected velocity", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);capture.notes[0].velocity=0.3;expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins captured selected metadata", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);capture.notes[0].updatedBy='forged';expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins captured selected extra authority", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);Object.assign(capture.notes[0],{actor:'forged'});expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins captured selected missing", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);capture.notes.pop();expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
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
  it("producer pins the separate full chosen clip original", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds);capture.clip.gainDb++;expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();
  });
  it("capture refuses omitted clip selector without coercion", async () => {
    const id=await prepared(),h=await local(id),invalid:unknown=undefined;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,invalid as string,selectedNoteIds)).toThrow();
  });
  it("capture refuses number clip selector without coercion", async () => {
    const id=await prepared(),h=await local(id),invalid:unknown=1;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,invalid as string,selectedNoteIds)).toThrow();
  });
  it("capture refuses Boolean clip selector without coercion", async () => {
    const id=await prepared(),h=await local(id),invalid:unknown=false;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,invalid as string,selectedNoteIds)).toThrow();
  });
  it("capture refuses omitted track selector without coercion", async () => {
    const id=await prepared(),h=await local(id),invalid:unknown=undefined;expect(()=>captureFunction()(h.review,h.project,h.variant,invalid as string,selectedClipId,selectedNoteIds)).toThrow();
  });
  it("capture refuses number track selector without coercion", async () => {
    const id=await prepared(),h=await local(id),invalid:unknown=1;expect(()=>captureFunction()(h.review,h.project,h.variant,invalid as string,selectedClipId,selectedNoteIds)).toThrow();
  });
  it("capture refuses Boolean track selector without coercion", async () => {
    const id=await prepared(),h=await local(id),invalid:unknown=false;expect(()=>captureFunction()(h.review,h.project,h.variant,invalid as string,selectedClipId,selectedNoteIds)).toThrow();
  });
  it("requires exact MIDI note group property track name originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedTrack.name+=' forged';await refuse(value,id);
  });
  it("requires exact MIDI note group property track revision originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedTrack.revision++;await refuse(value,id);
  });
  it("requires exact MIDI note group property track creation originals", async () => {
    const id=await prepared(),value=await request(id);expect(value.expectedTrack.createdAt).not.toBe('2026-10-15T10:00:00.000Z');value.expectedTrack.createdAt='2026-10-15T10:00:00.000Z';await refuse(value,id);
  });
  it("requires exact MIDI note group property context creation originals", async () => {
    const id=await prepared(),value=await request(id);expect(value.expectedMidiNoteGroupProperty.createdAt).not.toBe('2026-10-15T10:00:00.000Z');value.expectedMidiNoteGroupProperty.createdAt='2026-10-15T10:00:00.000Z';await refuse(value,id);
  });
  it("requires exact MIDI note group property context project originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedMidiNoteGroupProperty.id='forged';await refuse(value,id);
  });
  it("requires exact MIDI note group property peer active flag originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedMidiNoteGroupProperty.takeLanes[laneIds[0]].active=false;await refuse(value,id);
  });
  it("requires exact MIDI note group property full clip name originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedMidiNoteGroupProperty.clips[clipIds[0]].name+=' forged';await refuse(value,id);
  });
  it("requires exact MIDI note group property comp range originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedMidiNoteGroupProperty.compSegments[segmentIds[0]].endTick--;await refuse(value,id);
  });
  it("requires exact MIDI note group property missing lane originals", async () => {
    const id=await prepared(),value=await request(id);delete value.expectedMidiNoteGroupProperty.takeLanes[laneIds[0]];await refuse(value,id);
  });
  it("requires exact MIDI note group property missing clip originals", async () => {
    const id=await prepared(),value=await request(id);delete value.expectedMidiNoteGroupProperty.clips[clipIds[0]];await refuse(value,id);
  });
  it("requires exact MIDI note group property dictionary identity originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedMidiNoteGroupProperty.takeLanes[laneIds[1]].id='wrong';await refuse(value,id);
  });
  it("requires exact MIDI note group property extra context originals", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value.expectedMidiNoteGroupProperty,{actor:'forged'});await refuse(value,id);
  });
  it("refuses current MIDI note group property track drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"track");await refuse(value,id);
  });
  it("refuses current MIDI note group property parent drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"parent");await refuse(value,id);
  });
  it("refuses current MIDI note group property device drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"device");await refuse(value,id);
  });
  it("refuses current MIDI note group property order drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"order");await refuse(value,id);
  });
  it("refuses current MIDI note group property sends drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"sends");await refuse(value,id);
  });
  it("refuses current MIDI note group property peer drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"peer");await refuse(value,id);
  });
  it("refuses current MIDI note group property clip drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"clip");await refuse(value,id);
  });
  it("refuses current MIDI note group property lane drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"lane");await refuse(value,id);
  });
  it("refuses current MIDI note group property segment drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"segment");await refuse(value,id);
  });
  it("producer pins MIDI note group property context scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),producer=producerFunction();capture.context.takeLanes[laneIds[0]].name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins MIDI note group property track scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),producer=producerFunction();capture.track.name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins MIDI note group property projectName scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),producer=producerFunction();capture.projectName+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins MIDI note group property variantName scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),producer=producerFunction();capture.variantName+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins MIDI note group property review-context scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),producer=producerFunction();capture.review.comparison.variantMidiNoteGroupPropertyContext!.clips[clipIds[0]].name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("producer pins MIDI note group property project-creation scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),producer=producerFunction();const p={...h.project,createdAt:'2026-10-15T10:00:00.000Z'};expect(()=>producer(capture,p,h.variant)).toThrow();
  });
  it("producer pins MIDI note group property variant-creation scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),producer=producerFunction();const variant={...h.variant,createdAt:'2026-10-15T10:00:00.000Z'};expect(()=>producer(capture,h.project,variant)).toThrow();
  });
  it("producer pins MIDI note group property missing-context scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),producer=producerFunction();delete capture.review.comparison.variantMidiNoteGroupPropertyContext;expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });
  it("refuses queued parent drift at MIDI note group property admission", async () => {
    const id=await prepared(),value=await request(id),beforeMain=structuredClone(main()),beforeBytes=await snapshotBytes(),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,prepareCount=audio.prepareProject.mock.calls.length,queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,"parent");});const pending=projects.manageHumanVariants(value);await Promise.resolve();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);expect(main()).toEqual(beforeMain);expect(writes.mock.calls).toHaveLength(writeCount);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount);expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount);expect(await snapshotBytes()).toEqual(beforeBytes);
  });
  it("preserves late MIDI note group property snapshot parent drift and attempted snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"parent");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectEdited(before,candidate);
  });
  it("preserves late MIDI note group property snapshot peer drift and attempted snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"peer");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectEdited(before,candidate);
  });
  it("preserves late MIDI note group property snapshot Main drift and attempted snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectEdited(before,candidate);
  });
  it("preserves late MIDI note group property graph parent drift and attempted snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"parent");};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectEdited(before,candidate);
  });
  it("preserves late MIDI note group property graph peer drift and attempted snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"peer");};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectEdited(before,candidate);
  });
  it("preserves late MIDI note group property graph Main drift and attempted snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectEdited(before,candidate);
  });
  it("allows only one simultaneous captured MIDI note group property commit", async () => {
    const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),snapshots=writes.mock.calls.length,transactions=journal.appendTransaction.mock.calls.length,results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);expectEdited(before,(await projects.getBranch(id))!);expect(writes.mock.calls).toHaveLength(snapshots+1);expect(journal.appendTransaction.mock.calls).toHaveLength(transactions+1);
  });
  it("captures all123 complete track originals and retains every peer", async () => {
    changeStoredMain(p=>{for(let i=0;i<118;i++){const row=createTrack('audio','Recorded peer '+i,'#123456',HUMAN_ACTOR);p.tracks[row.id]=row;p.trackOrder.push(row.id);}});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),before=(await projects.getBranch(id))!;expect(Object.keys(capture.context.tracks)).toHaveLength(123);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
  });
  it("uses captured branch MIDI note group property originals when Main differs", async () => {
    const id=await prepared();changeStoredMain(p=>{p.trackOrder.reverse();p.tracks[sourceId].name+=' Main';});const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedNoteIds),before=(await projects.getBranch(id))!;expect(capture.context.tracks[sourceId].name).not.toBe(h.project.tracks[sourceId].name);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);expect(main().tracks).toEqual(h.project.tracks);expect(main().trackOrder).toEqual(h.project.trackOrder);
  });
  it("preserves armed frozen collapse monitor input and MIDI references during note note group property", async () => {
    changeStoredMain(p=>{const row=p.tracks[sourceId];row.armed=true;row.frozen=true;row.collapsed=true;row.routing={...row.routing,inputDeviceId:'Recorded input <img src=x> &🙂',inputChannels:[0,7,0],midiInputDeviceId:'Recorded MIDI input',midiOutputDeviceId:'Recorded MIDI output',monitor:'on'};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
  });
  it("retains nested parent armed frozen collapse input and MIDI flags on MIDI note group property", async () => {
    changeStoredMain(p=>{p.tracks[sourceId].parentId=parentId!;p.tracks[parentId!].childTrackIds=[sourceId];p.trackOrder=p.trackOrder.filter(id=>id!==sourceId);const row=p.tracks[sourceId];row.armed=true;row.frozen=true;row.collapsed=true;row.routing={...row.routing,inputDeviceId:'Recorded input',inputChannels:[0,7,0],midiInputDeviceId:'Recorded MIDI input',midiOutputDeviceId:'Recorded MIDI output',monitor:'on'};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectEdited(before,(await projects.getBranch(id))!);
  });
  it("refuses missing full phrase source clip original", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{expectedClip:undefined});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses null full phrase source clip original", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{expectedClip:null});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses scalar full phrase source clip original", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{expectedClip:7});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses Boolean full phrase source clip original", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{expectedClip:true});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses array full phrase source clip original", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value,{expectedClip:[]});expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(false);await refuse(value,id);
  });
  it("refuses current selected note drift before note note group property", async () => {
    const id=await prepared(),value=await request(id);drift(id,'note');await refuse(value,id);
  });
  it("refuses queued selected note drift at note note group property admission", async () => {
    const id=await prepared(),value=await request(id),beforeMain=structuredClone(main()),beforeBytes=await snapshotBytes(),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,prepareCount=audio.prepareProject.mock.calls.length,queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,'note');});const pending=projects.manageHumanVariants(value);await Promise.resolve();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);expect(main()).toEqual(beforeMain);expect(writes.mock.calls).toHaveLength(writeCount);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount);expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount);expect(await snapshotBytes()).toEqual(beforeBytes);
  });
  it("preserves late snapshot selected note drift and attempted phrase snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,'note');};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!]).toEqual(before.tracks[parentId!]);expect((after.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[0]].velocity).toBe((before.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[0]].velocity+0.01);expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectEdited(before,candidate);
  });
  it("preserves late graph selected note drift and attempted phrase snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,'note');};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!]).toEqual(before.tracks[parentId!]);expect((after.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[0]].velocity).toBe((before.clips[selectedClipId]as MidiClip).notes[selectedNoteIds[0]].velocity+0.01);expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectEdited(before,candidate);
  });
});
