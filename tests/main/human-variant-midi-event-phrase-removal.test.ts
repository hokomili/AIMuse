import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AIMuseProjectSchema, validateProjectIntegrity, createProject, entityBase, HUMAN_ACTOR, createTrack, applyProjectTransaction, type AIMuseProject, type ProjectTransaction, type Send, type SidechainRoute, type AudioClip, type TakeLane, type CompSegment, type MediaAsset, type MidiClip } from '@aimuse/core';
import { deleteMidiEvents, selectedMidiEvents } from '../../src/renderer/midi-event-phrase';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';
import { captureMidiEventGroupDraft, midiEventGroupEditRequest, type MidiEventGroupDraftCapture } from '../../src/renderer/variant-midi-event-group-drafts';

type MidiEventPhraseRemovalRequest = Extract<common.HumanVariantRequest, { action: 'delete-midi-events' }>;
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant MIDI event phrase removal', () => {
  let root: string, serial = 0, projectId: string, peerId: string, sourceId: string, sourceFile: string, deviceId: string, parentId: string | null, laneIds: string[], clipIds: string[], segmentIds: string[], selectedClipId: string, selectedEventIds: string[];
  let eventKind:common.HumanVariantMidiEventPhraseRemovalKind;
  let sourceSelections:Record<common.HumanVariantMidiEventPhraseRemovalKind,string[]>;
  const evidenceRoot = process.env.AIMUSE_VARIANT_MIDI_EVENT_PHRASE_REMOVAL_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    eventKind='control';
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T10:00:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-midi-event-phrase-removal-')); await mkdir(root, { recursive: true });
    sourceFile = join(root, 'retained-synthetic-source.dat'); await writeFile(sourceFile, Uint8Array.from([0,1,2,255]));
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]);
    state = projects as unknown as typeof state; const project = createProject('song'); project.name = 'Main send project'; project.lyrics = 'Literal Main text <img src=x> &🙂\n';
    const source=project.tracks[project.trackOrder[0]],bus=createTrack('aux','Return <img src=x> &🙂','#abcdef',HUMAN_ACTOR);source.kind='audio';project.tracks[bus.id]=bus;project.trackOrder.push(bus.id);
    const target: Send={...entityBase('send',HUMAN_ACTOR),sourceTrackId:source.id,destinationTrackId:bus.id,gainDb:-6,preFader:false,enabled:false},peer:Send={...structuredClone(target),...entityBase('send',HUMAN_ACTOR),gainDb:-12.123456789,preFader:true,enabled:false};
    const available=createTrack('aux','Unused return','#123456',HUMAN_ACTOR);project.tracks[available.id]=available;project.trackOrder.push(available.id);sourceId=source.id;
    project.sends={[target.id]:target,[peer.id]:peer};
    const device={...entityBase('device',HUMAN_ACTOR),trackId:bus.id,format:'builtin' as const,builtinKind:'compressor' as const,name:'Recorded key compressor <img src=x> &🙂',bypassed:false,degraded:false,latencySamples:0,parameters:{}};deviceId=device.id;project.devices[device.id]=device;bus.deviceIds=[device.id];
    const routePeer:SidechainRoute={...entityBase('sidechain',HUMAN_ACTOR),sourceTrackId:available.id,destinationDeviceId:device.id,busIndex:1,enabled:false};peerId=routePeer.id;project.sidechains={[routePeer.id]:routePeer};
    const folder=createTrack('folder','Destination folder <img src=x> &🙂','#315b9c',HUMAN_ACTOR);parentId=folder.id;project.tracks[folder.id]=folder;project.trackOrder.push(folder.id);
    seedComp(project); makeInstrument(project); seedEventPhrase(project);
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
  const prepared = async () => { validateProjectIntegrity(main()); return (await projects.createBranch(projectId, 'MIDI event phrase removal proposal', HUMAN_ACTOR)).variantId; };
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function snapshotContext(p: AIMuseProject) { return AIMuseProjectSchema.pick({ id:true, createdAt:true, tracks:true, clips:true, takeLanes:true, compSegments:true }).strict().parse({id:p.id,createdAt:p.createdAt,tracks:p.tracks,clips:p.clips,takeLanes:p.takeLanes,compSegments:p.compSegments}); }
  async function request(id:string):Promise<MidiEventPhraseRemovalRequest> {
    const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
    return {action:'delete-midi-events',...frame(id),expectedComparison:comparison.comparisonCapture,expectedMidiEventPhraseRemoval:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedClip:AIMuseProjectSchema.shape.clips.valueType.options[1].parse(context.clips[selectedClipId]),eventKind,eventIds:[...selectedEventIds]};
  }
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){return (review:model.VariantReview|undefined,project:AIMuseProject,variant:AIMuseProject['variants'][string]|undefined,track:string,clip:string,ids:string[])=>captureMidiEventGroupDraft('delete-midi-events',review,project,variant,track,clip,eventKind,ids);}
  function producerFunction(){return(capture:MidiEventGroupDraftCapture,project:AIMuseProject,variant:AIMuseProject['variants'][string]|undefined)=>midiEventGroupEditRequest('delete-midi-events',capture,project,variant,[]);}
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
  function drift(id:string,mode:'track'|'parent'|'device'|'order'|'sends'|'peer'|'clip'|'lane'|'segment'|'event') {
    const cached=privateBranch(id),p=structuredClone(cached.current);
    if(mode==='track')p.tracks[sourceId].gainDb++;else if(mode==='parent')p.tracks[parentId!].name+=' drift';else if(mode==='device')p.devices[deviceId].bypassed=!p.devices[deviceId].bypassed;else if(mode==='order')p.trackOrder.reverse();else if(mode==='sends')Object.values(p.sends)[0].gainDb++;else if(mode==='peer')p.sidechains[peerId].busIndex++;else if(mode==='clip')p.clips[clipIds[0]].name+=' drift';else if(mode==='lane')p.takeLanes[laneIds[0]].name+=' drift';else if(mode==='event')eventMap(p.clips[selectedClipId]as MidiClip)[selectedEventIds[0]].value+=0.01;else p.compSegments[segmentIds[0]].endTick--;
    cached.current=p;
  }
  function makeInstrument(p:AIMuseProject) {
    p.tracks[sourceId].kind='instrument';
    for(const clip of Object.values(p.clips).filter(row=>row.trackId===sourceId)) {
      const note={...entityBase('note',HUMAN_ACTOR),startTick:23,durationTicks:47,pitch:61,velocity:0.8123456789,releaseVelocity:0.123456789,channel:3,probability:0.875},control={...entityBase('cc',HUMAN_ACTOR),tick:29,controller:74,value:0.6123456789,channel:3},bend={...entityBase('bend',HUMAN_ACTOR),tick:31,value:-0.3123456789,channel:3};
      const midi:MidiClip={id:clip.id,revision:clip.revision,createdAt:clip.createdAt,updatedAt:clip.updatedAt,createdBy:clip.createdBy,updatedBy:clip.updatedBy,kind:'midi',trackId:clip.trackId,name:clip.name,color:clip.color,startTick:clip.startTick,durationTicks:clip.durationTicks,muted:clip.muted,gainDb:clip.gainDb,fadeIn:structuredClone(clip.fadeIn),fadeOut:structuredClone(clip.fadeOut),loopEnabled:clip.loopEnabled,...(clip.takeLaneId===undefined?{}:{takeLaneId:clip.takeLaneId}),notes:{[note.id]:note},noteOrder:[note.id],controls:{[control.id]:control},controlOrder:[control.id],pitchBends:{[bend.id]:bend},pitchBendOrder:[bend.id]};p.clips[clip.id]=midi;
    }
  }

  function eventMap(clip:MidiClip,kind=eventKind){return kind==='control'?clip.controls:clip.pitchBends;}
  function eventOrder(clip:MidiClip,kind=eventKind){return kind==='control'?clip.controlOrder:clip.pitchBendOrder;}
  function useEventKind(kind:common.HumanVariantMidiEventPhraseRemovalKind){eventKind=kind;selectedEventIds=[...sourceSelections[kind]];}
  function seedEventPhrase(p:AIMuseProject){
    const clip=p.clips[selectedClipId]as MidiClip,firstControl=Object.values(clip.controls)[0],firstBend=Object.values(clip.pitchBends)[0];
    const controlB={...entityBase('cc',HUMAN_ACTOR),tick:173,controller:11,value:0.73456789,channel:12},controlKeep={...entityBase('cc',HUMAN_ACTOR),tick:901,controller:7,value:0.2,channel:1};
    const bendB={...entityBase('bend',HUMAN_ACTOR),tick:173,value:0.73456789,channel:12},bendKeep={...entityBase('bend',HUMAN_ACTOR),tick:901,value:-0.2,channel:1};
    clip.controls[controlB.id]=controlB;clip.controls[controlKeep.id]=controlKeep;clip.controlOrder.push(controlB.id,controlKeep.id);
    clip.pitchBends[bendB.id]=bendB;clip.pitchBends[bendKeep.id]=bendKeep;clip.pitchBendOrder.push(bendB.id,bendKeep.id);
    sourceSelections={control:[controlB.id,firstControl.id],'bend':[bendB.id,firstBend.id]};selectedEventIds=[...sourceSelections.control];
  }
  function canonicalRemoval(before:AIMuseProject,selection=selectedEventIds,kind=eventKind){
    const clip=before.clips[selectedClipId]as MidiClip,tx:ProjectTransaction={id:'expected_main_event_removal',clientOperationId:'expected_main_event_removal',projectId:before.id,actor:HUMAN_ACTOR,label:'Delete MIDI events',createdAt:new Date().toISOString(),checkpointPolicy:'none',operations:deleteMidiEvents(clip,kind,selection)};
    return applyProjectTransaction(before,tx,{authenticatedActor:HUMAN_ACTOR}).project;
  }
  function expectRemoved(before:AIMuseProject,after:AIMuseProject,selection=selectedEventIds,kind=eventKind){
    const original=before.clips[selectedClipId]as MidiClip,clip=after.clips[selectedClipId]as MidiClip,canonical=canonicalRemoval(before,selection,kind),expected=canonical.clips[selectedClipId]as MidiClip,chosen=new Set(selection),oldEvents=eventMap(original,kind),events=eventMap(clip,kind);
    expect(clip).toEqual(expected);expect(clip.revision).toBe(original.revision+selection.length);expect(eventOrder(clip,kind)).toEqual(eventOrder(original,kind).filter(id=>!chosen.has(id)));expect(Object.keys(events)).toEqual(Object.keys(oldEvents).filter(id=>!chosen.has(id)));
    expect(clip.notes).toEqual(original.notes);expect(clip.noteOrder).toEqual(original.noteOrder);if(kind==='control'){expect(clip.pitchBends).toEqual(original.pitchBends);expect(clip.pitchBendOrder).toEqual(original.pitchBendOrder);}else{expect(clip.controls).toEqual(original.controls);expect(clip.controlOrder).toEqual(original.controlOrder);}
    for(const[id,event]of Object.entries(oldEvents))if(chosen.has(id))expect(Object.hasOwn(events,id)).toBe(false);else expect(events[id]).toEqual(event);
    expect(after.tracks).toEqual(before.tracks);expect(after.takeLanes).toEqual(before.takeLanes);expect(after.trackOrder).toEqual(before.trackOrder);
    for(const[id,row]of Object.entries(before.clips))if(id!==selectedClipId)expect(after.clips[id]).toEqual(row);
    for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
    return{original,clip,selectedOriginals:selection.map(id=>oldEvents[id]),canonical,operations:deleteMidiEvents(original,kind,selection)};
  }
  function previewFor(value:MidiEventPhraseRemovalRequest){return common.humanVariantMidiEventPhraseRemovalPreview(value.expectedClip,value.eventKind,value.eventIds);}
  function expectPreviewOracle(value:MidiEventPhraseRemovalRequest){
    const before=value.expectedClip,preview=previewFor(value),kind=value.eventKind,events=eventMap(before as MidiClip,kind),canonicalIds=selectedMidiEvents(before as MidiClip,kind,value.eventIds).map(e=>e.id),core=canonicalRemoval({...main(),clips:{...main().clips,[before.id]:before as MidiClip}},value.eventIds,kind).clips[selectedClipId]as MidiClip;
    expect(preview.sourceEventIds).toEqual(value.eventIds);expect(preview.canonicalRemovedEventIds).toEqual(canonicalIds);expect(preview.canonicalClipRevisionIncrement).toBe(value.eventIds.length);expect(preview.canonicalTouchedEventIds).toEqual([]);expect(preview.canonicalTouchedEventCount).toBe(0);
    expect(preview.removedOriginals).toEqual(canonicalIds.map(id=>events[id]));expect(preview.remainingEventOrder).toEqual(eventOrder(core,kind));expect(preview.remainingEvents).toEqual(eventMap(core,kind));expect(preview.remainingEventCount).toBe(Object.keys(eventMap(core,kind)).length);
    return preview;
  }

  function iController(id:string){return Number(id.slice('event_group_'.length))%128;}

  it("control removes exactly the caller selection in Main recorded order with independent survivors", async () => {
    useEventKind('control');const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value),clip=before.clips[selectedClipId]as MidiClip,order=eventOrder(clip);expect(preview.canonicalRemovedEventIds).toEqual([selectedEventIds[1],selectedEventIds[0]]);expect(preview.remainingEventOrder).toEqual([order[2]]);expect(preview.sourceStartTick).toBe(29);expect(preview.sourceEndTick).toBe(173);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectRemoved(before,(await projects.getBranch(id))!);
  });

  it("control supports one explicit event without inferring peers", async () => {
    useEventKind('control');selectedEventIds=[selectedEventIds[0]];const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).remainingEventCount).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectRemoved(before,(await projects.getBranch(id))!);
  });

  it("control removes the complete selected-kind set while preserving opposite-kind events and notes", async () => {
    useEventKind('control');selectedEventIds=[...eventOrder(main().clips[selectedClipId]as MidiClip)].reverse();const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).remainingEvents).toEqual({});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectRemoved(before,(await projects.getBranch(id))!);
  });

  it("control removes a singleton and retains a valid empty selected-kind lane", async () => {
    useEventKind('control');changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,chosen=selectedEventIds[0];if(eventKind==='control'){clip.controls={[chosen]:clip.controls[chosen]};clip.controlOrder=[chosen];}else{clip.pitchBends={[chosen]:clip.pitchBends[chosen]};clip.pitchBendOrder=[chosen];}selectedEventIds=[chosen];});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).remainingEventCount).toBe(0);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectRemoved(before,(await projects.getBranch(id))!);
  });

  it("control distinguishes recorded deletion order from caller numeric-key and chronological orders", async () => {
    useEventKind('control');const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip,[b,a]=selectedEventIds.map(id=>eventMap(clip)[id]),keep=eventMap(clip)[eventOrder(clip).at(-1)!];if(eventKind==='control'){clip.controls={'10':{...clip.controls[b.id],id:'10'},'2':{...clip.controls[a.id],id:'2'},keep:{...clip.controls[keep.id],id:'keep'}};clip.controlOrder=['10','keep','2'];}else{clip.pitchBends={'10':{...b,id:'10'},'2':{...a,id:'2'},keep:{...keep,id:'keep'}};clip.pitchBendOrder=['10','keep','2'];}selectedEventIds=['2','10'];const before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.sourceEventIds).toEqual(['2','10']);expect(Object.keys(eventMap(clip))).toEqual(['2','10','keep']);expect(preview.canonicalRemovedEventIds).toEqual(['10','2']);expect(preview.removedEvents.map(e=>e.tick)).toEqual([173,29]);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectRemoved(before,(await projects.getBranch(id))!);expect(r.operations.map(op=>'eventId'in op?op.eventId:'')).toEqual(['10','2']);
  });

  it("control accepts maximum metadata on deleted originals without incrementing it", async () => {
    useEventKind('control');changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;for(const id of selectedEventIds)eventMap(clip)[id].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),before=(await projects.getBranch(id))!,h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds),value=producerFunction()(capture,h.project,h.variant);expect(expectPreviewOracle(value).canonicalTouchedEventCount).toBe(0);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectRemoved(before,(await projects.getBranch(id))!);
  });

  it("control preserves maximum metadata on an unselected event and every note", async () => {
    useEventKind('control');changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;eventMap(clip)[eventOrder(clip).at(-1)!].revision=Number.MAX_SAFE_INTEGER;Object.values(clip.notes)[0].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectRemoved(before,(await projects.getBranch(id))!);
  });

  it("control consumes exactly 1 final safe clip revision steps", async () => {
    useEventKind('control');selectedEventIds=eventOrder(main().clips[selectedClipId]as MidiClip).slice(0,1);changeStoredMain(p=>{p.clips[selectedClipId].revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).canonicalClipRevisionIncrement).toBe(1);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectRemoved(before,(await projects.getBranch(id))!);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("control refuses 1 deletions with an incomplete full clip revision budget", async () => {
    useEventKind('control');selectedEventIds=eventOrder(main().clips[selectedClipId]as MidiClip).slice(0,1);changeStoredMain(p=>{p.clips[selectedClipId].revision=Number.MAX_SAFE_INTEGER-1+1;});const id=await prepared(),value=await request(id),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds)).toThrow();expect(()=>previewFor(value)).toThrow();await refuse(value,id);
  });

  it("control consumes exactly 2 final safe clip revision steps", async () => {
    useEventKind('control');selectedEventIds=eventOrder(main().clips[selectedClipId]as MidiClip).slice(0,2);changeStoredMain(p=>{p.clips[selectedClipId].revision=Number.MAX_SAFE_INTEGER-2;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).canonicalClipRevisionIncrement).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectRemoved(before,(await projects.getBranch(id))!);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("control refuses 2 deletions with an incomplete full clip revision budget", async () => {
    useEventKind('control');selectedEventIds=eventOrder(main().clips[selectedClipId]as MidiClip).slice(0,2);changeStoredMain(p=>{p.clips[selectedClipId].revision=Number.MAX_SAFE_INTEGER-2+1;});const id=await prepared(),value=await request(id),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds)).toThrow();expect(()=>previewFor(value)).toThrow();await refuse(value,id);
  });

  it("control consumes exactly 3 final safe clip revision steps", async () => {
    useEventKind('control');selectedEventIds=eventOrder(main().clips[selectedClipId]as MidiClip).slice(0,3);changeStoredMain(p=>{p.clips[selectedClipId].revision=Number.MAX_SAFE_INTEGER-3;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).canonicalClipRevisionIncrement).toBe(3);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectRemoved(before,(await projects.getBranch(id))!);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("control refuses 3 deletions with an incomplete full clip revision budget", async () => {
    useEventKind('control');selectedEventIds=eventOrder(main().clips[selectedClipId]as MidiClip).slice(0,3);changeStoredMain(p=>{p.clips[selectedClipId].revision=Number.MAX_SAFE_INTEGER-3+1;});const id=await prepared(),value=await request(id),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds)).toThrow();expect(()=>previewFor(value)).toThrow();await refuse(value,id);
  });

  it("control handles 512 exact budget", async () => {
    useEventKind('control');changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,first=eventMap(clip)[selectedEventIds[0]],rows=Array.from({length:512},(_,i)=>({...structuredClone(first),id:'event_group_'+i,tick:i*3,revision:Number.MAX_SAFE_INTEGER}));if(eventKind==='control'){clip.controls=Object.fromEntries(rows.map(e=>[e.id,{...e,controller:iController(e.id)}]));clip.controlOrder=rows.map(e=>e.id);}else{clip.pitchBends=Object.fromEntries(rows.map(e=>[e.id,e]));clip.pitchBendOrder=rows.map(e=>e.id);}selectedEventIds=rows.slice(0,512).map(e=>e.id).reverse();clip.revision=Number.MAX_SAFE_INTEGER-512;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).remainingEventCount).toBe(0);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectRemoved(before,(await projects.getBranch(id))!);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("control handles 512 with one missing clip step", async () => {
    useEventKind('control');changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,first=eventMap(clip)[selectedEventIds[0]],rows=Array.from({length:512},(_,i)=>({...structuredClone(first),id:'event_group_'+i,tick:i*3,revision:Number.MAX_SAFE_INTEGER}));if(eventKind==='control'){clip.controls=Object.fromEntries(rows.map(e=>[e.id,{...e,controller:iController(e.id)}]));clip.controlOrder=rows.map(e=>e.id);}else{clip.pitchBends=Object.fromEntries(rows.map(e=>[e.id,e]));clip.pitchBendOrder=rows.map(e=>e.id);}selectedEventIds=rows.slice(0,512).map(e=>e.id).reverse();clip.revision=Number.MAX_SAFE_INTEGER-511;});const id=await prepared(),value=await request(id),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds)).toThrow();await refuse(value,id);
  });

  it("control handles 512 with a full surviving 513th event", async () => {
    useEventKind('control');changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,first=eventMap(clip)[selectedEventIds[0]],rows=Array.from({length:513},(_,i)=>({...structuredClone(first),id:'event_group_'+i,tick:i*3,revision:Number.MAX_SAFE_INTEGER}));if(eventKind==='control'){clip.controls=Object.fromEntries(rows.map(e=>[e.id,{...e,controller:iController(e.id)}]));clip.controlOrder=rows.map(e=>e.id);}else{clip.pitchBends=Object.fromEntries(rows.map(e=>[e.id,e]));clip.pitchBendOrder=rows.map(e=>e.id);}selectedEventIds=rows.slice(0,512).map(e=>e.id).reverse();clip.revision=Number.MAX_SAFE_INTEGER-512;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).remainingEventCount).toBe(1);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectRemoved(before,(await projects.getBranch(id))!);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("control retains exact own-map IDs named revision and updatedAt", async () => {
    useEventKind('control');const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip,[b,a]=selectedEventIds.map(id=>eventMap(clip)[id]),keep=eventMap(clip)[eventOrder(clip).at(-1)!];if(eventKind==='control'){clip.controls={revision:{...clip.controls[b.id],id:'revision'},updatedAt:{...clip.controls[a.id],id:'updatedAt'},keep:{...clip.controls[keep.id],id:'keep'}};clip.controlOrder=['revision','keep','updatedAt'];}else{clip.pitchBends={revision:{...b,id:'revision'},updatedAt:{...a,id:'updatedAt'},keep:{...keep,id:'keep'}};clip.pitchBendOrder=['revision','keep','updatedAt'];}selectedEventIds=['updatedAt','revision'];const before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).canonicalRemovedEventIds).toEqual(['revision','updatedAt']);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectRemoved(before,(await projects.getBranch(id))!);
  });

  it("control removes stored safe-maximum ticks without changing clip or loop range", async () => {
    useEventKind('control');changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;eventMap(clip)[selectedEventIds[0]].tick=Number.MAX_SAFE_INTEGER;clip.durationTicks=1;clip.loopEnabled=true;clip.loopLengthTicks=1;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).sourceEndTick).toBe(Number.MAX_SAFE_INTEGER);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectRemoved(before,(await projects.getBranch(id))!);
  });

  it("control returns detached full removed originals linked values and remaining records", async () => {
    useEventKind('control');const id=await prepared(),value=await request(id),before=structuredClone(value),preview=expectPreviewOracle(value);expect(Object.keys(preview.removedEvents[0]).sort()).toEqual(["channel","controller","sourceEventId","tick","value"]);preview.sourceEventIds.reverse();preview.removedOriginals[0].value=0;Object.values(preview.remainingEvents)[0].value=0;preview.removedEvents[0].tick=0;expect(value).toEqual(before);
  });

  it("control refuses a second stale request after committed removal without fallback", async () => {
    useEventKind('control');const id=await prepared(),value=await request(id);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});await refuse(value,id);
  });

  it("control refuses queued selected-event drift before admission", async () => {
    useEventKind('control');const id=await prepared(),value=await request(id),internal=projects as unknown as {mutateProject<T>(id:string,run:()=>Promise<T>):Promise<T>};let enter!:()=>void,release!:()=>void;const entered=new Promise<void>(r=>enter=r),gate=new Promise<void>(r=>release=r);const held=internal.mutateProject('branch:'+id,async()=>{enter();await gate;drift(id,'event');});await entered;const pending=projects.manageHumanVariants(value);release();await held;const before=structuredClone(main()),branch=await projects.getBranch(id),count=writes.mock.calls.length;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main()).toEqual(before);expect(await projects.getBranch(id)).toEqual(branch);expect(writes.mock.calls).toHaveLength(count);
  });

  it("pitch-bend removes exactly the caller selection in Main recorded order with independent survivors", async () => {
    useEventKind('bend');const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value),clip=before.clips[selectedClipId]as MidiClip,order=eventOrder(clip);expect(preview.canonicalRemovedEventIds).toEqual([selectedEventIds[1],selectedEventIds[0]]);expect(preview.remainingEventOrder).toEqual([order[2]]);expect(preview.sourceStartTick).toBe(31);expect(preview.sourceEndTick).toBe(173);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectRemoved(before,(await projects.getBranch(id))!);
  });

  it("pitch-bend supports one explicit event without inferring peers", async () => {
    useEventKind('bend');selectedEventIds=[selectedEventIds[0]];const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).remainingEventCount).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectRemoved(before,(await projects.getBranch(id))!);
  });

  it("pitch-bend removes the complete selected-kind set while preserving opposite-kind events and notes", async () => {
    useEventKind('bend');selectedEventIds=[...eventOrder(main().clips[selectedClipId]as MidiClip)].reverse();const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).remainingEvents).toEqual({});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectRemoved(before,(await projects.getBranch(id))!);
  });

  it("pitch-bend removes a singleton and retains a valid empty selected-kind lane", async () => {
    useEventKind('bend');changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,chosen=selectedEventIds[0];if(eventKind==='control'){clip.controls={[chosen]:clip.controls[chosen]};clip.controlOrder=[chosen];}else{clip.pitchBends={[chosen]:clip.pitchBends[chosen]};clip.pitchBendOrder=[chosen];}selectedEventIds=[chosen];});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).remainingEventCount).toBe(0);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectRemoved(before,(await projects.getBranch(id))!);
  });

  it("pitch-bend distinguishes recorded deletion order from caller numeric-key and chronological orders", async () => {
    useEventKind('bend');const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip,[b,a]=selectedEventIds.map(id=>eventMap(clip)[id]),keep=eventMap(clip)[eventOrder(clip).at(-1)!];if(eventKind==='control'){clip.controls={'10':{...clip.controls[b.id],id:'10'},'2':{...clip.controls[a.id],id:'2'},keep:{...clip.controls[keep.id],id:'keep'}};clip.controlOrder=['10','keep','2'];}else{clip.pitchBends={'10':{...b,id:'10'},'2':{...a,id:'2'},keep:{...keep,id:'keep'}};clip.pitchBendOrder=['10','keep','2'];}selectedEventIds=['2','10'];const before=(await projects.getBranch(id))!,value=await request(id),preview=expectPreviewOracle(value);expect(preview.sourceEventIds).toEqual(['2','10']);expect(Object.keys(eventMap(clip))).toEqual(['2','10','keep']);expect(preview.canonicalRemovedEventIds).toEqual(['10','2']);expect(preview.removedEvents.map(e=>e.tick)).toEqual([173,31]);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectRemoved(before,(await projects.getBranch(id))!);expect(r.operations.map(op=>'eventId'in op?op.eventId:'')).toEqual(['10','2']);
  });

  it("pitch-bend accepts maximum metadata on deleted originals without incrementing it", async () => {
    useEventKind('bend');changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;for(const id of selectedEventIds)eventMap(clip)[id].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),before=(await projects.getBranch(id))!,h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds),value=producerFunction()(capture,h.project,h.variant);expect(expectPreviewOracle(value).canonicalTouchedEventCount).toBe(0);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectRemoved(before,(await projects.getBranch(id))!);
  });

  it("pitch-bend preserves maximum metadata on an unselected event and every note", async () => {
    useEventKind('bend');changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;eventMap(clip)[eventOrder(clip).at(-1)!].revision=Number.MAX_SAFE_INTEGER;Object.values(clip.notes)[0].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectRemoved(before,(await projects.getBranch(id))!);
  });

  it("pitch-bend consumes exactly 1 final safe clip revision steps", async () => {
    useEventKind('bend');selectedEventIds=eventOrder(main().clips[selectedClipId]as MidiClip).slice(0,1);changeStoredMain(p=>{p.clips[selectedClipId].revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).canonicalClipRevisionIncrement).toBe(1);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectRemoved(before,(await projects.getBranch(id))!);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("pitch-bend refuses 1 deletions with an incomplete full clip revision budget", async () => {
    useEventKind('bend');selectedEventIds=eventOrder(main().clips[selectedClipId]as MidiClip).slice(0,1);changeStoredMain(p=>{p.clips[selectedClipId].revision=Number.MAX_SAFE_INTEGER-1+1;});const id=await prepared(),value=await request(id),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds)).toThrow();expect(()=>previewFor(value)).toThrow();await refuse(value,id);
  });

  it("pitch-bend consumes exactly 2 final safe clip revision steps", async () => {
    useEventKind('bend');selectedEventIds=eventOrder(main().clips[selectedClipId]as MidiClip).slice(0,2);changeStoredMain(p=>{p.clips[selectedClipId].revision=Number.MAX_SAFE_INTEGER-2;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).canonicalClipRevisionIncrement).toBe(2);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectRemoved(before,(await projects.getBranch(id))!);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("pitch-bend refuses 2 deletions with an incomplete full clip revision budget", async () => {
    useEventKind('bend');selectedEventIds=eventOrder(main().clips[selectedClipId]as MidiClip).slice(0,2);changeStoredMain(p=>{p.clips[selectedClipId].revision=Number.MAX_SAFE_INTEGER-2+1;});const id=await prepared(),value=await request(id),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds)).toThrow();expect(()=>previewFor(value)).toThrow();await refuse(value,id);
  });

  it("pitch-bend consumes exactly 3 final safe clip revision steps", async () => {
    useEventKind('bend');selectedEventIds=eventOrder(main().clips[selectedClipId]as MidiClip).slice(0,3);changeStoredMain(p=>{p.clips[selectedClipId].revision=Number.MAX_SAFE_INTEGER-3;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).canonicalClipRevisionIncrement).toBe(3);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectRemoved(before,(await projects.getBranch(id))!);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("pitch-bend refuses 3 deletions with an incomplete full clip revision budget", async () => {
    useEventKind('bend');selectedEventIds=eventOrder(main().clips[selectedClipId]as MidiClip).slice(0,3);changeStoredMain(p=>{p.clips[selectedClipId].revision=Number.MAX_SAFE_INTEGER-3+1;});const id=await prepared(),value=await request(id),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds)).toThrow();expect(()=>previewFor(value)).toThrow();await refuse(value,id);
  });

  it("pitch-bend handles 512 exact budget", async () => {
    useEventKind('bend');changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,first=eventMap(clip)[selectedEventIds[0]],rows=Array.from({length:512},(_,i)=>({...structuredClone(first),id:'event_group_'+i,tick:i*3,revision:Number.MAX_SAFE_INTEGER}));if(eventKind==='control'){clip.controls=Object.fromEntries(rows.map(e=>[e.id,{...e,controller:iController(e.id)}]));clip.controlOrder=rows.map(e=>e.id);}else{clip.pitchBends=Object.fromEntries(rows.map(e=>[e.id,e]));clip.pitchBendOrder=rows.map(e=>e.id);}selectedEventIds=rows.slice(0,512).map(e=>e.id).reverse();clip.revision=Number.MAX_SAFE_INTEGER-512;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).remainingEventCount).toBe(0);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectRemoved(before,(await projects.getBranch(id))!);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("pitch-bend handles 512 with one missing clip step", async () => {
    useEventKind('bend');changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,first=eventMap(clip)[selectedEventIds[0]],rows=Array.from({length:512},(_,i)=>({...structuredClone(first),id:'event_group_'+i,tick:i*3,revision:Number.MAX_SAFE_INTEGER}));if(eventKind==='control'){clip.controls=Object.fromEntries(rows.map(e=>[e.id,{...e,controller:iController(e.id)}]));clip.controlOrder=rows.map(e=>e.id);}else{clip.pitchBends=Object.fromEntries(rows.map(e=>[e.id,e]));clip.pitchBendOrder=rows.map(e=>e.id);}selectedEventIds=rows.slice(0,512).map(e=>e.id).reverse();clip.revision=Number.MAX_SAFE_INTEGER-511;});const id=await prepared(),value=await request(id),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds)).toThrow();await refuse(value,id);
  });

  it("pitch-bend handles 512 with a full surviving 513th event", async () => {
    useEventKind('bend');changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,first=eventMap(clip)[selectedEventIds[0]],rows=Array.from({length:513},(_,i)=>({...structuredClone(first),id:'event_group_'+i,tick:i*3,revision:Number.MAX_SAFE_INTEGER}));if(eventKind==='control'){clip.controls=Object.fromEntries(rows.map(e=>[e.id,{...e,controller:iController(e.id)}]));clip.controlOrder=rows.map(e=>e.id);}else{clip.pitchBends=Object.fromEntries(rows.map(e=>[e.id,e]));clip.pitchBendOrder=rows.map(e=>e.id);}selectedEventIds=rows.slice(0,512).map(e=>e.id).reverse();clip.revision=Number.MAX_SAFE_INTEGER-512;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).remainingEventCount).toBe(1);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectRemoved(before,(await projects.getBranch(id))!);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("pitch-bend retains exact own-map IDs named revision and updatedAt", async () => {
    useEventKind('bend');const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip,[b,a]=selectedEventIds.map(id=>eventMap(clip)[id]),keep=eventMap(clip)[eventOrder(clip).at(-1)!];if(eventKind==='control'){clip.controls={revision:{...clip.controls[b.id],id:'revision'},updatedAt:{...clip.controls[a.id],id:'updatedAt'},keep:{...clip.controls[keep.id],id:'keep'}};clip.controlOrder=['revision','keep','updatedAt'];}else{clip.pitchBends={revision:{...b,id:'revision'},updatedAt:{...a,id:'updatedAt'},keep:{...keep,id:'keep'}};clip.pitchBendOrder=['revision','keep','updatedAt'];}selectedEventIds=['updatedAt','revision'];const before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).canonicalRemovedEventIds).toEqual(['revision','updatedAt']);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectRemoved(before,(await projects.getBranch(id))!);
  });

  it("pitch-bend removes stored safe-maximum ticks without changing clip or loop range", async () => {
    useEventKind('bend');changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;eventMap(clip)[selectedEventIds[0]].tick=Number.MAX_SAFE_INTEGER;clip.durationTicks=1;clip.loopEnabled=true;clip.loopLengthTicks=1;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).sourceEndTick).toBe(Number.MAX_SAFE_INTEGER);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectRemoved(before,(await projects.getBranch(id))!);
  });

  it("pitch-bend returns detached full removed originals linked values and remaining records", async () => {
    useEventKind('bend');const id=await prepared(),value=await request(id),before=structuredClone(value),preview=expectPreviewOracle(value);expect(Object.keys(preview.removedEvents[0]).sort()).toEqual(["channel","sourceEventId","tick","value"]);preview.sourceEventIds.reverse();preview.removedOriginals[0].value=0;Object.values(preview.remainingEvents)[0].value=0;preview.removedEvents[0].tick=0;expect(value).toEqual(before);
  });

  it("pitch-bend refuses a second stale request after committed removal without fallback", async () => {
    useEventKind('bend');const id=await prepared(),value=await request(id);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});await refuse(value,id);
  });

  it("pitch-bend refuses queued selected-event drift before admission", async () => {
    useEventKind('bend');const id=await prepared(),value=await request(id),internal=projects as unknown as {mutateProject<T>(id:string,run:()=>Promise<T>):Promise<T>};let enter!:()=>void,release!:()=>void;const entered=new Promise<void>(r=>enter=r),gate=new Promise<void>(r=>release=r);const held=internal.mutateProject('branch:'+id,async()=>{enter();await gate;drift(id,'event');});await entered;const pending=projects.manageHumanVariants(value);release();await held;const before=structuredClone(main()),branch=await projects.getBranch(id),count=writes.mock.calls.length;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main()).toEqual(before);expect(await projects.getBranch(id)).toEqual(branch);expect(writes.mock.calls).toHaveLength(count);
  });

});
