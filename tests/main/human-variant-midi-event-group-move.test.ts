import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AIMuseProjectSchema, validateProjectIntegrity, createProject, entityBase, HUMAN_ACTOR, createTrack, applyProjectTransaction, type AIMuseProject, type ProjectTransaction, type Send, type SidechainRoute, type AudioClip, type TakeLane, type CompSegment, type MediaAsset, type MidiClip } from '@aimuse/core';
import { selectedMidiEvents } from '../../src/renderer/midi-event-phrase';
import { moveMidiEvents, midiEventsMove } from '../../src/renderer/midi-event-gesture';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';
import { captureMidiEventGroupDraft, midiEventGroupEditRequest, type MidiEventGroupDraftCapture } from '../../src/renderer/variant-midi-event-group-drafts';

type MidiEventGroupMoveRequest = Extract<common.HumanVariantRequest, { action: 'move-midi-events' }>;
const originalAtomicWrite = persistence.atomicWriteFile;
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant MIDI event group move', () => {
  let root: string, serial = 0, projectId: string, peerId: string, sourceId: string, sourceFile: string, deviceId: string, parentId: string | null, laneIds: string[], clipIds: string[], segmentIds: string[], selectedClipId: string, selectedEventIds: string[];
  let deltaTicks:number,deltaValue:number;
  let eventKind:common.HumanVariantMidiEventGroupMoveKind;
  let sourceSelections:Record<common.HumanVariantMidiEventGroupMoveKind,string[]>;
  const evidenceRoot = process.env.AIMUSE_VARIANT_MIDI_EVENT_GROUP_MOVE_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    deltaTicks=12;deltaValue=0.125;eventKind='control';
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T10:00:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-midi-event-group-move-')); await mkdir(root, { recursive: true });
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
  const prepared = async () => { validateProjectIntegrity(main()); return (await projects.createBranch(projectId, 'MIDI event group move proposal', HUMAN_ACTOR)).variantId; };
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function snapshotContext(p: AIMuseProject) { return AIMuseProjectSchema.pick({ id:true, createdAt:true, tracks:true, clips:true, takeLanes:true, compSegments:true }).strict().parse({id:p.id,createdAt:p.createdAt,tracks:p.tracks,clips:p.clips,takeLanes:p.takeLanes,compSegments:p.compSegments}); }
  async function request(id:string):Promise<MidiEventGroupMoveRequest> {
    const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
    return {action:'move-midi-events',...frame(id),expectedComparison:comparison.comparisonCapture,expectedMidiEventGroupMove:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedClip:AIMuseProjectSchema.shape.clips.valueType.options[1].parse(context.clips[selectedClipId]),eventKind,eventIds:[...selectedEventIds],deltaTicks,deltaValue};
  }
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){return (review:model.VariantReview|undefined,project:AIMuseProject,variant:AIMuseProject['variants'][string]|undefined,track:string,clip:string,ids:string[])=>captureMidiEventGroupDraft('move-midi-events',review,project,variant,track,clip,eventKind,ids);}
  function producerFunction(){return(capture:MidiEventGroupDraftCapture,project:AIMuseProject,variant:AIMuseProject['variants'][string]|undefined,ticks=deltaTicks,value=deltaValue)=>midiEventGroupEditRequest('move-midi-events',capture,project,variant,[ticks,value]);}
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
  function useEventKind(kind:common.HumanVariantMidiEventGroupMoveKind){eventKind=kind;selectedEventIds=[...sourceSelections[kind]];}
  function seedEventPhrase(p:AIMuseProject){
    const clip=p.clips[selectedClipId]as MidiClip,firstControl=Object.values(clip.controls)[0],firstBend=Object.values(clip.pitchBends)[0];
    const controlB={...entityBase('cc',HUMAN_ACTOR),tick:173,controller:11,value:0.73456789,channel:12},controlKeep={...entityBase('cc',HUMAN_ACTOR),tick:901,controller:7,value:0.2,channel:1};
    const bendB={...entityBase('bend',HUMAN_ACTOR),tick:173,value:0.73456789,channel:12},bendKeep={...entityBase('bend',HUMAN_ACTOR),tick:901,value:-0.2,channel:1};
    clip.controls[controlB.id]=controlB;clip.controls[controlKeep.id]=controlKeep;clip.controlOrder.push(controlB.id,controlKeep.id);
    clip.pitchBends[bendB.id]=bendB;clip.pitchBends[bendKeep.id]=bendKeep;clip.pitchBendOrder.push(bendB.id,bendKeep.id);
    sourceSelections={control:[controlB.id,firstControl.id],'bend':[bendB.id,firstBend.id]};selectedEventIds=[...sourceSelections.control];
  }

  function canonicalMove(before:AIMuseProject,selection=selectedEventIds,kind=eventKind,ticks=deltaTicks,value=deltaValue){
    const clip=before.clips[selectedClipId]as MidiClip,positions=moveMidiEvents(selectedMidiEvents(clip,kind,selection).map(({id,tick,value})=>({id,tick,value})),kind,ticks,value),operations=midiEventsMove(clip,kind,positions);
    const tx:ProjectTransaction={id:'expected_main_event_group_move',clientOperationId:'expected_main_event_group_move',projectId:before.id,actor:HUMAN_ACTOR,label:'Move MIDI events',createdAt:new Date().toISOString(),checkpointPolicy:'none',operations};
    return operations.length?applyProjectTransaction(before,tx,{authenticatedActor:HUMAN_ACTOR}).project:before;
  }
  function expectMoved(before:AIMuseProject,after:AIMuseProject,selection=selectedEventIds,kind=eventKind,ticks=deltaTicks,value=deltaValue){
    const original=before.clips[selectedClipId]as MidiClip,clip=after.clips[selectedClipId]as MidiClip,canonical=canonicalMove(before,selection,kind,ticks,value),expected=canonical.clips[selectedClipId]as MidiClip,oldEvents=eventMap(original,kind),events=eventMap(clip,kind),operations=midiEventsMove(original,kind,moveMidiEvents(selectedMidiEvents(original,kind,selection).map(({id,tick,value})=>({id,tick,value})),kind,ticks,value)),touched=operations.map(op=>op.eventId);
    expect(clip).toEqual(expected);expect(clip.revision).toBe(original.revision+operations.length);expect(eventOrder(clip,kind)).toEqual(eventOrder(original,kind));expect(Object.keys(events)).toEqual(Object.keys(oldEvents));
    expect(clip.notes).toEqual(original.notes);expect(clip.noteOrder).toEqual(original.noteOrder);if(kind==='control'){expect(clip.pitchBends).toEqual(original.pitchBends);expect(clip.pitchBendOrder).toEqual(original.pitchBendOrder);}else{expect(clip.controls).toEqual(original.controls);expect(clip.controlOrder).toEqual(original.controlOrder);}
    for(const[id,event]of Object.entries(oldEvents))if(touched.includes(id)){expect(events[id].revision).toBe(event.revision+1);expect(events[id].updatedBy).toBe(HUMAN_ACTOR.id);expect(events[id].createdAt).toBe(event.createdAt);expect(events[id].createdBy).toBe(event.createdBy);}else expect(events[id]).toEqual(event);
    expect(after.tracks).toEqual(before.tracks);expect(after.takeLanes).toEqual(before.takeLanes);expect(after.trackOrder).toEqual(before.trackOrder);
    for(const[id,row]of Object.entries(before.clips))if(id!==selectedClipId)expect(after.clips[id]).toEqual(row);
    for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
    return{original,clip,selectedOriginals:selection.map(id=>oldEvents[id]),events:selection.map(id=>events[id]),canonical,operations,touched};
  }
  function previewFor(value:MidiEventGroupMoveRequest){return common.humanVariantMidiEventGroupMovePreview(value.expectedClip,value.eventKind,value.eventIds,value.deltaTicks,value.deltaValue);}
  function expectPreviewOracle(value:MidiEventGroupMoveRequest){
    const before=value.expectedClip,kind=value.eventKind,preview=previewFor(value),positions=moveMidiEvents(selectedMidiEvents(before as MidiClip,kind,value.eventIds).map(({id,tick,value})=>({id,tick,value})),kind,value.deltaTicks,value.deltaValue),operations=midiEventsMove(before as MidiClip,kind,positions),canonical=canonicalMove({...main(),clips:{...main().clips,[before.id]:before as MidiClip}},value.eventIds,kind,value.deltaTicks,value.deltaValue).clips[selectedClipId]as MidiClip,events=eventMap(canonical,kind);
    expect(preview.sourceEventIds).toEqual(value.eventIds);expect(preview.canonicalUpdates).toEqual(operations.map(op=>({sourceEventId:op.eventId,changes:op.changes})));expect(preview.canonicalTouchedEventIds).toEqual(operations.map(op=>op.eventId));expect(preview.canonicalTouchedEventCount).toBe(operations.length);expect(preview.canonicalClipRevisionIncrement).toBe(operations.length);expect(preview.changedCount).toBe(operations.length);
    expect(preview.proposedEvents).toEqual(value.eventIds.map(id=>({sourceEventId:id,tick:events[id].tick,value:events[id].value,channel:events[id].channel,...(kind==='control'?{controller:canonical.controls[id].controller}:{})})));
    return preview;
  }
  function binaryEventValues(){changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;eventMap(clip)[selectedEventIds[0]].value=0.75;eventMap(clip)[selectedEventIds[1]].value=eventKind==='control'?0.25:-0.25;});}

  it("control matches joint movement with independent tick and normalized values", async () => {
    useEventKind('control');binaryEventValues();deltaTicks=12;deltaValue=0.125;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.proposedEvents.map(e=>e.tick)).toEqual([185,41]);expect(p.proposedEvents.map(e=>e.value)).toEqual([0.875,0.375]);expect(p.boundedDeltaTicks).toBe(12);expect(p.boundedDeltaValue).toBe(0.125);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.events.map(e=>e.tick)).toEqual([185,41]);expect(r.events.map(e=>e.value)).toEqual([0.875,0.375]);
  });

  it("control matches time-only with explicit zero value with independent tick and normalized values", async () => {
    useEventKind('control');binaryEventValues();deltaTicks=12;deltaValue=0;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.proposedEvents.map(e=>e.tick)).toEqual([185,41]);expect(p.proposedEvents.map(e=>e.value)).toEqual([0.75,0.25]);expect(p.boundedDeltaTicks).toBe(12);expect(p.boundedDeltaValue).toBe(0);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.events.map(e=>e.tick)).toEqual([185,41]);expect(r.events.map(e=>e.value)).toEqual([0.75,0.25]);
  });

  it("control matches value-only with explicit zero ticks with independent tick and normalized values", async () => {
    useEventKind('control');binaryEventValues();deltaTicks=0;deltaValue=0.125;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.proposedEvents.map(e=>e.tick)).toEqual([173,29]);expect(p.proposedEvents.map(e=>e.value)).toEqual([0.875,0.375]);expect(p.boundedDeltaTicks).toBe(0);expect(p.boundedDeltaValue).toBe(0.125);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.events.map(e=>e.tick)).toEqual([173,29]);expect(r.events.map(e=>e.value)).toEqual([0.875,0.375]);
  });

  it("control matches shared minimum time with independent tick and normalized values", async () => {
    useEventKind('control');binaryEventValues();deltaTicks=-1000;deltaValue=0.125;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.proposedEvents.map(e=>e.tick)).toEqual([144,0]);expect(p.proposedEvents.map(e=>e.value)).toEqual([0.875,0.375]);expect(p.boundedDeltaTicks).toBe(-29);expect(p.boundedDeltaValue).toBe(0.125);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.events.map(e=>e.tick)).toEqual([144,0]);expect(r.events.map(e=>e.value)).toEqual([0.875,0.375]);
  });

  it("control matches shared maximum time with independent tick and normalized values", async () => {
    useEventKind('control');binaryEventValues();deltaTicks=Number.MAX_SAFE_INTEGER;deltaValue=0.125;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.proposedEvents.map(e=>e.tick)).toEqual([Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER-144]);expect(p.proposedEvents.map(e=>e.value)).toEqual([0.875,0.375]);expect(p.boundedDeltaTicks).toBe(Number.MAX_SAFE_INTEGER-173);expect(p.boundedDeltaValue).toBe(0.125);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.events.map(e=>e.tick)).toEqual([Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER-144]);expect(r.events.map(e=>e.value)).toEqual([0.875,0.375]);
  });

  it("control matches shared upper value endpoint with independent tick and normalized values", async () => {
    useEventKind('control');binaryEventValues();deltaTicks=0;deltaValue=Number.MAX_VALUE;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.proposedEvents.map(e=>e.tick)).toEqual([173,29]);expect(p.proposedEvents.map(e=>e.value)).toEqual([1,0.5]);expect(p.boundedDeltaTicks).toBe(0);expect(p.boundedDeltaValue).toBe(0.25);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.events.map(e=>e.tick)).toEqual([173,29]);expect(r.events.map(e=>e.value)).toEqual([1,0.5]);
  });

  it("control matches shared lower value endpoint with independent tick and normalized values", async () => {
    useEventKind('control');binaryEventValues();deltaTicks=0;deltaValue=-Number.MAX_VALUE;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.proposedEvents.map(e=>e.tick)).toEqual([173,29]);expect(p.proposedEvents.map(e=>e.value)).toEqual([0.5,0]);expect(p.boundedDeltaTicks).toBe(0);expect(p.boundedDeltaValue).toBe(-0.25);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.events.map(e=>e.tick)).toEqual([173,29]);expect(r.events.map(e=>e.value)).toEqual([0.5,0]);
  });

  it("control withholds explicit zero deltas before all effects", async () => {
    useEventKind('control');binaryEventValues();deltaTicks=0;deltaValue=0;const id=await prepared(),value=await request(id),p=expectPreviewOracle(value),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds);expect(p.changedCount).toBe(0);expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();await refuse(value,id);
  });

  it("control preserves Main signed zero when time and values are saturated", async () => {
    useEventKind('control');deltaTicks=-12;deltaValue=1;changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,events=eventMap(clip);events[selectedEventIds[0]].tick=0;events[selectedEventIds[0]].value=1;events[selectedEventIds[1]].value=0;});const id=await prepared(),value=await request(id),p=expectPreviewOracle(value);expect(p.boundedDeltaTicks).toBe(-0);expect(p.boundedDeltaValue).toBe(0);expect(p.changedCount).toBe(0);await refuse(value,id);
  });

  it("control pins an irregular limiting endpoint exactly", async () => {
    useEventKind('control');deltaTicks=0;deltaValue=-Number.MAX_VALUE;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(Math.min(...p.proposedEvents.map(e=>e.value))).toBe(0);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(Math.min(...r.events.map(e=>e.value))).toBe(0);
  });

  it("control moves time while a saturated value delta stays unchanged", async () => {
    useEventKind('control');binaryEventValues();changeStoredMain(p=>{eventMap(p.clips[selectedClipId]as MidiClip)[selectedEventIds[0]].value=1;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.boundedDeltaValue).toBe(0);expect(p.canonicalUpdates.every(e=>Object.keys(e.changes).join(',')==='tick')).toBe(true);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("control moves values while a safe-maximum time bound stays unchanged", async () => {
    useEventKind('control');binaryEventValues();changeStoredMain(p=>{eventMap(p.clips[selectedClipId]as MidiClip)[selectedEventIds[0]].tick=Number.MAX_SAFE_INTEGER;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.boundedDeltaTicks).toBe(0);expect(p.canonicalUpdates.every(e=>Object.keys(e.changes).join(',')==='value')).toBe(true);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("control admits a rounding-unchanged maximum peer and one exact clip step", async () => {
    useEventKind('control');deltaTicks=0;deltaValue=Number.MIN_VALUE;changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,events=eventMap(clip);events[selectedEventIds[0]].value=0;events[selectedEventIds[1]].value=0.5;events[selectedEventIds[1]].revision=Number.MAX_SAFE_INTEGER;clip.revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),before=(await projects.getBranch(id))!,h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds),value=producerFunction()(capture,h.project,h.variant),p=expectPreviewOracle(value);expect(p.changedEventIds).toEqual([selectedEventIds[0]]);expect(p.proposedEvents.map(e=>e.value)).toEqual([Number.MIN_VALUE,0.5]);expect(p.canonicalClipRevisionIncrement).toBe(1);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);expect(r.events[1]).toEqual(r.selectedOriginals[1]);
  });

  it("control withholds a whole sub-ULP value no-op", async () => {
    useEventKind('control');deltaTicks=0;deltaValue=1e-18;changeStoredMain(p=>{const events=eventMap(p.clips[selectedClipId]as MidiClip);for(const id of selectedEventIds)events[id].value=0.5;});const id=await prepared(),value=await request(id);expect(expectPreviewOracle(value).changedCount).toBe(0);await refuse(value,id);
  });

  it("control admits exactly complete changed event and clip revision budgets", async () => {
    useEventKind('control');binaryEventValues();changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.revision=Number.MAX_SAFE_INTEGER-2;for(const id of selectedEventIds)eventMap(clip)[id].revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);expect(r.events.every(e=>e.revision===Number.MAX_SAFE_INTEGER)).toBe(true);
  });

  it("control refuses changed maximum event metadata after source capture before side effects", async () => {
    useEventKind('control');binaryEventValues();changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;eventMap(clip)[selectedEventIds[0]].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds);expect(()=>previewFor(value)).toThrow();expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();await refuse(value,id);
  });

  it("control refuses incomplete actual changed clip budget after source capture before side effects", async () => {
    useEventKind('control');binaryEventValues();changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds);expect(()=>previewFor(value)).toThrow();expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();await refuse(value,id);
  });

  it("control supports one explicitly chosen event without primary or fallback", async () => {
    useEventKind('control');binaryEventValues();selectedEventIds=[selectedEventIds[0]];const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).canonicalClipRevisionIncrement).toBe(1);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("control uses recorded update order apart from caller numeric-key and tick order", async () => {
    useEventKind('control');binaryEventValues();const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip,[b,a]=selectedEventIds.map(id=>eventMap(clip)[id]),keep=eventMap(clip)[eventOrder(clip).at(-1)!];if(eventKind==='control'){clip.controls={'10':{...clip.controls[b.id],id:'10'},'2':{...clip.controls[a.id],id:'2'},keep:{...clip.controls[keep.id],id:'keep'}};clip.controlOrder=['10','keep','2'];}else{clip.pitchBends={'10':{...b,id:'10'},'2':{...a,id:'2'},keep:{...keep,id:'keep'}};clip.pitchBendOrder=['10','keep','2'];}selectedEventIds=['2','10'];const before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.sourceEventIds).toEqual(['2','10']);expect(p.canonicalTouchedEventIds).toEqual(['10','2']);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("control supports512 reversed caller IDs with512 recorded-order updates", async () => {
    useEventKind('control');changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,seed=eventMap(clip)[selectedEventIds[0]],rows=Array.from({length:512},(_,i)=>({...structuredClone(seed),id:'move_event_'+i,tick:i*3,value:i%2?0.25:0.75,revision:Number.MAX_SAFE_INTEGER-1}));if(eventKind==='control'){clip.controls=Object.fromEntries(rows.map((e,i)=>[e.id,{...e,controller:i%128}]));clip.controlOrder=rows.map(e=>e.id);}else{clip.pitchBends=Object.fromEntries(rows.map(e=>[e.id,e]));clip.pitchBendOrder=rows.map(e=>e.id);}selectedEventIds=rows.map(e=>e.id).reverse();clip.revision=Number.MAX_SAFE_INTEGER-512;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.canonicalClipRevisionIncrement).toBe(512);expect(p.canonicalTouchedEventIds[0]).toBe('move_event_0');expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("control preserves stored events beyond clip and loop without changing arrangement", async () => {
    useEventKind('control');binaryEventValues();changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.durationTicks=40;clip.loopEnabled=true;clip.loopLengthTicks=20;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).proposedEndTick).toBe(185);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("control links detached musical rows and revision costs without authoring identities", async () => {
    useEventKind('control');binaryEventValues();const id=await prepared(),value=await request(id),before=structuredClone(value),p=expectPreviewOracle(value);expect(Object.keys(p.proposedEvents[0]).sort()).toEqual(["channel","controller","sourceEventId","tick","value"]);p.sourceEventIds.reverse();p.proposedEvents[0].tick=0;p.canonicalUpdates[0].changes.value=0;expect(value).toEqual(before);
  });

  it("bend matches joint movement with independent tick and normalized values", async () => {
    useEventKind('bend');binaryEventValues();deltaTicks=12;deltaValue=0.125;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.proposedEvents.map(e=>e.tick)).toEqual([185,43]);expect(p.proposedEvents.map(e=>e.value)).toEqual([0.875,-0.125]);expect(p.boundedDeltaTicks).toBe(12);expect(p.boundedDeltaValue).toBe(0.125);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.events.map(e=>e.tick)).toEqual([185,43]);expect(r.events.map(e=>e.value)).toEqual([0.875,-0.125]);
  });

  it("bend matches time-only with explicit zero value with independent tick and normalized values", async () => {
    useEventKind('bend');binaryEventValues();deltaTicks=12;deltaValue=0;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.proposedEvents.map(e=>e.tick)).toEqual([185,43]);expect(p.proposedEvents.map(e=>e.value)).toEqual([0.75,-0.25]);expect(p.boundedDeltaTicks).toBe(12);expect(p.boundedDeltaValue).toBe(0);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.events.map(e=>e.tick)).toEqual([185,43]);expect(r.events.map(e=>e.value)).toEqual([0.75,-0.25]);
  });

  it("bend matches value-only with explicit zero ticks with independent tick and normalized values", async () => {
    useEventKind('bend');binaryEventValues();deltaTicks=0;deltaValue=0.125;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.proposedEvents.map(e=>e.tick)).toEqual([173,31]);expect(p.proposedEvents.map(e=>e.value)).toEqual([0.875,-0.125]);expect(p.boundedDeltaTicks).toBe(0);expect(p.boundedDeltaValue).toBe(0.125);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.events.map(e=>e.tick)).toEqual([173,31]);expect(r.events.map(e=>e.value)).toEqual([0.875,-0.125]);
  });

  it("bend matches shared minimum time with independent tick and normalized values", async () => {
    useEventKind('bend');binaryEventValues();deltaTicks=-1000;deltaValue=0.125;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.proposedEvents.map(e=>e.tick)).toEqual([142,0]);expect(p.proposedEvents.map(e=>e.value)).toEqual([0.875,-0.125]);expect(p.boundedDeltaTicks).toBe(-31);expect(p.boundedDeltaValue).toBe(0.125);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.events.map(e=>e.tick)).toEqual([142,0]);expect(r.events.map(e=>e.value)).toEqual([0.875,-0.125]);
  });

  it("bend matches shared maximum time with independent tick and normalized values", async () => {
    useEventKind('bend');binaryEventValues();deltaTicks=Number.MAX_SAFE_INTEGER;deltaValue=0.125;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.proposedEvents.map(e=>e.tick)).toEqual([Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER-142]);expect(p.proposedEvents.map(e=>e.value)).toEqual([0.875,-0.125]);expect(p.boundedDeltaTicks).toBe(Number.MAX_SAFE_INTEGER-173);expect(p.boundedDeltaValue).toBe(0.125);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.events.map(e=>e.tick)).toEqual([Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER-142]);expect(r.events.map(e=>e.value)).toEqual([0.875,-0.125]);
  });

  it("bend matches shared upper value endpoint with independent tick and normalized values", async () => {
    useEventKind('bend');binaryEventValues();deltaTicks=0;deltaValue=Number.MAX_VALUE;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.proposedEvents.map(e=>e.tick)).toEqual([173,31]);expect(p.proposedEvents.map(e=>e.value)).toEqual([1,0]);expect(p.boundedDeltaTicks).toBe(0);expect(p.boundedDeltaValue).toBe(0.25);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.events.map(e=>e.tick)).toEqual([173,31]);expect(r.events.map(e=>e.value)).toEqual([1,0]);
  });

  it("bend matches shared lower value endpoint with independent tick and normalized values", async () => {
    useEventKind('bend');binaryEventValues();deltaTicks=0;deltaValue=-Number.MAX_VALUE;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.proposedEvents.map(e=>e.tick)).toEqual([173,31]);expect(p.proposedEvents.map(e=>e.value)).toEqual([0,-1]);expect(p.boundedDeltaTicks).toBe(0);expect(p.boundedDeltaValue).toBe(-0.75);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.events.map(e=>e.tick)).toEqual([173,31]);expect(r.events.map(e=>e.value)).toEqual([0,-1]);
  });

  it("bend withholds explicit zero deltas before all effects", async () => {
    useEventKind('bend');binaryEventValues();deltaTicks=0;deltaValue=0;const id=await prepared(),value=await request(id),p=expectPreviewOracle(value),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds);expect(p.changedCount).toBe(0);expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();await refuse(value,id);
  });

  it("bend preserves Main signed zero when time and values are saturated", async () => {
    useEventKind('bend');deltaTicks=-12;deltaValue=1;changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,events=eventMap(clip);events[selectedEventIds[0]].tick=0;events[selectedEventIds[0]].value=1;events[selectedEventIds[1]].value=-1;});const id=await prepared(),value=await request(id),p=expectPreviewOracle(value);expect(p.boundedDeltaTicks).toBe(-0);expect(p.boundedDeltaValue).toBe(0);expect(p.changedCount).toBe(0);await refuse(value,id);
  });

  it("bend pins an irregular limiting endpoint exactly", async () => {
    useEventKind('bend');deltaTicks=0;deltaValue=-Number.MAX_VALUE;const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(Math.min(...p.proposedEvents.map(e=>e.value))).toBe(-1);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(Math.min(...r.events.map(e=>e.value))).toBe(-1);
  });

  it("bend moves time while a saturated value delta stays unchanged", async () => {
    useEventKind('bend');binaryEventValues();changeStoredMain(p=>{eventMap(p.clips[selectedClipId]as MidiClip)[selectedEventIds[0]].value=1;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.boundedDeltaValue).toBe(0);expect(p.canonicalUpdates.every(e=>Object.keys(e.changes).join(',')==='tick')).toBe(true);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("bend moves values while a safe-maximum time bound stays unchanged", async () => {
    useEventKind('bend');binaryEventValues();changeStoredMain(p=>{eventMap(p.clips[selectedClipId]as MidiClip)[selectedEventIds[0]].tick=Number.MAX_SAFE_INTEGER;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.boundedDeltaTicks).toBe(0);expect(p.canonicalUpdates.every(e=>Object.keys(e.changes).join(',')==='value')).toBe(true);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("bend admits a rounding-unchanged maximum peer and one exact clip step", async () => {
    useEventKind('bend');deltaTicks=0;deltaValue=Number.MIN_VALUE;changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,events=eventMap(clip);events[selectedEventIds[0]].value=0;events[selectedEventIds[1]].value=0.5;events[selectedEventIds[1]].revision=Number.MAX_SAFE_INTEGER;clip.revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),before=(await projects.getBranch(id))!,h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds),value=producerFunction()(capture,h.project,h.variant),p=expectPreviewOracle(value);expect(p.changedEventIds).toEqual([selectedEventIds[0]]);expect(p.proposedEvents.map(e=>e.value)).toEqual([Number.MIN_VALUE,0.5]);expect(p.canonicalClipRevisionIncrement).toBe(1);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);expect(r.events[1]).toEqual(r.selectedOriginals[1]);
  });

  it("bend withholds a whole sub-ULP value no-op", async () => {
    useEventKind('bend');deltaTicks=0;deltaValue=1e-18;changeStoredMain(p=>{const events=eventMap(p.clips[selectedClipId]as MidiClip);for(const id of selectedEventIds)events[id].value=0.5;});const id=await prepared(),value=await request(id);expect(expectPreviewOracle(value).changedCount).toBe(0);await refuse(value,id);
  });

  it("bend admits exactly complete changed event and clip revision budgets", async () => {
    useEventKind('bend');binaryEventValues();changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.revision=Number.MAX_SAFE_INTEGER-2;for(const id of selectedEventIds)eventMap(clip)[id].revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);expect(r.events.every(e=>e.revision===Number.MAX_SAFE_INTEGER)).toBe(true);
  });

  it("bend refuses changed maximum event metadata after source capture before side effects", async () => {
    useEventKind('bend');binaryEventValues();changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;eventMap(clip)[selectedEventIds[0]].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds);expect(()=>previewFor(value)).toThrow();expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();await refuse(value,id);
  });

  it("bend refuses incomplete actual changed clip budget after source capture before side effects", async () => {
    useEventKind('bend');binaryEventValues();changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds);expect(()=>previewFor(value)).toThrow();expect(()=>producerFunction()(capture,h.project,h.variant)).toThrow();await refuse(value,id);
  });

  it("bend supports one explicitly chosen event without primary or fallback", async () => {
    useEventKind('bend');binaryEventValues();selectedEventIds=[selectedEventIds[0]];const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).canonicalClipRevisionIncrement).toBe(1);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("bend uses recorded update order apart from caller numeric-key and tick order", async () => {
    useEventKind('bend');binaryEventValues();const id=await prepared(),clip=privateBranch(id).current.clips[selectedClipId]as MidiClip,[b,a]=selectedEventIds.map(id=>eventMap(clip)[id]),keep=eventMap(clip)[eventOrder(clip).at(-1)!];if(eventKind==='control'){clip.controls={'10':{...clip.controls[b.id],id:'10'},'2':{...clip.controls[a.id],id:'2'},keep:{...clip.controls[keep.id],id:'keep'}};clip.controlOrder=['10','keep','2'];}else{clip.pitchBends={'10':{...b,id:'10'},'2':{...a,id:'2'},keep:{...keep,id:'keep'}};clip.pitchBendOrder=['10','keep','2'];}selectedEventIds=['2','10'];const before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.sourceEventIds).toEqual(['2','10']);expect(p.canonicalTouchedEventIds).toEqual(['10','2']);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("bend supports512 reversed caller IDs with512 recorded-order updates", async () => {
    useEventKind('bend');changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,seed=eventMap(clip)[selectedEventIds[0]],rows=Array.from({length:512},(_,i)=>({...structuredClone(seed),id:'move_event_'+i,tick:i*3,value:i%2?0.25:0.75,revision:Number.MAX_SAFE_INTEGER-1}));if(eventKind==='control'){clip.controls=Object.fromEntries(rows.map((e,i)=>[e.id,{...e,controller:i%128}]));clip.controlOrder=rows.map(e=>e.id);}else{clip.pitchBends=Object.fromEntries(rows.map(e=>[e.id,e]));clip.pitchBendOrder=rows.map(e=>e.id);}selectedEventIds=rows.map(e=>e.id).reverse();clip.revision=Number.MAX_SAFE_INTEGER-512;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),p=expectPreviewOracle(value);expect(p.canonicalClipRevisionIncrement).toBe(512);expect(p.canonicalTouchedEventIds[0]).toBe('move_event_0');expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const r=expectMoved(before,(await projects.getBranch(id))!);expect(r.clip.revision).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("bend preserves stored events beyond clip and loop without changing arrangement", async () => {
    useEventKind('bend');binaryEventValues();changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.durationTicks=40;clip.loopEnabled=true;clip.loopLengthTicks=20;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(expectPreviewOracle(value).proposedEndTick).toBe(185);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("bend links detached musical rows and revision costs without authoring identities", async () => {
    useEventKind('bend');binaryEventValues();const id=await prepared(),value=await request(id),before=structuredClone(value),p=expectPreviewOracle(value);expect(Object.keys(p.proposedEvents[0]).sort()).toEqual(["channel","sourceEventId","tick","value"]);p.sourceEventIds.reverse();p.proposedEvents[0].tick=0;p.canonicalUpdates[0].changes.value=0;expect(value).toEqual(before);
  });

  it("requires exact MIDI event group move context creation originals", async () => {
    const id=await prepared(),value=await request(id);expect(value.expectedMidiEventGroupMove.createdAt).not.toBe('2026-10-15T10:00:00.000Z');value.expectedMidiEventGroupMove.createdAt='2026-10-15T10:00:00.000Z';await refuse(value,id);
  });

  it("requires exact MIDI event group move context project originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedMidiEventGroupMove.id='forged';await refuse(value,id);
  });

  it("requires exact MIDI event group move peer active flag originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedMidiEventGroupMove.takeLanes[laneIds[0]].active=false;await refuse(value,id);
  });

  it("requires exact MIDI event group move full clip name originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedMidiEventGroupMove.clips[clipIds[0]].name+=' forged';await refuse(value,id);
  });

  it("requires exact MIDI event group move comp range originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedMidiEventGroupMove.compSegments[segmentIds[0]].endTick--;await refuse(value,id);
  });

  it("requires exact MIDI event group move missing lane originals", async () => {
    const id=await prepared(),value=await request(id);delete value.expectedMidiEventGroupMove.takeLanes[laneIds[0]];await refuse(value,id);
  });

  it("requires exact MIDI event group move missing clip originals", async () => {
    const id=await prepared(),value=await request(id);delete value.expectedMidiEventGroupMove.clips[clipIds[0]];await refuse(value,id);
  });

  it("requires exact MIDI event group move dictionary identity originals", async () => {
    const id=await prepared(),value=await request(id);value.expectedMidiEventGroupMove.takeLanes[laneIds[1]].id='wrong';await refuse(value,id);
  });

  it("requires exact MIDI event group move extra context originals", async () => {
    const id=await prepared(),value=await request(id);Object.assign(value.expectedMidiEventGroupMove,{actor:'forged'});await refuse(value,id);
  });

  it("refuses current MIDI event group move track drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"track");await refuse(value,id);
  });

  it("refuses current MIDI event group move parent drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"parent");await refuse(value,id);
  });

  it("refuses current MIDI event group move device drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"device");await refuse(value,id);
  });

  it("refuses current MIDI event group move order drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"order");await refuse(value,id);
  });

  it("refuses current MIDI event group move sends drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"sends");await refuse(value,id);
  });

  it("refuses current MIDI event group move peer drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"peer");await refuse(value,id);
  });

  it("refuses current MIDI event group move clip drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"clip");await refuse(value,id);
  });

  it("refuses current MIDI event group move lane drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"lane");await refuse(value,id);
  });

  it("refuses current MIDI event group move segment drift", async () => {
    const id=await prepared(),value=await request(id);drift(id,"segment");await refuse(value,id);
  });

  it("producer pins MIDI event group move context scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds),producer=producerFunction();capture.context.takeLanes[laneIds[0]].name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("producer pins MIDI event group move track scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds),producer=producerFunction();capture.track.name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("producer pins MIDI event group move projectName scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds),producer=producerFunction();capture.projectName+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("producer pins MIDI event group move variantName scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds),producer=producerFunction();capture.variantName+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("producer pins MIDI event group move review-context scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds),producer=producerFunction();capture.review.comparison.variantMidiEventGroupMoveContext!.clips[clipIds[0]].name+=' changed';expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("producer pins MIDI event group move project-creation scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds),producer=producerFunction();const p={...h.project,createdAt:'2026-10-15T10:00:00.000Z'};expect(()=>producer(capture,p,h.variant)).toThrow();
  });

  it("producer pins MIDI event group move variant-creation scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds),producer=producerFunction();const variant={...h.variant,createdAt:'2026-10-15T10:00:00.000Z'};expect(()=>producer(capture,h.project,variant)).toThrow();
  });

  it("producer pins MIDI event group move missing-context scope", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds),producer=producerFunction();delete capture.review.comparison.variantMidiEventGroupMoveContext;expect(()=>producer(capture,h.project,h.variant)).toThrow();
  });

  it("refuses queued parent drift at MIDI event group move admission", async () => {
    const id=await prepared(),value=await request(id),beforeMain=structuredClone(main()),beforeBytes=await snapshotBytes(),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,prepareCount=audio.prepareProject.mock.calls.length,queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,"parent");});const pending=projects.manageHumanVariants(value);await Promise.resolve();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);expect(main()).toEqual(beforeMain);expect(writes.mock.calls).toHaveLength(writeCount);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount);expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount);expect(await snapshotBytes()).toEqual(beforeBytes);
  });



  it("preserves late MIDI event group move snapshot parent drift and attempted snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"parent");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectMoved(before,candidate);
  });

  it("preserves late MIDI event group move snapshot peer drift and attempted snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"peer");};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectMoved(before,candidate);
  });

  it("preserves late MIDI event group move snapshot Main drift and attempted snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectMoved(before,candidate);
  });

  it("preserves late MIDI event group move graph parent drift and attempted snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"parent");};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+' drift');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectMoved(before,candidate);
  });

  it("preserves late MIDI event group move graph peer drift and attempted snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,"peer");};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectMoved(before,candidate);
  });

  it("preserves late MIDI event group move graph Main drift and attempted snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!].name).toBe(before.tracks[parentId!].name+'');expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectMoved(before,candidate);
  });

  it("allows only one simultaneous captured MIDI event group move commit", async () => {
    const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),snapshots=writes.mock.calls.length,transactions=journal.appendTransaction.mock.calls.length,results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);expectMoved(before,(await projects.getBranch(id))!);expect(writes.mock.calls).toHaveLength(snapshots+1);expect(journal.appendTransaction.mock.calls).toHaveLength(transactions+1);
  });

  it("captures all123 complete track originals and retains every peer", async () => {
    changeStoredMain(p=>{for(let i=0;i<118;i++){const row=createTrack('audio','Recorded peer '+i,'#123456',HUMAN_ACTOR);p.tracks[row.id]=row;p.trackOrder.push(row.id);}});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds),before=(await projects.getBranch(id))!;expect(Object.keys(capture.context.tracks)).toHaveLength(123);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);
  });

  it("uses captured branch MIDI event group move originals when Main differs", async () => {
    const id=await prepared();changeStoredMain(p=>{p.trackOrder.reverse();p.tracks[sourceId].name+=' Main';});const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,selectedEventIds),before=(await projects.getBranch(id))!;expect(capture.context.tracks[sourceId].name).not.toBe(h.project.tracks[sourceId].name);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});expectMoved(before,(await projects.getBranch(id))!);expect(main().tracks).toEqual(h.project.tracks);expect(main().trackOrder).toEqual(h.project.trackOrder);
  });

  it("refuses current selected event drift before note event group move", async () => {
    const id=await prepared(),value=await request(id);drift(id,'event');await refuse(value,id);
  });

  it("refuses queued selected event drift at note event group move admission", async () => {
    const id=await prepared(),value=await request(id),beforeMain=structuredClone(main()),beforeBytes=await snapshotBytes(),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,prepareCount=audio.prepareProject.mock.calls.length,queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,'event');});const pending=projects.manageHumanVariants(value);await Promise.resolve();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision);expect(main()).toEqual(beforeMain);expect(writes.mock.calls).toHaveLength(writeCount);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount);expect(audio.prepareProject.mock.calls).toHaveLength(prepareCount);expect(await snapshotBytes()).toEqual(beforeBytes);
  });

  it("preserves late snapshot selected event drift and attempted phrase snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,'event');};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!]).toEqual(before.tracks[parentId!]);expect(eventMap(after.clips[selectedClipId]as MidiClip)[selectedEventIds[0]].value).toBe(eventMap(before.clips[selectedClipId]as MidiClip)[selectedEventIds[0]].value+0.01);expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectMoved(before,candidate);
  });

  it("preserves late graph selected event drift and attempted phrase snapshot", async () => {
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,'event');};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toEqual(before.tracks[sourceId]);expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parentId!]).toEqual(before.tracks[parentId!]);expect(eventMap(after.clips[selectedClipId]as MidiClip)[selectedEventIds[0]].value).toBe(eventMap(before.clips[selectedClipId]as MidiClip)[selectedEventIds[0]].value+0.01);expect(after.sidechains[peerId].busIndex).toBe(before.sidechains[peerId].busIndex+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expectMoved(before,candidate);
  });

});
