import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AIMuseProjectSchema, validateProjectIntegrity, createProject, entityBase, HUMAN_ACTOR, createTrack, type AIMuseProject, type Send, type SidechainRoute, type AudioClip, type TakeLane, type CompSegment, type MediaAsset, type MidiClip } from '@aimuse/core';
import { captureMidiEventPhrase, insertMidiEventPhrase, selectedMidiEvents } from '../../src/renderer/midi-event-phrase';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';
import { captureMidiEventGroupDraft } from '../../src/renderer/variant-midi-event-group-drafts';

type MidiEventPhraseDuplicationRequest = Extract<common.HumanVariantRequest, { action: 'duplicate-midi-event-phrase' }>;
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant MIDI event phrase duplication', () => {
  let root: string, serial = 0, projectId: string, sourceId: string, sourceFile: string, laneIds: string[], clipIds: string[], selectedClipId: string, selectedEventIds: string[], eventKind: 'control' | 'bend', destinationTick: number;
  const evidenceRoot = process.env.AIMUSE_VARIANT_MIDI_EVENT_PHRASE_DUPLICATION_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T10:00:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-midi-event-phrase-duplication-')); await mkdir(root, { recursive: true });
    sourceFile = join(root, 'retained-synthetic-source.dat'); await writeFile(sourceFile, Uint8Array.from([0,1,2,255]));
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]);
    state = projects as unknown as typeof state; const project = createProject('song'); project.name = 'Main send project'; project.lyrics = 'Literal Main text <img src=x> &🙂\n';
    const source=project.tracks[project.trackOrder[0]],bus=createTrack('aux','Return <img src=x> &🙂','#abcdef',HUMAN_ACTOR);source.kind='audio';project.tracks[bus.id]=bus;project.trackOrder.push(bus.id);
    const target: Send={...entityBase('send',HUMAN_ACTOR),sourceTrackId:source.id,destinationTrackId:bus.id,gainDb:-6,preFader:false,enabled:false},peer:Send={...structuredClone(target),...entityBase('send',HUMAN_ACTOR),gainDb:-12.123456789,preFader:true,enabled:false};
    const available=createTrack('aux','Unused return','#123456',HUMAN_ACTOR);project.tracks[available.id]=available;project.trackOrder.push(available.id);sourceId=source.id;
    project.sends={[target.id]:target,[peer.id]:peer};
    const device={...entityBase('device',HUMAN_ACTOR),trackId:bus.id,format:'builtin' as const,builtinKind:'compressor' as const,name:'Recorded key compressor <img src=x> &🙂',bypassed:false,degraded:false,latencySamples:0,parameters:{}};project.devices[device.id]=device;bus.deviceIds=[device.id];
    const routePeer:SidechainRoute={...entityBase('sidechain',HUMAN_ACTOR),sourceTrackId:available.id,destinationDeviceId:device.id,busIndex:1,enabled:false};project.sidechains={[routePeer.id]:routePeer};
    const folder=createTrack('folder','Destination folder <img src=x> &🙂','#315b9c',HUMAN_ACTOR);project.tracks[folder.id]=folder;project.trackOrder.push(folder.id);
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
  const prepared = async () => { validateProjectIntegrity(main()); return (await projects.createBranch(projectId, 'MIDI event phrase duplication proposal', HUMAN_ACTOR)).variantId; };
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function snapshotContext(p: AIMuseProject) { return AIMuseProjectSchema.pick({ id:true, createdAt:true, tracks:true, clips:true, takeLanes:true, compSegments:true }).strict().parse({id:p.id,createdAt:p.createdAt,tracks:p.tracks,clips:p.clips,takeLanes:p.takeLanes,compSegments:p.compSegments}); }
  async function request(id:string):Promise<MidiEventPhraseDuplicationRequest> {
    const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
    return {action:'duplicate-midi-event-phrase',...frame(id),expectedComparison:comparison.comparisonCapture,expectedMidiEventPhraseDuplication:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedClip:AIMuseProjectSchema.shape.clips.valueType.options[1].parse(context.clips[selectedClipId]),eventKind,eventIds:[...selectedEventIds],destinationTick};
  }
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){return (review:model.VariantReview|undefined,project:AIMuseProject,variant:AIMuseProject['variants'][string]|undefined,track:string,clip:string,kind:common.HumanVariantMidiEventPhraseDuplicationKind,ids:string[])=>captureMidiEventGroupDraft('duplicate-midi-event-phrase',review,project,variant,track,clip,kind,ids);}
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
    const first:CompSegment={...entityBase('comp',HUMAN_ACTOR),trackId:sourceId,takeLaneId:a.id,startTick:0,endTick:480},second:CompSegment={...entityBase('comp',HUMAN_ACTOR),trackId:sourceId,takeLaneId:b.id,startTick:960,endTick:1920};p.compSegments={[first.id]:first,[second.id]:second};
  }
  function makeInstrument(p:AIMuseProject) {
    p.tracks[sourceId].kind='instrument';
    for(const clip of Object.values(p.clips).filter(row=>row.trackId===sourceId)) {
      const note={...entityBase('note',HUMAN_ACTOR),startTick:23,durationTicks:47,pitch:61,velocity:0.8123456789,releaseVelocity:0.123456789,channel:3,probability:0.875},control={...entityBase('cc',HUMAN_ACTOR),tick:29,controller:74,value:0.6123456789,channel:3},bend={...entityBase('bend',HUMAN_ACTOR),tick:31,value:-0.3123456789,channel:3};
      const midi:MidiClip={id:clip.id,revision:clip.revision,createdAt:clip.createdAt,updatedAt:clip.updatedAt,createdBy:clip.createdBy,updatedBy:clip.updatedBy,kind:'midi',trackId:clip.trackId,name:clip.name,color:clip.color,startTick:clip.startTick,durationTicks:clip.durationTicks,muted:clip.muted,gainDb:clip.gainDb,fadeIn:structuredClone(clip.fadeIn),fadeOut:structuredClone(clip.fadeOut),loopEnabled:clip.loopEnabled,...(clip.takeLaneId===undefined?{}:{takeLaneId:clip.takeLaneId}),notes:{[note.id]:note},noteOrder:[note.id],controls:{[control.id]:control},controlOrder:[control.id],pitchBends:{[bend.id]:bend},pitchBendOrder:[bend.id]};p.clips[clip.id]=midi;
    }
  }

  function eventsOf(clip:MidiClip,kind:'control'|'bend'=eventKind):Record<string,MidiClip['controls'][string]|MidiClip['pitchBends'][string]>{return kind==='control'?clip.controls:clip.pitchBends;}
  function orderOf(clip:MidiClip,kind:'control'|'bend'=eventKind){return kind==='control'?clip.controlOrder:clip.pitchBendOrder;}
  function chooseKind(kind:'control'|'bend'){eventKind=kind;selectedEventIds=orderOf(main().clips[selectedClipId]as MidiClip).slice(0,2);}
  function seedPhrase(p:AIMuseProject) {
    eventKind='control';const clip=p.clips[selectedClipId]as MidiClip;
    const controlB={...entityBase('cc',HUMAN_ACTOR),tick:173,controller:127,value:0.73456789,channel:12},controlC={...entityBase('cc',HUMAN_ACTOR),tick:901,controller:1,value:0.2,channel:1};
    const bendB={...entityBase('bend',HUMAN_ACTOR),tick:173,value:0.73456789,channel:12},bendC={...entityBase('bend',HUMAN_ACTOR),tick:901,value:-1,channel:1};
    clip.controls[controlB.id]=controlB;clip.controls[controlC.id]=controlC;clip.controlOrder.push(controlB.id,controlC.id);
    clip.pitchBends[bendB.id]=bendB;clip.pitchBends[bendC.id]=bendC;clip.pitchBendOrder.push(bendB.id,bendC.id);
    selectedEventIds=clip.controlOrder.slice(0,2);destinationTick=960;
  }
  function eventValues(event:MidiClip['controls'][string]|MidiClip['pitchBends'][string]){return {tick:event.tick,value:event.value,channel:event.channel,...('controller'in event?{controller:event.controller}:{})};}
  function expectDuplicated(before:AIMuseProject,after:AIMuseProject) {
    const original=before.clips[selectedClipId]as MidiClip,clip=after.clips[selectedClipId]as MidiClip,newIds=orderOf(clip).filter(id=>!Object.hasOwn(eventsOf(original),id)),phrase=captureMidiEventPhrase(original,eventKind,selectedEventIds),copied=insertMidiEventPhrase(original,phrase,eventKind,String(destinationTick));
    expect(newIds).toHaveLength(selectedEventIds.length);const added=Object.fromEntries(newIds.map((id,index)=>{const op=copied.operations[index];if(op.kind!=='midi.control.add'&&op.kind!=='midi.pitch-bend.add')throw new Error('Expected actual Main event add');return[id,{...eventValues(op.event),id,revision:0,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),createdBy:HUMAN_ACTOR.id,updatedBy:HUMAN_ACTOR.id}];}));
    const content=eventKind==='control'?{controls:{...original.controls,...added},controlOrder:[...original.controlOrder,...newIds]}:{pitchBends:{...original.pitchBends,...added},pitchBendOrder:[...original.pitchBendOrder,...newIds]};
    expect(clip).toEqual({...original,revision:original.revision+selectedEventIds.length,updatedAt:new Date().toISOString(),updatedBy:HUMAN_ACTOR.id,...content});
    expect(after.tracks).toEqual(before.tracks);expect(after.takeLanes).toEqual(before.takeLanes);expect(after.trackOrder).toEqual(before.trackOrder);
    for(const[id,row]of Object.entries(before.clips))if(id!==selectedClipId)expect(after.clips[id]).toEqual(row);
    for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
    return {original,clip,newIds,events:newIds.map(id=>eventsOf(clip)[id]),phrase,sourceEvents:selectedMidiEvents(original,eventKind,selectedEventIds)};
  }
  it("preserves recorded control event order relative timing channel and exact values regardless of selection order", async () => {
    chooseKind("control");selectedEventIds.reverse();const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(parts.events.map(event=>event.tick)).toEqual([960,1104]);expect(parts.events.map(event=>event.value)).toEqual([0.6123456789,0.73456789]);expect(parts.events.map(event=>event.channel)).toEqual([3,12]);expect(parts.events.map(event=>(event as MidiClip['controls'][string]).controller)).toEqual([74,127]);expect(parts.clip.notes).toEqual(parts.original.notes);expect(parts.clip.noteOrder).toEqual(parts.original.noteOrder);
  });

  it("duplicates control phrase at authored destination 0 including overlap or stored outside clip", async () => {
    chooseKind("control");destinationTick=0;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(Math.min(...parts.events.map(event=>event.tick))).toBe(destinationTick);expect(parts.clip.durationTicks).toBe(parts.original.durationTicks);
  });

  it("duplicates control phrase at authored destination 29 including overlap or stored outside clip", async () => {
    chooseKind("control");destinationTick=29;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(Math.min(...parts.events.map(event=>event.tick))).toBe(destinationTick);expect(parts.clip.durationTicks).toBe(parts.original.durationTicks);
  });

  it("duplicates control phrase at authored destination 2400 including overlap or stored outside clip", async () => {
    chooseKind("control");destinationTick=2400;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(Math.min(...parts.events.map(event=>event.tick))).toBe(destinationTick);expect(parts.clip.durationTicks).toBe(parts.original.durationTicks);
  });

  it("retains equal-tick control precedence and appends copies after original collisions", async () => {
    chooseKind("control");changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;eventsOf(clip)[selectedEventIds[1]].tick=eventsOf(clip)[selectedEventIds[0]].tick;});selectedEventIds.reverse();destinationTick=29;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(parts.events.map(event=>event.tick)).toEqual([destinationTick,destinationTick]);expect(parts.events.map(event=>event.channel)).toEqual([3,12]);expect(orderOf(parts.clip).slice(-2)).toEqual(parts.newIds);expect(orderOf(parts.clip).slice(0,3)).toEqual(orderOf(parts.original));
  });

  it("duplicates looped control phrase without changing clip playback range", async () => {
    chooseKind("control");changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.loopEnabled=true;clip.loopLengthTicks=480;});destinationTick=500;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectDuplicated(before,(await projects.getBranch(id))!);
  });

  it("copies control events on one-tick long-name clips without extending arrangement", async () => {
    chooseKind("control");changeStoredMain(p=>{p.clips[selectedClipId].durationTicks=1;p.clips[selectedClipId].name='界'.repeat(200);});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectDuplicated(before,(await projects.getBranch(id))!);
  });

  it("accepts one explicit control event and keeps every unselected original", async () => {
    chooseKind("control");selectedEventIds=[selectedEventIds[1]];const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(parts.events[0].tick).toBe(960);
  });

  it("accepts exactly512 control events in one bounded canonical transaction", async () => {
    chooseKind("control");changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,base=eventsOf(clip)[selectedEventIds[0]];for(let i=0;i<512;i++){const event={...structuredClone(base),id:'selected_event_'+i,tick:i*2+1,value:i/512,channel:i%16};if(eventKind==='control'){clip.controls[event.id]={...event,controller:i%128};clip.controlOrder.push(event.id);}else{clip.pitchBends[event.id]=event;clip.pitchBendOrder.push(event.id);}}selectedEventIds=Array.from({length:512},(_,i)=>'selected_event_'+i).reverse();});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(parts.events).toHaveLength(512);expect(parts.events[0].tick).toBe(960);expect(parts.events[511].tick).toBe(1982);
  });

  it("accepts exact safe last copied control event boundary", async () => {
    chooseKind("control");destinationTick=Number.MAX_SAFE_INTEGER-144;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(Math.max(...parts.events.map(event=>event.tick))).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("accepts maximum safe destination for zero-span control phrase", async () => {
    chooseKind("control");selectedEventIds=[selectedEventIds[0]];destinationTick=Number.MAX_SAFE_INTEGER;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(parts.events[0].tick).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("supports control phrases in an empty-note MIDI clip", async () => {
    chooseKind("control");changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes={};clip.noteOrder=[];});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectDuplicated(before,(await projects.getBranch(id))!);
  });

  it("retains control own-map IDs named revision and updatedAt", async () => {
    chooseKind("control");changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,data=eventsOf(clip),order=orderOf(clip);for(const[index,id]of selectedEventIds.entries()){const key=index?'updatedAt':'revision';data[key]={...data[id],id:key};delete data[id];order[order.indexOf(id)]=key;}selectedEventIds=['updatedAt','revision'];});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectDuplicated(before,(await projects.getBranch(id))!);
  });

  it("exposes musical-only control preview separate from full originals and future identities", async () => {
    chooseKind("control");const clip=main().clips[selectedClipId]as MidiClip,original=structuredClone(clip),preview=common.humanVariantMidiEventPhraseDuplicationPreview(clip,eventKind,[...selectedEventIds].reverse(),destinationTick);expect(preview.eventKind).toBe(eventKind);expect(preview.sourceEventIds).toEqual(selectedEventIds);expect(preview.sourceStartTick).toBe(29);expect(preview.sourceLastTick).toBe(173);expect(preview.phraseSpanTicks).toBe(144);expect(preview.destinationLastTick).toBe(1104);expect(preview.proposedEvents.map(event=>Object.keys(event).sort())).toEqual(Array.from({length:2},()=>['controller','tick','value','channel'].sort()));expect(clip).toEqual(original);
  });

  it("preserves recorded bend event order relative timing channel and exact values regardless of selection order", async () => {
    chooseKind("bend");selectedEventIds.reverse();const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(parts.events.map(event=>event.tick)).toEqual([960,1102]);expect(parts.events.map(event=>event.value)).toEqual([-0.3123456789,0.73456789]);expect(parts.events.map(event=>event.channel)).toEqual([3,12]);expect(parts.clip.notes).toEqual(parts.original.notes);expect(parts.clip.noteOrder).toEqual(parts.original.noteOrder);
  });

  it("duplicates bend phrase at authored destination 0 including overlap or stored outside clip", async () => {
    chooseKind("bend");destinationTick=0;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(Math.min(...parts.events.map(event=>event.tick))).toBe(destinationTick);expect(parts.clip.durationTicks).toBe(parts.original.durationTicks);
  });

  it("duplicates bend phrase at authored destination 29 including overlap or stored outside clip", async () => {
    chooseKind("bend");destinationTick=29;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(Math.min(...parts.events.map(event=>event.tick))).toBe(destinationTick);expect(parts.clip.durationTicks).toBe(parts.original.durationTicks);
  });

  it("duplicates bend phrase at authored destination 2400 including overlap or stored outside clip", async () => {
    chooseKind("bend");destinationTick=2400;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(Math.min(...parts.events.map(event=>event.tick))).toBe(destinationTick);expect(parts.clip.durationTicks).toBe(parts.original.durationTicks);
  });

  it("retains equal-tick bend precedence and appends copies after original collisions", async () => {
    chooseKind("bend");changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;eventsOf(clip)[selectedEventIds[1]].tick=eventsOf(clip)[selectedEventIds[0]].tick;});selectedEventIds.reverse();destinationTick=31;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(parts.events.map(event=>event.tick)).toEqual([destinationTick,destinationTick]);expect(parts.events.map(event=>event.channel)).toEqual([3,12]);expect(orderOf(parts.clip).slice(-2)).toEqual(parts.newIds);expect(orderOf(parts.clip).slice(0,3)).toEqual(orderOf(parts.original));
  });

  it("duplicates looped bend phrase without changing clip playback range", async () => {
    chooseKind("bend");changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.loopEnabled=true;clip.loopLengthTicks=480;});destinationTick=500;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectDuplicated(before,(await projects.getBranch(id))!);
  });

  it("copies bend events on one-tick long-name clips without extending arrangement", async () => {
    chooseKind("bend");changeStoredMain(p=>{p.clips[selectedClipId].durationTicks=1;p.clips[selectedClipId].name='界'.repeat(200);});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectDuplicated(before,(await projects.getBranch(id))!);
  });

  it("accepts one explicit bend event and keeps every unselected original", async () => {
    chooseKind("bend");selectedEventIds=[selectedEventIds[1]];const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(parts.events[0].tick).toBe(960);
  });

  it("accepts exactly512 bend events in one bounded canonical transaction", async () => {
    chooseKind("bend");changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,base=eventsOf(clip)[selectedEventIds[0]];for(let i=0;i<512;i++){const event={...structuredClone(base),id:'selected_event_'+i,tick:i*2+1,value:i/256-1,channel:i%16};if(eventKind==='control'){clip.controls[event.id]={...event,controller:i%128};clip.controlOrder.push(event.id);}else{clip.pitchBends[event.id]=event;clip.pitchBendOrder.push(event.id);}}selectedEventIds=Array.from({length:512},(_,i)=>'selected_event_'+i).reverse();});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(parts.events).toHaveLength(512);expect(parts.events[0].tick).toBe(960);expect(parts.events[511].tick).toBe(1982);
  });

  it("accepts exact safe last copied bend event boundary", async () => {
    chooseKind("bend");destinationTick=Number.MAX_SAFE_INTEGER-142;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(Math.max(...parts.events.map(event=>event.tick))).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("accepts maximum safe destination for zero-span bend phrase", async () => {
    chooseKind("bend");selectedEventIds=[selectedEventIds[0]];destinationTick=Number.MAX_SAFE_INTEGER;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectDuplicated(before,(await projects.getBranch(id))!);expect(parts.events[0].tick).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("supports bend phrases in an empty-note MIDI clip", async () => {
    chooseKind("bend");changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes={};clip.noteOrder=[];});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectDuplicated(before,(await projects.getBranch(id))!);
  });

  it("retains bend own-map IDs named revision and updatedAt", async () => {
    chooseKind("bend");changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,data=eventsOf(clip),order=orderOf(clip);for(const[index,id]of selectedEventIds.entries()){const key=index?'updatedAt':'revision';data[key]={...data[id],id:key};delete data[id];order[order.indexOf(id)]=key;}selectedEventIds=['updatedAt','revision'];});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectDuplicated(before,(await projects.getBranch(id))!);
  });

  it("exposes musical-only bend preview separate from full originals and future identities", async () => {
    chooseKind("bend");const clip=main().clips[selectedClipId]as MidiClip,original=structuredClone(clip),preview=common.humanVariantMidiEventPhraseDuplicationPreview(clip,eventKind,[...selectedEventIds].reverse(),destinationTick);expect(preview.eventKind).toBe(eventKind);expect(preview.sourceEventIds).toEqual(selectedEventIds);expect(preview.sourceStartTick).toBe(31);expect(preview.sourceLastTick).toBe(173);expect(preview.phraseSpanTicks).toBe(142);expect(preview.destinationLastTick).toBe(1102);expect(preview.proposedEvents.map(event=>Object.keys(event).sort())).toEqual(Array.from({length:2},()=>['tick','value','channel'].sort()));expect(clip).toEqual(original);
  });

  it("supports explicit unlaned MIDI event owner with recorded track and clip retained", async () => {
    changeStoredMain(p=>{p.tracks[sourceId].kind='midi';delete p.clips[selectedClipId].takeLaneId;p.takeLanes[laneIds[0]].clipIds=[];});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectDuplicated(before,(await projects.getBranch(id))!);
  });

  it("withholds invalid event phrase source unsafe revision sequence", async () => {
    const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiEventPhraseDuplication;clip.revision=Number.MAX_SAFE_INTEGER;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiEventPhraseDuplicationEligible(context,value.expectedTrack,clip,value.eventKind,value.eventIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiEventPhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,selectedEventIds)).toThrow();await refuse(value,id);
  });

  it("withholds control source map identity", async () => {
    chooseKind("control");const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiEventPhraseDuplication;eventsOf(clip)[selectedEventIds[0]].id='wrong-event';context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiEventPhraseDuplicationEligible(context,value.expectedTrack,clip,eventKind,value.eventIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiEventPhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,value.eventIds)).toThrow();await refuse(value,id);
  });

  it("withholds control source unsafe tick", async () => {
    chooseKind("control");const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiEventPhraseDuplication;eventsOf(clip)[selectedEventIds[0]].tick=Number.MAX_SAFE_INTEGER+1;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiEventPhraseDuplicationEligible(context,value.expectedTrack,clip,eventKind,value.eventIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiEventPhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,value.eventIds)).toThrow();await refuse(value,id);
  });

  it("withholds control source fractional tick", async () => {
    chooseKind("control");const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiEventPhraseDuplication;eventsOf(clip)[selectedEventIds[0]].tick=0.5;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiEventPhraseDuplicationEligible(context,value.expectedTrack,clip,eventKind,value.eventIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiEventPhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,value.eventIds)).toThrow();await refuse(value,id);
  });

  it("withholds control source foreign kind ID", async () => {
    chooseKind("control");const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiEventPhraseDuplication;value.eventIds=[clip.pitchBendOrder[0]];context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiEventPhraseDuplicationEligible(context,value.expectedTrack,clip,eventKind,value.eventIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiEventPhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,value.eventIds)).toThrow();await refuse(value,id);
  });

  it("withholds bend source map identity", async () => {
    chooseKind("bend");const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiEventPhraseDuplication;eventsOf(clip)[selectedEventIds[0]].id='wrong-event';context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiEventPhraseDuplicationEligible(context,value.expectedTrack,clip,eventKind,value.eventIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiEventPhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,value.eventIds)).toThrow();await refuse(value,id);
  });

  it("withholds bend source unsafe tick", async () => {
    chooseKind("bend");const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiEventPhraseDuplication;eventsOf(clip)[selectedEventIds[0]].tick=Number.MAX_SAFE_INTEGER+1;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiEventPhraseDuplicationEligible(context,value.expectedTrack,clip,eventKind,value.eventIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiEventPhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,value.eventIds)).toThrow();await refuse(value,id);
  });

  it("withholds bend source fractional tick", async () => {
    chooseKind("bend");const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiEventPhraseDuplication;eventsOf(clip)[selectedEventIds[0]].tick=0.5;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiEventPhraseDuplicationEligible(context,value.expectedTrack,clip,eventKind,value.eventIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiEventPhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,value.eventIds)).toThrow();await refuse(value,id);
  });

  it("withholds bend source foreign kind ID", async () => {
    chooseKind("bend");const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiEventPhraseDuplication;value.eventIds=[clip.controlOrder[0]];context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiEventPhraseDuplicationEligible(context,value.expectedTrack,clip,eventKind,value.eventIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiEventPhraseDuplicationContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,value.eventIds)).toThrow();await refuse(value,id);
  });

});
