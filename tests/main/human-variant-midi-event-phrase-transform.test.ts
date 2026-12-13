import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AIMuseProjectSchema, validateProjectIntegrity, createProject, entityBase, HUMAN_ACTOR, createTrack, type AIMuseProject, type ProjectTransaction, type Send, type SidechainRoute, type AudioClip, type TakeLane, type CompSegment, type MediaAsset, type MidiClip } from '@aimuse/core';
import { captureMidiEventTransform, transformMidiEvents } from '../../src/renderer/midi-event-transform';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';
import { captureMidiEventGroupDraft, midiEventGroupEditRequest, type MidiEventGroupDraftCapture } from '../../src/renderer/variant-midi-event-group-drafts';

type MidiEventPhraseTransformRequest = Extract<common.HumanVariantRequest, { action: 'transform-midi-event-phrase' }>;
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant MIDI event phrase transformation', () => {
  let root: string, serial = 0, projectId: string, sourceId: string, sourceFile: string, laneIds: string[], clipIds: string[], selectedClipId: string, selectedEventIds: string[], eventKind: 'control' | 'bend', transformSettings: common.HumanVariantMidiEventPhraseTransformSettings;
  const evidenceRoot = process.env.AIMUSE_VARIANT_MIDI_EVENT_PHRASE_TRANSFORM_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-15T10:00:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-midi-event-phrase-transform-')); await mkdir(root, { recursive: true });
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
  const prepared = async () => { validateProjectIntegrity(main()); return (await projects.createBranch(projectId, 'MIDI event phrase transformation proposal', HUMAN_ACTOR)).variantId; };
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function snapshotContext(p: AIMuseProject) { return AIMuseProjectSchema.pick({ id:true, createdAt:true, tracks:true, clips:true, takeLanes:true, compSegments:true }).strict().parse({id:p.id,createdAt:p.createdAt,tracks:p.tracks,clips:p.clips,takeLanes:p.takeLanes,compSegments:p.compSegments}); }
  async function request(id:string):Promise<MidiEventPhraseTransformRequest> {
    const comparison=await compare(id),context=snapshotContext((await projects.getBranch(id))!);
    return {action:'transform-midi-event-phrase',...frame(id),expectedComparison:comparison.comparisonCapture,expectedMidiEventPhraseTransform:context,expectedTrack:structuredClone(context.tracks[sourceId]),expectedClip:AIMuseProjectSchema.shape.clips.valueType.options[1].parse(context.clips[selectedClipId]),eventKind,eventIds:[...selectedEventIds],...transformSettings};
  }
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){return (review:model.VariantReview|undefined,project:AIMuseProject,variant:AIMuseProject['variants'][string]|undefined,track:string,clip:string,kind:common.HumanVariantMidiEventPhraseTransformKind,ids:string[])=>captureMidiEventGroupDraft('transform-midi-event-phrase',review,project,variant,track,clip,kind,ids);}
  function producerFunction(){return(capture:MidiEventGroupDraftCapture,project:AIMuseProject,variant:AIMuseProject['variants'][string]|undefined,settings:common.HumanVariantMidiEventPhraseTransformSettings)=>midiEventGroupEditRequest('transform-midi-event-phrase',capture,project,variant,[settings]);}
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
    selectedEventIds=clip.controlOrder.slice(0,2);transformSettings={startTick:960,timeScale:2,valueScale:0.5,valueCenter:0};
  }

  function mainDraft(){return{startTick:String(transformSettings.startTick),timeScale:String(transformSettings.timeScale),valueScale:String(transformSettings.valueScale),valueCenter:String(transformSettings.valueCenter)};}
  function expectTransformed(before:AIMuseProject,after:AIMuseProject) {
    const original=before.clips[selectedClipId]as MidiClip,clip=after.clips[selectedClipId]as MidiClip,source=captureMidiEventTransform(original,eventKind,selectedEventIds),transformed=transformMidiEvents(source,mainDraft()),changedIds=transformed.operations.map(op=>{if(op.kind!=='midi.control.update'&&op.kind!=='midi.pitch-bend.update')throw new Error('Expected actual Main event update');return op.eventId;}),changed=new Set(changedIds),time=new Date().toISOString();
    expect(changedIds.length).toBeGreaterThan(0);const values=Object.fromEntries(transformed.events.map(event=>[event.id,changed.has(event.id)?{...eventsOf(original)[event.id],tick:event.tick,value:event.value,revision:eventsOf(original)[event.id].revision+1,updatedAt:time,updatedBy:HUMAN_ACTOR.id}:eventsOf(original)[event.id]])),content=eventKind==='control'?{controls:{...original.controls,...values}}:{pitchBends:{...original.pitchBends,...values}};
    expect(clip).toEqual({...original,...content,revision:original.revision+changedIds.length,updatedAt:time,updatedBy:HUMAN_ACTOR.id});expect(after.tracks).toEqual(before.tracks);expect(after.takeLanes).toEqual(before.takeLanes);expect(after.trackOrder).toEqual(before.trackOrder);
    for(const[id,row]of Object.entries(before.clips))if(id!==selectedClipId)expect(after.clips[id]).toEqual(row);
    for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);
    return{original,clip,events:source.events.map(event=>eventsOf(clip)[event.id]),sourceEvents:source.events,changedIds,operations:transformed.operations};
  }
  it("preserves recorded control order identities channels controllers with independently derived timing and values", async () => {
    chooseKind("control");selectedEventIds.reverse();const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransformed(before,(await projects.getBranch(id))!);expect(parts.events.map(event=>event.tick)).toEqual([960,1248]);expect(parts.events.map(event=>event.value)).toEqual([0.30617283945,0.367283945]);expect(parts.events.map(event=>event.channel)).toEqual([3,12]);expect(parts.events.map(event=>event.id)).toEqual([...selectedEventIds].reverse());expect(parts.events.map(event=>(event as MidiClip['controls'][string]).controller)).toEqual([74,127]);expect(parts.clip.noteOrder).toEqual(parts.original.noteOrder);expect(parts.clip.notes).toEqual(parts.original.notes);expect(orderOf(parts.clip)).toEqual(orderOf(parts.original));
  });

  it("rounds scaled control distances once from the first recorded tick", async () => {
    chooseKind("control");changeStoredMain(p=>{eventsOf(p.clips[selectedClipId]as MidiClip)[selectedEventIds[1]].tick=32;});transformSettings={startTick:111,timeScale:0.5,valueScale:1,valueCenter:0};const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransformed(before,(await projects.getBranch(id))!);expect(parts.events.map(event=>event.tick)).toEqual([111,113]);
  });

  it("keeps control source precedence when time compression produces equal ticks", async () => {
    chooseKind("control");transformSettings={startTick:123,timeScale:0.001,valueScale:1,valueCenter:0};const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransformed(before,(await projects.getBranch(id))!);expect(parts.events.map(event=>event.tick)).toEqual([123,123]);expect(orderOf(parts.clip)).toEqual(orderOf(parts.original));
  });

  it("flattens control values around an authored center without changing identities", async () => {
    chooseKind("control");transformSettings.valueScale=0;transformSettings.valueCenter=63.5;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransformed(before,(await projects.getBranch(id))!);expect(parts.events.map(event=>event.value)).toEqual([0.5,0.5]);
  });

  it("inverts control values with a negative multiplier around authored center", async () => {
    chooseKind("control");transformSettings.valueScale=-1;transformSettings.valueCenter=63.5;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransformed(before,(await projects.getBranch(id))!);expect(parts.events.map(event=>event.value)).toEqual(parts.sourceEvents.map(event=>1-event.value));
  });

  it("rejects the whole control transformation when one scaled value exceeds bounds", async () => {
    chooseKind("control");transformSettings.valueScale=2;const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,selectedEventIds);expect(()=>producerFunction()(capture,h.project,h.variant,transformSettings)).toThrow();
  });

  it("preserves exact tiny control values when value multiplier is exactly one", async () => {
    chooseKind("control");changeStoredMain(p=>{eventsOf(p.clips[selectedClipId]as MidiClip)[selectedEventIds[0]].value=Number.MIN_VALUE;});transformSettings.valueScale=1;transformSettings.valueCenter=127;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransformed(before,(await projects.getBranch(id))!);expect(parts.events[0].value).toBe(Number.MIN_VALUE);
  });

  it("withholds unchanged control settings without snapshot history or dispatch", async () => {
    chooseKind("control");transformSettings={startTick:29,timeScale:1,valueScale:1,valueCenter:127};const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,selectedEventIds),preview=common.humanVariantMidiEventPhraseTransformPreview(capture.clip,eventKind,selectedEventIds,transformSettings);expect(preview.changedCount).toBe(0);expect(()=>producerFunction()(capture,h.project,h.variant,transformSettings)).toThrow('unchanged');await refuse(value,id);
  });

  it("accepts exactly512 control updates with unchanged map size and recorded IDs", async () => {
    chooseKind("control");changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,base=eventsOf(clip)[selectedEventIds[0]];for(let i=0;i<512;i++){const event={...structuredClone(base),id:'transform_event_'+i,tick:i*2+1,value:i/512,channel:i%16};if(eventKind==='control'){clip.controls[event.id]={...event,controller:i%128};clip.controlOrder.push(event.id);}else{clip.pitchBends[event.id]=event;clip.pitchBendOrder.push(event.id);}}selectedEventIds=Array.from({length:512},(_,i)=>'transform_event_'+i).reverse();});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransformed(before,(await projects.getBranch(id))!);expect(parts.changedIds).toHaveLength(512);expect(parts.events[0].tick).toBe(960);expect(parts.events[511].tick).toBe(3004);expect(Object.keys(eventsOf(parts.clip))).toHaveLength(Object.keys(eventsOf(parts.original)).length);
  });

  it("accepts maximum safe last transformed control tick", async () => {
    chooseKind("control");transformSettings={startTick:Number.MAX_SAFE_INTEGER-144,timeScale:1,valueScale:1,valueCenter:0};const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransformed(before,(await projects.getBranch(id))!);expect(Math.max(...parts.events.map(event=>event.tick))).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("accepts maximum safe tick for a single control event", async () => {
    chooseKind("control");selectedEventIds=[selectedEventIds[0]];transformSettings={startTick:Number.MAX_SAFE_INTEGER,timeScale:2,valueScale:1,valueCenter:0};const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectTransformed(before,(await projects.getBranch(id))!);
  });

  it("allows zero-span control timing with a huge finite time multiplier", async () => {
    chooseKind("control");changeStoredMain(p=>{eventsOf(p.clips[selectedClipId]as MidiClip)[selectedEventIds[1]].tick=29;});transformSettings={startTick:100,timeScale:Number.MAX_VALUE,valueScale:1,valueCenter:0};const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransformed(before,(await projects.getBranch(id))!);expect(parts.events.map(event=>event.tick)).toEqual([100,100]);
  });

  it("stores transformed control events beyond loop range without extending clip", async () => {
    chooseKind("control");changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.loopEnabled=true;clip.loopLengthTicks=480;});transformSettings.startTick=2400;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectTransformed(before,(await projects.getBranch(id))!);
  });

  it("supports control transformation in empty-note one-tick long-name clips", async () => {
    chooseKind("control");changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes={};clip.noteOrder=[];clip.durationTicks=1;clip.name='界'.repeat(200);});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectTransformed(before,(await projects.getBranch(id))!);
  });

  it("preserves control own-map metadata-shaped keys during updates", async () => {
    chooseKind("control");changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,data=eventsOf(clip),order=orderOf(clip);for(const[index,id]of selectedEventIds.entries()){const key=index?'updatedAt':'revision';data[key]={...data[id],id:key};delete data[id];order[order.indexOf(id)]=key;}selectedEventIds=['updatedAt','revision'];});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectTransformed(before,(await projects.getBranch(id))!);
  });

  it("preserves recorded bend order identities channels controllers with independently derived timing and values", async () => {
    chooseKind("bend");selectedEventIds.reverse();const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransformed(before,(await projects.getBranch(id))!);expect(parts.events.map(event=>event.tick)).toEqual([960,1244]);expect(parts.events.map(event=>event.value)).toEqual([-0.15617283945,0.367283945]);expect(parts.events.map(event=>event.channel)).toEqual([3,12]);expect(parts.events.map(event=>event.id)).toEqual([...selectedEventIds].reverse());expect(parts.clip.noteOrder).toEqual(parts.original.noteOrder);expect(parts.clip.notes).toEqual(parts.original.notes);expect(orderOf(parts.clip)).toEqual(orderOf(parts.original));
  });

  it("rounds scaled bend distances once from the first recorded tick", async () => {
    chooseKind("bend");changeStoredMain(p=>{eventsOf(p.clips[selectedClipId]as MidiClip)[selectedEventIds[1]].tick=34;});transformSettings={startTick:111,timeScale:0.5,valueScale:1,valueCenter:0};const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransformed(before,(await projects.getBranch(id))!);expect(parts.events.map(event=>event.tick)).toEqual([111,113]);
  });

  it("keeps bend source precedence when time compression produces equal ticks", async () => {
    chooseKind("bend");transformSettings={startTick:123,timeScale:0.001,valueScale:1,valueCenter:0};const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransformed(before,(await projects.getBranch(id))!);expect(parts.events.map(event=>event.tick)).toEqual([123,123]);expect(orderOf(parts.clip)).toEqual(orderOf(parts.original));
  });

  it("flattens bend values around an authored center without changing identities", async () => {
    chooseKind("bend");transformSettings.valueScale=0;transformSettings.valueCenter=-0.25;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransformed(before,(await projects.getBranch(id))!);expect(parts.events.map(event=>event.value)).toEqual([-0.25,-0.25]);
  });

  it("inverts bend values with a negative multiplier around authored center", async () => {
    chooseKind("bend");transformSettings.valueScale=-1;transformSettings.valueCenter=0;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransformed(before,(await projects.getBranch(id))!);expect(parts.events.map(event=>event.value)).toEqual(parts.sourceEvents.map(event=>-event.value));
  });

  it("rejects the whole bend transformation when one scaled value exceeds bounds", async () => {
    chooseKind("bend");transformSettings.valueScale=2;const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,selectedEventIds);expect(()=>producerFunction()(capture,h.project,h.variant,transformSettings)).toThrow();
  });

  it("preserves exact tiny bend values when value multiplier is exactly one", async () => {
    chooseKind("bend");changeStoredMain(p=>{eventsOf(p.clips[selectedClipId]as MidiClip)[selectedEventIds[0]].value=Number.MIN_VALUE;});transformSettings.valueScale=1;transformSettings.valueCenter=1;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransformed(before,(await projects.getBranch(id))!);expect(parts.events[0].value).toBe(Number.MIN_VALUE);
  });

  it("withholds unchanged bend settings without snapshot history or dispatch", async () => {
    chooseKind("bend");transformSettings={startTick:31,timeScale:1,valueScale:1,valueCenter:1};const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,selectedEventIds),preview=common.humanVariantMidiEventPhraseTransformPreview(capture.clip,eventKind,selectedEventIds,transformSettings);expect(preview.changedCount).toBe(0);expect(()=>producerFunction()(capture,h.project,h.variant,transformSettings)).toThrow('unchanged');await refuse(value,id);
  });

  it("accepts exactly512 bend updates with unchanged map size and recorded IDs", async () => {
    chooseKind("bend");changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,base=eventsOf(clip)[selectedEventIds[0]];for(let i=0;i<512;i++){const event={...structuredClone(base),id:'transform_event_'+i,tick:i*2+1,value:i/256-1,channel:i%16};if(eventKind==='control'){clip.controls[event.id]={...event,controller:i%128};clip.controlOrder.push(event.id);}else{clip.pitchBends[event.id]=event;clip.pitchBendOrder.push(event.id);}}selectedEventIds=Array.from({length:512},(_,i)=>'transform_event_'+i).reverse();});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransformed(before,(await projects.getBranch(id))!);expect(parts.changedIds).toHaveLength(512);expect(parts.events[0].tick).toBe(960);expect(parts.events[511].tick).toBe(3004);expect(Object.keys(eventsOf(parts.clip))).toHaveLength(Object.keys(eventsOf(parts.original)).length);
  });

  it("accepts maximum safe last transformed bend tick", async () => {
    chooseKind("bend");transformSettings={startTick:Number.MAX_SAFE_INTEGER-142,timeScale:1,valueScale:1,valueCenter:0};const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransformed(before,(await projects.getBranch(id))!);expect(Math.max(...parts.events.map(event=>event.tick))).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("accepts maximum safe tick for a single bend event", async () => {
    chooseKind("bend");selectedEventIds=[selectedEventIds[0]];transformSettings={startTick:Number.MAX_SAFE_INTEGER,timeScale:2,valueScale:1,valueCenter:0};const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectTransformed(before,(await projects.getBranch(id))!);
  });

  it("allows zero-span bend timing with a huge finite time multiplier", async () => {
    chooseKind("bend");changeStoredMain(p=>{eventsOf(p.clips[selectedClipId]as MidiClip)[selectedEventIds[1]].tick=31;});transformSettings={startTick:100,timeScale:Number.MAX_VALUE,valueScale:1,valueCenter:0};const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransformed(before,(await projects.getBranch(id))!);expect(parts.events.map(event=>event.tick)).toEqual([100,100]);
  });

  it("stores transformed bend events beyond loop range without extending clip", async () => {
    chooseKind("bend");changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.loopEnabled=true;clip.loopLengthTicks=480;});transformSettings.startTick=2400;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectTransformed(before,(await projects.getBranch(id))!);
  });

  it("supports bend transformation in empty-note one-tick long-name clips", async () => {
    chooseKind("bend");changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.notes={};clip.noteOrder=[];clip.durationTicks=1;clip.name='界'.repeat(200);});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectTransformed(before,(await projects.getBranch(id))!);
  });

  it("preserves bend own-map metadata-shaped keys during updates", async () => {
    chooseKind("bend");changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip,data=eventsOf(clip),order=orderOf(clip);for(const[index,id]of selectedEventIds.entries()){const key=index?'updatedAt':'revision';data[key]={...data[id],id:key};delete data[id];order[order.indexOf(id)]=key;}selectedEventIds=['updatedAt','revision'];});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectTransformed(before,(await projects.getBranch(id))!);
  });

  it("consumes only changed control revisions and preserves an unchanged maximum-revision peer", async () => {
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;clip.controls[selectedEventIds[0]].value=0.5;clip.controls[selectedEventIds[0]].revision=Number.MAX_SAFE_INTEGER;clip.revision=Number.MAX_SAFE_INTEGER-1;});transformSettings={startTick:29,timeScale:1,valueScale:0.5,valueCenter:63.5};const id=await prepared(),before=(await projects.getBranch(id))!,spy=vi.spyOn(projects as unknown as {applyBranchUnlocked(...args:unknown[]):Promise<unknown>},'applyBranchUnlocked');expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const parts=expectTransformed(before,(await projects.getBranch(id))!);expect(parts.changedIds).toEqual([selectedEventIds[1]]);expect(parts.clip.revision).toBe(Number.MAX_SAFE_INTEGER);expect(parts.clip.controls[selectedEventIds[0]]).toEqual(parts.original.controls[selectedEventIds[0]]);const tx=spy.mock.calls[0][1]as ProjectTransaction;expect(tx.operations).toHaveLength(1);const operation=tx.operations[0];expect(operation.kind).toBe('midi.control.update');if(operation.kind!=='midi.control.update')throw new Error('Expected changed control update');expect(operation.expectedRevision).toBe(Number.MAX_SAFE_INTEGER-1);
  });

  it("refuses changed-event revision overflow before any transform preparation", async () => {
    changeStoredMain(p=>{eventsOf(p.clips[selectedClipId]as MidiClip)[selectedEventIds[0]].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared();await refuse(await request(id),id);
  });

  it("refuses dynamic clip revision overflow for two changed events", async () => {
    changeStoredMain(p=>{p.clips[selectedClipId].revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,selectedEventIds);expect(()=>producerFunction()(capture,h.project,h.variant,transformSettings)).toThrow();await refuse(await request(id),id);
  });

  it("allows a huge finite value multiplier when every source lies at the authored center", async () => {
    changeStoredMain(p=>{const clip=p.clips[selectedClipId]as MidiClip;for(const id of selectedEventIds)clip.controls[id].value=0.5;});transformSettings.valueScale=Number.MAX_VALUE;transformSettings.valueCenter=63.5;const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectTransformed(before,(await projects.getBranch(id))!);
  });

  it("supports unlaned MIDI owner without changing take or comp originals", async () => {
    changeStoredMain(p=>{p.tracks[sourceId].kind='midi';delete p.clips[selectedClipId].takeLaneId;p.takeLanes[laneIds[0]].clipIds=[];});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectTransformed(before,(await projects.getBranch(id))!);
  });

  it("exposes control musical preview linked only to existing source IDs", async () => {
    chooseKind("control");const clip=main().clips[selectedClipId]as MidiClip,before=structuredClone(clip),preview=common.humanVariantMidiEventPhraseTransformPreview(clip,eventKind,[...selectedEventIds].reverse(),transformSettings);expect(preview.sourceEventIds).toEqual(selectedEventIds);expect(preview.changedEventIds).toEqual(selectedEventIds);expect(preview.changedCount).toBe(2);expect(preview.settings).toEqual(transformSettings);expect(preview.destinationLastTick).toBe(1248);expect(preview.proposedEvents.map(event=>Object.keys(event).sort())).toEqual(Array.from({length:2},()=>['controller','sourceEventId','tick','value','channel'].sort()));expect(clip).toEqual(before);
  });

  it("refuses control below-zero value center without any partial update", async () => {
    chooseKind("control");transformSettings.valueCenter=-0.01;const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);
  });

  it("refuses control above127 value center without any partial update", async () => {
    chooseKind("control");transformSettings.valueCenter=127.01;const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);
  });

  it("exposes bend musical preview linked only to existing source IDs", async () => {
    chooseKind("bend");const clip=main().clips[selectedClipId]as MidiClip,before=structuredClone(clip),preview=common.humanVariantMidiEventPhraseTransformPreview(clip,eventKind,[...selectedEventIds].reverse(),transformSettings);expect(preview.sourceEventIds).toEqual(selectedEventIds);expect(preview.changedEventIds).toEqual(selectedEventIds);expect(preview.changedCount).toBe(2);expect(preview.settings).toEqual(transformSettings);expect(preview.destinationLastTick).toBe(1244);expect(preview.proposedEvents.map(event=>Object.keys(event).sort())).toEqual(Array.from({length:2},()=>['sourceEventId','tick','value','channel'].sort()));expect(clip).toEqual(before);
  });

  it("refuses bend belowminusone value center without any partial update", async () => {
    chooseKind("bend");transformSettings.valueCenter=-1.01;const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);
  });

  it("refuses bend aboveone value center without any partial update", async () => {
    chooseKind("bend");transformSettings.valueCenter=1.01;const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);
  });

  it("refuses scaled timing overflow before any event transaction", async () => {
    transformSettings={...transformSettings,timeScale:Number.MAX_VALUE};const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);
  });

  it("refuses rounded timing end overflow before any event transaction", async () => {
    transformSettings={...transformSettings,startTick:Number.MAX_SAFE_INTEGER,timeScale:1};const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);
  });

  it("refuses nonfinite derived value before any event transaction", async () => {
    transformSettings={...transformSettings,valueScale:Number.MAX_VALUE};const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);
  });

  it("producer refuses settings extras without silently dropping authority", async () => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,selectedEventIds);expect(()=>producerFunction()(capture,h.project,h.variant,{...transformSettings,actor:'forged'}as common.HumanVariantMidiEventPhraseTransformSettings)).toThrow();
  });

  it("withholds control source map identity", async () => {
    chooseKind("control");const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiEventPhraseTransform;eventsOf(clip)[selectedEventIds[0]].id='wrong-event';context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiEventPhraseTransformEligible(context,value.expectedTrack,clip,eventKind,value.eventIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiEventPhraseTransformContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,value.eventIds)).toThrow();await refuse(value,id);
  });

  it("withholds control source unsafe tick", async () => {
    chooseKind("control");const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiEventPhraseTransform;eventsOf(clip)[selectedEventIds[0]].tick=Number.MAX_SAFE_INTEGER+1;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiEventPhraseTransformEligible(context,value.expectedTrack,clip,eventKind,value.eventIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiEventPhraseTransformContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,value.eventIds)).toThrow();await refuse(value,id);
  });

  it("withholds control source fractional tick", async () => {
    chooseKind("control");const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiEventPhraseTransform;eventsOf(clip)[selectedEventIds[0]].tick=0.5;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiEventPhraseTransformEligible(context,value.expectedTrack,clip,eventKind,value.eventIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiEventPhraseTransformContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,value.eventIds)).toThrow();await refuse(value,id);
  });

  it("withholds control source foreign kind ID", async () => {
    chooseKind("control");const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiEventPhraseTransform;value.eventIds=[clip.pitchBendOrder[0]];context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiEventPhraseTransformEligible(context,value.expectedTrack,clip,eventKind,value.eventIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiEventPhraseTransformContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,value.eventIds)).toThrow();await refuse(value,id);
  });

  it("withholds bend source map identity", async () => {
    chooseKind("bend");const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiEventPhraseTransform;eventsOf(clip)[selectedEventIds[0]].id='wrong-event';context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiEventPhraseTransformEligible(context,value.expectedTrack,clip,eventKind,value.eventIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiEventPhraseTransformContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,value.eventIds)).toThrow();await refuse(value,id);
  });

  it("withholds bend source unsafe tick", async () => {
    chooseKind("bend");const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiEventPhraseTransform;eventsOf(clip)[selectedEventIds[0]].tick=Number.MAX_SAFE_INTEGER+1;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiEventPhraseTransformEligible(context,value.expectedTrack,clip,eventKind,value.eventIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiEventPhraseTransformContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,value.eventIds)).toThrow();await refuse(value,id);
  });

  it("withholds bend source fractional tick", async () => {
    chooseKind("bend");const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiEventPhraseTransform;eventsOf(clip)[selectedEventIds[0]].tick=0.5;context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiEventPhraseTransformEligible(context,value.expectedTrack,clip,eventKind,value.eventIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiEventPhraseTransformContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,value.eventIds)).toThrow();await refuse(value,id);
  });

  it("withholds bend source foreign kind ID", async () => {
    chooseKind("bend");const id=await prepared(),value=await request(id),clip=value.expectedClip,context=value.expectedMidiEventPhraseTransform;value.eventIds=[clip.controlOrder[0]];context.clips[selectedClipId]=structuredClone(clip);expect(common.isHumanVariantMidiEventPhraseTransformEligible(context,value.expectedTrack,clip,eventKind,value.eventIds)).toBe(false);const h=await local(id);h.review.comparison.variantMidiEventPhraseTransformContext=context;expect(()=>captureFunction()(h.review,h.project,h.variant,sourceId,selectedClipId,eventKind,value.eventIds)).toThrow();await refuse(value,id);
  });

});
