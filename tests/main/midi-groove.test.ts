import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as core from '@aimuse/core';
import type { AIMuseProject, MidiClip, ProjectOperation, ProjectTransaction, Actor } from '@aimuse/core';
import { ProjectService } from '../../src/main/project-service';
import { OPERATION_SCHEMAS, COMPOSITION_RULES } from '../../src/main/composition-help';

type GrooveInput={scope:'selected'|'all';noteIds?:string[];gridTicks:number;grooveOffsetsTicks:number[];strength:number};
describe('canonical explicit MIDI Groove timing pattern',()=>{
 let projects:ProjectService,state:{projects:Map<string,AIMuseProject>;operationIds:Map<string,Map<string,number>>;changes:Map<string,unknown[]>;activeProjectId?:string};
 let projectId:string,clipId:string,root:string,sourceFile:string,serial=0,txSerial=0,coreResult:AIMuseProject|undefined,initial:AIMuseProject;
 let selectedIds:string[],authored:GrooveInput,files:string[];
 let audio:{start:ReturnType<typeof vi.fn>;prepareProject:ReturnType<typeof vi.fn>;commitPreparedProject:ReturnType<typeof vi.fn>;abortPreparedProject:ReturnType<typeof vi.fn>};
 let journal:{appendTransaction:ReturnType<typeof vi.fn>;appendSnapshot:ReturnType<typeof vi.fn>};
 const evidenceRoot=process.env.AIMUSE_MIDI_GROOVE_EVIDENCE_DIR,labels:{index:number;title:string;root:string}[]=[];
 const metadata=(id:string)=>({id,revision:0,createdAt:core.nowIso(),updatedAt:core.nowIso(),createdBy:'recorded-creator',updatedBy:'recorded-editor'});
 beforeEach(async()=>{
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-10-20T11:30:00.000Z'));
  root=evidenceRoot?join(evidenceRoot,'case-'+serial++):await mkdtemp(join(tmpdir(),'aimuse-midi-groove-'));await mkdir(root,{recursive:true});files=[];coreResult=undefined;
  sourceFile=join(root,'retained-input.bin');await writeFile(sourceFile,Uint8Array.from([0,1,2,255]));files.push(sourceFile);
  const engine=Object.assign(new EventEmitter(),{snapshot:vi.fn(()=>({playing:false,playheadTick:0})),start:vi.fn(async()=>{throw new Error('Native start is outside this Source fixture.');}),prepareProject:vi.fn(async()=>undefined),commitPreparedProject:vi.fn(async()=>undefined),abortPreparedProject:vi.fn(async()=>undefined)});audio=engine;
  let entry=0;journal={appendTransaction:vi.fn(async(id:string,tx:ProjectTransaction)=>{const path=join(root,'journal-transaction-'+entry+++'.json');await writeFile(path,JSON.stringify({id,tx})+'\n');files.push(path);}),appendSnapshot:vi.fn(async(p:AIMuseProject)=>{const path=join(root,'journal-snapshot-'+entry+++'.json');await writeFile(path,JSON.stringify(p)+'\n');files.push(path);})};
  projects=new ProjectService({appVersion:'fixture',checkpointRoot:join(root,'checkpoints'),audio:engine,journal,trace:{append:vi.fn(async()=>undefined)}}as unknown as ConstructorParameters<typeof ProjectService>[0]);state=projects as unknown as typeof state;
  const p=core.createProject('song'),owner=Object.values(p.tracks).find(track=>track.kind==='instrument')!;p.name='Groove Source originals';p.lyrics='Literal &🙂 originals stay';p.clips={};for(const track of Object.values(p.tracks))track.clipIds=[];
  const notes=[0,240,480,250,901].map((startTick,index)=>({...metadata('groove_note_'+index),revision:index+1,startTick,durationTicks:47,pitch:60+index*2,velocity:0.8123456789,releaseVelocity:0.123456789,channel:index*3,probability:0.875}));
  clipId='groove_clip_primary';const cc={...metadata('groove_cc'),tick:241,controller:74,value:0.6123456789,channel:3},bend={...metadata('groove_bend'),tick:243,value:-0.3123456789,channel:3};
  const clip:MidiClip={...metadata(clipId),revision:7,kind:'midi',trackId:owner.id,name:'Original phrase',color:'#123456',startTick:960,durationTicks:1920,muted:false,gainDb:-3.125,fadeIn:{durationTicks:12,curve:'linear'},fadeOut:{durationTicks:24,curve:'s-curve'},loopEnabled:true,loopLengthTicks:960,notes:Object.fromEntries(notes.map(note=>[note.id,note])),noteOrder:notes.map(note=>note.id),controls:{[cc.id]:cc},controlOrder:[cc.id],pitchBends:{[bend.id]:bend},pitchBendOrder:[bend.id]};
  const peer:MidiClip={...structuredClone(clip),...metadata('groove_clip_peer'),startTick:4800,name:'Unrelated peer phrase'};p.clips[clip.id]=clip;p.clips[peer.id]=peer;owner.clipIds=[clip.id,peer.id];
  core.validateProjectIntegrity(p);projectId=p.id;initial=structuredClone(p);state.projects.set(p.id,p);state.operationIds.set(p.id,new Map());state.changes.set(p.id,[]);state.activeProjectId=p.id;
  selectedIds=['groove_note_3','groove_note_1','groove_note_0'];authored={scope:'selected',noteIds:[...selectedIds],gridTicks:240,grooveOffsetsTicks:[0,40],strength:1};
 });
 afterEach(async()=>{
  try{expect(audio.start).not.toHaveBeenCalled();for(const[name,value]of[['project-initial',initial],['project-final',main()],['core-result',coreResult??null],['service-effects',{transactions:journal.appendTransaction.mock.calls,snapshots:journal.appendSnapshot.mock.calls,prepares:audio.prepareProject.mock.calls.length,commits:audio.commitPreparedProject.mock.calls.length,aborts:audio.abortPreparedProject.mock.calls.length}]]as const){const path=join(root,name+'.json');await writeFile(path,JSON.stringify(value)+'\n');files.push(path);}
   const subjects=await Promise.all([...new Set(files)].map(async path=>{const b=await readFile(path);return{path,bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};}));await writeFile(join(root,'subjects.json'),JSON.stringify({title:expect.getState().currentTestName,noNativeStart:true,subjects},null,2)+'\n');
   if(evidenceRoot){labels.push({index:labels.length,title:expect.getState().currentTestName!,root});await writeFile(join(evidenceRoot,'case-index.json'),JSON.stringify({cases:labels},null,2)+'\n');}
  }finally{vi.restoreAllMocks();vi.useRealTimers();}
 });
 const main=()=>projects.getProject(projectId)!;
 const clip=()=>main().clips[clipId]as MidiClip;
 const music=(p:AIMuseProject)=>{const c=p.clips[clipId]as MidiClip;return c.noteOrder.map(id=>{const n=c.notes[id];return{id,startTick:n.startTick,durationTicks:n.durationTicks,pitch:n.pitch,velocity:n.velocity,releaseVelocity:n.releaseVelocity,channel:n.channel,probability:n.probability};});};
 function change(edit:(p:AIMuseProject)=>void){const p=structuredClone(main());edit(p);state.projects.set(p.id,p);}
 function sourceTicks(values:number[]){change(p=>{const c=p.clips[clipId]as MidiClip,template=c.notes[c.noteOrder[0]];c.notes=Object.fromEntries(values.map((tick,index)=>{const id='groove_note_'+index;return[id,{...structuredClone(template),id,startTick:tick}];}));c.noteOrder=Object.keys(c.notes);});selectedIds=[...clip().noteOrder];authored.noteIds=[...selectedIds];}
 function previewFunction(){const fn=(core as unknown as Record<string,unknown>).previewMidiGroove;expect(typeof fn).toBe('function');return fn as typeof core.previewMidiGroove;}
 function preview(input:GrooveInput=authored,target:MidiClip=clip()){return previewFunction()(target,input);}
 const operation=(input:unknown=authored)=>({kind:'midi.semantic',clipId,action:'groove',...(input as Record<string,unknown>),expectedRevision:clip().revision})as ProjectOperation;
 function transaction(input:unknown=authored,actor:Actor=core.HUMAN_ACTOR):ProjectTransaction{return{id:'groove_tx_'+txSerial++,clientOperationId:'groove_client_'+txSerial++,projectId,actor,label:'Explicit Groove',createdAt:core.nowIso(),checkpointPolicy:'none',operations:[operation(input)]};}
 function applyCore(input:GrooveInput=authored){const before=main(),tx=transaction(input),result=core.applyProjectTransaction(before,tx,{authenticatedActor:core.HUMAN_ACTOR});coreResult=result.project;return{before,tx,...result};}
 function assertEdited(before:AIMuseProject,after:AIMuseProject,starts:Record<string,number>,actor=core.HUMAN_ACTOR,clipIncrement=1){
  for(const key of Object.keys(before)as(keyof AIMuseProject)[])if(!['revision','updatedAt','dirty','activity','clips'].includes(key))expect(after[key],key).toEqual(before[key]);
  const original=before.clips[clipId]as MidiClip,saved=after.clips[clipId]as MidiClip;expect(saved.revision).toBe(original.revision+clipIncrement);expect(saved.updatedBy).toBe(actor.id);
  for(const key of Object.keys(original)as(keyof MidiClip)[])if(!['revision','updatedAt','updatedBy','notes'].includes(key))expect(saved[key],String(key)).toEqual(original[key]);
  for(const[id,note]of Object.entries(original.notes)){const start=starts[id]??note.startTick;if(start!==note.startTick)expect(saved.notes[id]).toEqual({...note,startTick:start,revision:note.revision+1,updatedAt:core.nowIso(),updatedBy:actor.id});else expect(saved.notes[id]).toEqual(note);}
  for(const[id,c]of Object.entries(before.clips))if(id!==clipId)expect(after.clips[id]).toEqual(c);expect(Object.keys(saved.notes)).toEqual(Object.keys(original.notes));expect(saved.noteOrder).toEqual(original.noteOrder);
 }
 async function refuse(input:unknown=authored,tx=transaction(input),actor=core.HUMAN_ACTOR){const before=main(),transactions=journal.appendTransaction.mock.calls.length,snapshots=journal.appendSnapshot.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,known=[...state.operationIds.get(projectId)!];expect(await projects.apply(tx,actor)).toMatchObject({status:'conflict'});expect(main()).toEqual(before);expect(journal.appendTransaction.mock.calls).toHaveLength(transactions);expect(journal.appendSnapshot.mock.calls).toHaveLength(snapshots);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect([...state.operationIds.get(projectId)!]).toEqual(known);}
 const all=(input:GrooveInput=authored):GrooveInput=>{const rest={...input};delete rest.noteIds;return{...rest,scope:'all'};};

 it("[660 baseline] admits the distinct strictly authored Groove operation",async()=>{
  const op=operation();expect(core.projectOperationSchema('midi.semantic').safeParse(op).success).toBe(true);expect(core.validateTransaction(transaction()).operations[0]).toEqual(op);
 });

 it("[660 baseline] exposes a pure linked additive preview",async()=>{
  const before=clip(),copy=structuredClone(before),p=preview();expect(p.notes.map(row=>row.proposed.startTick)).toEqual([290,280,0]);expect(p.notes.map(row=>row.source.startTick)).toEqual([250,240,0]);expect(p.cycleTicks).toBe(480);expect(p.changedNoteIds).toEqual(['groove_note_3','groove_note_1']);expect(p.canonicalTouchedNoteCount).toBe(2);expect(p.canonicalClipRevisionIncrement).toBe(1);expect(before).toEqual(copy);p.settings.grooveOffsetsTicks[1]=99;p.resultNoteOrder.reverse();expect(authored.grooveOffsetsTicks).toEqual([0,40]);expect(clip()).toEqual(copy);
 });

 it("[660 baseline] commits through actual service with parameters persistence and ordinary Undo Redo",async()=>{
  const before=main(),tx=transaction();expect(await projects.apply(tx,core.HUMAN_ACTOR)).toMatchObject({status:'committed'});const after=main();assertEdited(before,after,{groove_note_3:290,groove_note_1:280});expect(journal.appendTransaction).toHaveBeenCalledTimes(1);const written=JSON.parse((await readFile(files.find(path=>path.endsWith('journal-transaction-0.json'))!)).toString()).tx as ProjectTransaction;expect(written.operations[0]).toEqual(tx.operations[0]);expect(core.validateTransaction(written).operations).toEqual(tx.operations);expect(core.AIMuseProjectSchema.parse(JSON.parse(JSON.stringify(after))).clips).toEqual(after.clips);expect(await projects.undo(projectId)).toMatchObject({status:'committed'});expect(music(main())).toEqual(music(before));expect((main().clips[clipId]as MidiClip).noteOrder).toEqual((before.clips[clipId]as MidiClip).noteOrder);expect(await projects.redo(projectId)).toMatchObject({status:'committed'});expect(music(main())).toEqual(music(after));
 });

 it("maps the manager example in explicit all scope without snapping off-grid starts",async()=>{
  sourceTicks([0,240,480,250]);const input=all(),p=preview(input);expect(p.notes.map(row=>row.proposed.startTick)).toEqual([0,280,480,290]);const r=applyCore(input);assertEdited(r.before,r.project,{groove_note_1:280,groove_note_3:290});
 });

 it("uses exact later-step phase at half-grid ties",async()=>{
  sourceTicks([119,120,121,359,360,361]);const p=preview();expect(p.notes.map(row=>row.patternIndex)).toEqual([0,1,1,1,0,0]);expect(p.notes.map(row=>row.proposed.startTick)).toEqual([119,160,161,399,360,361]);const r=applyCore();assertEdited(r.before,r.project,{groove_note_1:160,groove_note_2:161,groove_note_3:399});
 });

 it("uses forward half-tie rounding for positive and negative scaled offsets",async()=>{
  sourceTicks([0,60,120,180]);authored.gridTicks=120;authored.grooveOffsetsTicks=[-1,1];authored.strength=0.5;const p=preview();expect(p.notes.map(row=>row.proposed.startTick)).toEqual([0,61,121,180]);expect(Object.is(p.notes[0].appliedDeltaTicks,-0)).toBe(true);const r=applyCore();assertEdited(r.before,r.project,{groove_note_1:61,groove_note_2:121});
 });

 it("anchors pattern phase to clip zero across arrangement and caller order",async()=>{
  const p=preview(),reverse=preview({...authored,noteIds:[...selectedIds].reverse()}),different=structuredClone(clip());different.startTick=123456;expect(preview(authored,different).notes).toEqual(p.notes);expect(new Map(reverse.notes.map(row=>[row.sourceNoteId,row.proposed.startTick]))).toEqual(new Map(p.notes.map(row=>[row.sourceNoteId,row.proposed.startTick])));expect(reverse.sourceNoteIds).toEqual([...selectedIds].reverse());const r=applyCore({...authored,noteIds:[...selectedIds].reverse()});assertEdited(r.before,r.project,{groove_note_3:290,groove_note_1:280});
 });

 it("applies the same shift to simultaneous starts across pitches and channels",async()=>{
  sourceTicks([250,250,250]);change(p=>{const c=p.clips[clipId]as MidiClip;c.notes.groove_note_1.pitch=30;c.notes.groove_note_1.channel=15;c.notes.groove_note_2.velocity=0.123456789;});expect(preview().notes.map(row=>row.proposed.startTick)).toEqual([290,290,290]);const r=applyCore();assertEdited(r.before,r.project,{groove_note_0:290,groove_note_1:290,groove_note_2:290});
 });

 it("wraps the pattern index through three slots without wrapping note time",async()=>{
  sourceTicks([0,240,480,250,901]);authored.grooveOffsetsTicks=[0,40,-20];const p=preview();expect(p.cycleTicks).toBe(720);expect(p.notes.map(row=>row.proposed.startTick)).toEqual([0,280,460,290,941]);const r=applyCore();assertEdited(r.before,r.project,{groove_note_1:280,groove_note_2:460,groove_note_3:290,groove_note_4:941});
 });

 it("supports the64-step boundary and cycle wrap",async()=>{
  sourceTicks([15120,15360]);authored.grooveOffsetsTicks=Array.from({length:64},(_,i)=>i===63?17:i===0?7:0);const p=preview();expect(p.notes.map(row=>row.patternIndex)).toEqual([63,0]);expect(p.notes.map(row=>row.proposed.startTick)).toEqual([15137,15367]);const r=applyCore();assertEdited(r.before,r.project,{groove_note_0:15137,groove_note_1:15367});
 });

 it("keeps exact phase near MAX without materializing an overflowing snapped tick",async()=>{
  sourceTicks([9007199254740990]);authored.gridTicks=4;authored.grooveOffsetsTicks=[0,1];change(p=>{(p.clips[clipId]as MidiClip).notes.groove_note_0.durationTicks=1;});const p=preview();expect(p.notes[0]).toMatchObject({nearestGridStep:2251799813685248,patternIndex:0,proposedEndTick:9007199254740991});expect(p.notes[0].proposed.startTick).toBe(9007199254740990);expect(p.changedCount).toBe(0);
 });

 it("keeps odd-grid near-MAX phase exact",async()=>{
  sourceTicks([9007199254740989]);authored.gridTicks=3;authored.grooveOffsetsTicks=[0,1];change(p=>{(p.clips[clipId]as MidiClip).notes.groove_note_0.durationTicks=1;});const p=preview();expect(p.notes[0]).toMatchObject({nearestGridStep:3002399751580330,patternIndex:0});expect(p.notes[0].proposed.startTick).toBe(9007199254740989);
 });

 it("retains stored overlaps out-of-clip notes and loop length",async()=>{
  authored.grooveOffsetsTicks=[0,4000];const r=applyCore();assertEdited(r.before,r.project,{groove_note_1:4240,groove_note_3:4250});expect((r.project.clips[clipId]as MidiClip).durationTicks).toBe(1920);expect((r.project.clips[clipId]as MidiClip).loopLengthTicks).toBe(960);core.validateProjectIntegrity(r.project);
 });

 it("keeps all musical precision creation identity and unrelated records",async()=>{
  const before=main(),r=applyCore();assertEdited(before,r.project,{groove_note_1:280,groove_note_3:290});expect((r.project.clips[clipId]as MidiClip).notes.groove_note_1.velocity).toBe(0.8123456789);expect((r.project.clips[clipId]as MidiClip).controls).toEqual(clip().controls);expect((r.project.clips[clipId]as MidiClip).pitchBends).toEqual(clip().pitchBends);
 });

 it("recomputes phase on repeat and discloses accumulation and reclassification",async()=>{
  sourceTicks([240,250]);let p=main();for(const starts of[[280,290],[320,330],[360,370]]){const tx=transaction({...authored,noteIds:[...selectedIds]});(tx.operations[0]as Extract<ProjectOperation,{kind:'midi.semantic'}>).expectedRevision=(p.clips[clipId]as MidiClip).revision;p=core.applyProjectTransaction(p,tx,{authenticatedActor:core.HUMAN_ACTOR}).project;expect(music(p).map(note=>note.startTick)).toEqual(starts);}coreResult=p;expect(preview(authored,p.clips[clipId]as MidiClip).changedCount).toBe(0);
 });

 it("does not promise that negated offsets invert a reclassified pattern",async()=>{
  sourceTicks([350]);const before=main(),r=applyCore();expect(music(r.project)[0].startTick).toBe(390);expect(preview({...authored,grooveOffsetsTicks:[0,-40]},r.project.clips[clipId]as MidiClip).changedCount).toBe(0);const restored=core.applyHistoryPatches(r.project,r.inversePatches,core.HUMAN_ACTOR,'Undo Groove','undo',r.patches);expect(music(restored)).toEqual(music(before));
 });

 it("withholds whole musical no-op for zero strength",async()=>{
  const input={...authored,strength:0};const p=preview(input);expect(p.changedCount).toBe(0);expect(p.canonicalTouchedNoteCount).toBe(0);expect(p.canonicalClipRevisionIncrement).toBe(0);expect(()=>core.applyProjectTransaction(main(),transaction(input))).toThrow(/unchanged/);await refuse(input);expect(await projects.undo(projectId)).toMatchObject({status:'conflict'});
 });

 it("withholds whole musical no-op for all zero offsets",async()=>{
  const input={...authored,grooveOffsetsTicks:[0,0]};const p=preview(input);expect(p.changedCount).toBe(0);expect(p.canonicalTouchedNoteCount).toBe(0);expect(p.canonicalClipRevisionIncrement).toBe(0);expect(()=>core.applyProjectTransaction(main(),transaction(input))).toThrow(/unchanged/);await refuse(input);expect(await projects.undo(projectId)).toMatchObject({status:'conflict'});
 });

 it("withholds whole musical no-op for unused offset slots",async()=>{
  const input={...authored,noteIds:['groove_note_0','groove_note_2']};const p=preview(input);expect(p.changedCount).toBe(0);expect(p.canonicalTouchedNoteCount).toBe(0);expect(p.canonicalClipRevisionIncrement).toBe(0);expect(()=>core.applyProjectTransaction(main(),transaction(input))).toThrow(/unchanged/);await refuse(input);expect(await projects.undo(projectId)).toMatchObject({status:'conflict'});
 });

 it("withholds whole musical no-op for rounding every offset to zero",async()=>{
  const input={...authored,grooveOffsetsTicks:[0,1],strength:0.1};const p=preview(input);expect(p.changedCount).toBe(0);expect(p.canonicalTouchedNoteCount).toBe(0);expect(p.canonicalClipRevisionIncrement).toBe(0);expect(()=>core.applyProjectTransaction(main(),transaction(input))).toThrow(/unchanged/);await refuse(input);expect(await projects.undo(projectId)).toMatchObject({status:'conflict'});
 });

 it("accepts read-only MAX metadata for a whole no-op",async()=>{
  change(p=>{const c=p.clips[clipId]as MidiClip;p.revision=Number.MAX_SAFE_INTEGER;c.revision=Number.MAX_SAFE_INTEGER;for(const n of Object.values(c.notes))n.revision=Number.MAX_SAFE_INTEGER;});expect(preview({...authored,strength:0}).canonicalTouchedNoteCount).toBe(0);await refuse({...authored,strength:0});
 });

 it("allows empty explicit all scope as a pure no-op and refuses history",async()=>{
  sourceTicks([]);const input=all(),p=preview(input);expect(p.notes).toEqual([]);expect(p.changedCount).toBe(0);await refuse(input);
 });

 it("uses only changed-note budgets while preserving unchanged selected MAX metadata",async()=>{
  change(p=>{const c=p.clips[clipId]as MidiClip;c.notes.groove_note_0.revision=Number.MAX_SAFE_INTEGER;c.notes.groove_note_2.revision=Number.MAX_SAFE_INTEGER;});const r=applyCore(all());assertEdited(r.before,r.project,{groove_note_1:280,groove_note_3:290});
 });

 it("consumes the final safe changed note clip and project revision step",async()=>{
  change(p=>{const c=p.clips[clipId]as MidiClip;p.revision=Number.MAX_SAFE_INTEGER-1;c.revision=Number.MAX_SAFE_INTEGER-1;c.notes.groove_note_1.revision=Number.MAX_SAFE_INTEGER-1;c.notes.groove_note_3.revision=Number.MAX_SAFE_INTEGER-1;});const r=applyCore();assertEdited(r.before,r.project,{groove_note_1:280,groove_note_3:290});expect(r.project.revision).toBe(Number.MAX_SAFE_INTEGER);
 });

 it("atomically refuses changed note revision with no service effects",async()=>{
  change(p=>{(p.clips[clipId]as MidiClip).notes.groove_note_1.revision=Number.MAX_SAFE_INTEGER;});const before=main();expect(()=>core.applyProjectTransaction(before,transaction())).toThrow();expect(main()).toEqual(before);await refuse();
 });

 it("atomically refuses clip revision with no service effects",async()=>{
  change(p=>{p.clips[clipId].revision=Number.MAX_SAFE_INTEGER;});const before=main();expect(()=>core.applyProjectTransaction(before,transaction())).toThrow();expect(main()).toEqual(before);await refuse();
 });

 it("atomically refuses project revision with no service effects",async()=>{
  change(p=>{p.revision=Number.MAX_SAFE_INTEGER;});const before=main();expect(()=>core.applyProjectTransaction(before,transaction())).toThrow();expect(main()).toEqual(before);await refuse();
 });

 it("atomically refuses negative result start with no service effects",async()=>{
  change(p=>{(p.clips[clipId]as MidiClip).notes.groove_note_1.startTick=1;});authored.grooveOffsetsTicks=[-10,-10];const before=main();expect(()=>core.applyProjectTransaction(before,transaction())).toThrow();expect(main()).toEqual(before);await refuse();
 });

 it("atomically refuses unsafe source note end with no service effects",async()=>{
  change(p=>{(p.clips[clipId]as MidiClip).notes.groove_note_1.startTick=Number.MAX_SAFE_INTEGER;});const before=main();expect(()=>core.applyProjectTransaction(before,transaction())).toThrow();expect(main()).toEqual(before);await refuse();
 });

 it("atomically refuses unsafe result note end with no service effects",async()=>{
  change(p=>{(p.clips[clipId]as MidiClip).notes.groove_note_1.startTick=Number.MAX_SAFE_INTEGER-47;});authored.grooveOffsetsTicks=[40,40];const before=main();expect(()=>core.applyProjectTransaction(before,transaction())).toThrow();expect(main()).toEqual(before);await refuse();
 });

 it("rolls back preceding batch edits when a later Groove result is unsafe",async()=>{
  authored.grooveOffsetsTicks=[-1000,-1000];const tx=transaction();tx.operations.unshift({kind:'project.rename',name:'Must not survive'});await refuse(authored,tx);expect(main().name).toBe('Groove Source originals');
 });

 it("validates every selected result before applying the first changed note",async()=>{
  authored.grooveOffsetsTicks=[-1,40];authored.noteIds=['groove_note_1','groove_note_0'];const before=main();expect(()=>core.applyProjectTransaction(before,transaction())).toThrow();expect(main()).toEqual(before);await refuse();
 });

 it("requires separately authored missing scope",async()=>{
  const bad:Partial<GrooveInput>={...authored};delete bad.scope;expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);await refuse(bad);
 });

 it("requires separately authored missing grid",async()=>{
  const bad:Partial<GrooveInput>={...authored};delete bad.gridTicks;expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);await refuse(bad);
 });

 it("requires separately authored missing offsets",async()=>{
  const bad:Partial<GrooveInput>={...authored};delete bad.grooveOffsetsTicks;expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);await refuse(bad);
 });

 it("requires separately authored missing strength",async()=>{
  const bad:Partial<GrooveInput>={...authored};delete bad.strength;expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);await refuse(bad);
 });

 it("strictly refuses zero grid",async()=>{
  const bad={...authored,gridTicks:0};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as GrooveInput)).toThrow();await refuse(bad);
 });

 it("strictly refuses fractional grid",async()=>{
  const bad={...authored,gridTicks:1.5};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as GrooveInput)).toThrow();await refuse(bad);
 });

 it("strictly refuses unsafe grid",async()=>{
  const bad={...authored,gridTicks:Number.MAX_SAFE_INTEGER+1};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as GrooveInput)).toThrow();await refuse(bad);
 });

 it("strictly refuses unsafe derived cycle",async()=>{
  const bad={...authored,gridTicks:4503599627370496};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as GrooveInput)).toThrow();await refuse(bad);
 });

 it("strictly refuses one offset",async()=>{
  const bad={...authored,grooveOffsetsTicks:[1]};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as GrooveInput)).toThrow();await refuse(bad);
 });

 it("strictly refuses 65 offsets",async()=>{
  const bad={...authored,grooveOffsetsTicks:Array(65).fill(0)};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as GrooveInput)).toThrow();await refuse(bad);
 });

 it("strictly refuses fractional offset",async()=>{
  const bad={...authored,grooveOffsetsTicks:[0,0.5]};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as GrooveInput)).toThrow();await refuse(bad);
 });

 it("strictly refuses unsafe offset",async()=>{
  const bad={...authored,grooveOffsetsTicks:[0,Number.MAX_SAFE_INTEGER+1]};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as GrooveInput)).toThrow();await refuse(bad);
 });

 it("strictly refuses nonfinite offset",async()=>{
  const bad={...authored,grooveOffsetsTicks:[0,NaN]};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as GrooveInput)).toThrow();await refuse(bad);
 });

 it("strictly refuses negative strength",async()=>{
  const bad={...authored,strength:-0.1};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as GrooveInput)).toThrow();await refuse(bad);
 });

 it("strictly refuses excess strength",async()=>{
  const bad={...authored,strength:1.1};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as GrooveInput)).toThrow();await refuse(bad);
 });

 it("strictly refuses nonfinite strength",async()=>{
  const bad={...authored,strength:Infinity};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as GrooveInput)).toThrow();await refuse(bad);
 });

 it("strictly refuses coerced numeric parameters",async()=>{
  const bad={...authored,gridTicks:'240'};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as unknown as GrooveInput)).toThrow();await refuse(bad);
 });

 it("strictly refuses independent cycle override",async()=>{
  const bad={...authored,cycleTicks:480};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as GrooveInput)).toThrow();await refuse(bad);
 });

 it("strictly refuses legacy transform parameter",async()=>{
  const bad={...authored,semitones:12};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as GrooveInput)).toThrow();await refuse(bad);
 });

 it("strictly refuses unrecognized scope",async()=>{
  const bad={...authored,scope:'focused'};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as GrooveInput)).toThrow();await refuse(bad);
 });

 it("strictly refuses selected scope without IDs",async()=>{
  const bad={...authored,noteIds:undefined};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as GrooveInput)).toThrow();await refuse(bad);
 });

 it("strictly refuses empty selected IDs",async()=>{
  const bad={...authored,noteIds:[]};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as GrooveInput)).toThrow();await refuse(bad);
 });

 it("strictly refuses repeated selected IDs",async()=>{
  const bad={...authored,noteIds:['groove_note_1','groove_note_1']};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as GrooveInput)).toThrow();await refuse(bad);
 });

 it("strictly refuses all scope with a caller subset",async()=>{
  const bad={...authored,scope:'all'};expect(core.projectOperationSchema('midi.semantic').safeParse(operation(bad)).success).toBe(false);expect(()=>previewFunction()(clip(),bad as GrooveInput)).toThrow();await refuse(bad);
 });

 it("refuses absent source IDs without dropping or broadening selection",async()=>{
  const bad={...authored,noteIds:['groove_note_1','missing_note']};expect(()=>preview(bad)).toThrow();await refuse(bad);
 });

 it("accepts the largest safe derived cycle without implicit defaults",async()=>{
  const input={...authored,gridTicks:4503599627370495,grooveOffsetsTicks:[1,0]};expect(preview(input).cycleTicks).toBe(9007199254740990);const r=applyCore(input);assertEdited(r.before,r.project,{groove_note_0:1,groove_note_1:241,groove_note_3:251});
 });

 it("preserves caller order and metadata-shaped own source identities",async()=>{
  change(p=>{const c=p.clips[clipId]as MidiClip,old=c.notes;c.notes=Object.fromEntries(c.noteOrder.map((id,i)=>{const key=['revision','2','updatedAt','10','createdBy'][i];return[key,{...old[id],id:key}];}));c.noteOrder=['updatedAt','revision','10','2','createdBy'];});authored.noteIds=['2','10','revision'];const p=preview();expect(p.sourceNoteIds).toEqual(['2','10','revision']);expect(p.notes.map(row=>row.proposed.startTick)).toEqual([280,290,0]);const r=applyCore();assertEdited(r.before,r.project,{'2':280,'10':290});
 });

 it("rejects incomplete source order and identity bindings without repair",async()=>{
  for(const mode of['missing-order','duplicate-order','wrong-own-id']){const c=structuredClone(clip());if(mode==='missing-order')c.noteOrder.pop();else if(mode==='duplicate-order')c.noteOrder[1]=c.noteOrder[0];else c.notes.groove_note_1.id='different';expect(()=>preview(authored,c)).toThrow();}
 });

 it("retains zero signed starts when a selected peer alone changes",async()=>{
  change(p=>{(p.clips[clipId]as MidiClip).notes.groove_note_0.startTick=-0;});const r=applyCore();expect(Object.is((r.project.clips[clipId]as MidiClip).notes.groove_note_0.startTick,-0)).toBe(true);assertEdited(r.before,r.project,{groove_note_1:280,groove_note_3:290});
 });

 it("returns complete all-scope preview for513 notes without a selection cap",async()=>{
  sourceTicks(Array.from({length:513},(_,i)=>i*240));const p=preview(all());expect(p.notes).toHaveLength(513);expect(p.changedCount).toBe(256);expect(p.notes[512].patternIndex).toBe(0);expect(p.notes[511].proposed.startTick).toBe(122680);
 });

 it("preserves legacy quantize admission and excludes Groove-only fields",async()=>{
  const op={kind:'midi.semantic',clipId,action:"quantize",noteIds:[...selectedIds],expectedRevision:clip().revision,...{gridTicks:240,strength:1}};expect(core.projectOperationSchema('midi.semantic').safeParse(op).success).toBe(true);expect(core.projectOperationSchema('midi.semantic').safeParse({...op,scope:'selected'}).success).toBe(false);expect(core.projectOperationSchema('midi.semantic').safeParse({...op,grooveOffsetsTicks:[0,40]}).success).toBe(false);const tx=transaction();tx.operations=[op as ProjectOperation];const result=core.applyProjectTransaction(main(),tx);coreResult=result.project;expect(result.project.clips[clipId].revision).toBe(clip().revision+1);expect((result.project.clips[clipId]as MidiClip).controls).toEqual(clip().controls);expect((result.project.clips[clipId]as MidiClip).pitchBends).toEqual(clip().pitchBends);
 });

 it("preserves legacy humanize admission and excludes Groove-only fields",async()=>{
  const op={kind:'midi.semantic',clipId,action:"humanize",noteIds:[...selectedIds],expectedRevision:clip().revision,...{seed:42,timingTicks:0,velocityAmount:0}};expect(core.projectOperationSchema('midi.semantic').safeParse(op).success).toBe(true);expect(core.projectOperationSchema('midi.semantic').safeParse({...op,scope:'selected'}).success).toBe(false);expect(core.projectOperationSchema('midi.semantic').safeParse({...op,grooveOffsetsTicks:[0,40]}).success).toBe(false);const tx=transaction();tx.operations=[op as ProjectOperation];const result=core.applyProjectTransaction(main(),tx);coreResult=result.project;expect(result.project.clips[clipId].revision).toBe(clip().revision+1);expect((result.project.clips[clipId]as MidiClip).controls).toEqual(clip().controls);expect((result.project.clips[clipId]as MidiClip).pitchBends).toEqual(clip().pitchBends);
 });

 it("preserves legacy transpose admission and excludes Groove-only fields",async()=>{
  const op={kind:'midi.semantic',clipId,action:"transpose",noteIds:[...selectedIds],expectedRevision:clip().revision,...{semitones:12}};expect(core.projectOperationSchema('midi.semantic').safeParse(op).success).toBe(true);expect(core.projectOperationSchema('midi.semantic').safeParse({...op,scope:'selected'}).success).toBe(false);expect(core.projectOperationSchema('midi.semantic').safeParse({...op,grooveOffsetsTicks:[0,40]}).success).toBe(false);const tx=transaction();tx.operations=[op as ProjectOperation];const result=core.applyProjectTransaction(main(),tx);coreResult=result.project;expect(result.project.clips[clipId].revision).toBe(clip().revision+1);expect((result.project.clips[clipId]as MidiClip).controls).toEqual(clip().controls);expect((result.project.clips[clipId]as MidiClip).pitchBends).toEqual(clip().pitchBends);
 });

 it("preserves legacy legato admission and excludes Groove-only fields",async()=>{
  const op={kind:'midi.semantic',clipId,action:"legato",noteIds:[...selectedIds],expectedRevision:clip().revision,...{gapTicks:0}};expect(core.projectOperationSchema('midi.semantic').safeParse(op).success).toBe(true);expect(core.projectOperationSchema('midi.semantic').safeParse({...op,scope:'selected'}).success).toBe(false);expect(core.projectOperationSchema('midi.semantic').safeParse({...op,grooveOffsetsTicks:[0,40]}).success).toBe(false);const tx=transaction();tx.operations=[op as ProjectOperation];const result=core.applyProjectTransaction(main(),tx);coreResult=result.project;expect(result.project.clips[clipId].revision).toBe(clip().revision+1);expect((result.project.clips[clipId]as MidiClip).controls).toEqual(clip().controls);expect((result.project.clips[clipId]as MidiClip).pitchBends).toEqual(clip().pitchBends);
 });

 it("preserves legacy duplicate admission and excludes Groove-only fields",async()=>{
  const op={kind:'midi.semantic',clipId,action:"duplicate",noteIds:[...selectedIds],expectedRevision:clip().revision,...{offsetTicks:2000}};expect(core.projectOperationSchema('midi.semantic').safeParse(op).success).toBe(true);expect(core.projectOperationSchema('midi.semantic').safeParse({...op,scope:'selected'}).success).toBe(false);expect(core.projectOperationSchema('midi.semantic').safeParse({...op,grooveOffsetsTicks:[0,40]}).success).toBe(false);const tx=transaction();tx.operations=[op as ProjectOperation];const result=core.applyProjectTransaction(main(),tx);coreResult=result.project;expect(result.project.clips[clipId].revision).toBe(clip().revision+1);expect((result.project.clips[clipId]as MidiClip).controls).toEqual(clip().controls);expect((result.project.clips[clipId]as MidiClip).pitchBends).toEqual(clip().pitchBends);
 });

 it("preserves legacy arpeggiate admission and excludes Groove-only fields",async()=>{
  const op={kind:'midi.semantic',clipId,action:"arpeggiate",noteIds:[...selectedIds],expectedRevision:clip().revision,...{stepTicks:120}};expect(core.projectOperationSchema('midi.semantic').safeParse(op).success).toBe(true);expect(core.projectOperationSchema('midi.semantic').safeParse({...op,scope:'selected'}).success).toBe(false);expect(core.projectOperationSchema('midi.semantic').safeParse({...op,grooveOffsetsTicks:[0,40]}).success).toBe(false);const tx=transaction();tx.operations=[op as ProjectOperation];const result=core.applyProjectTransaction(main(),tx);coreResult=result.project;expect(result.project.clips[clipId].revision).toBe(clip().revision+1);expect((result.project.clips[clipId]as MidiClip).controls).toEqual(clip().controls);expect((result.project.clips[clipId]as MidiClip).pitchBends).toEqual(clip().pitchBends);
 });

 it("exposes the distinct authored operation through generated public MCP JSON schema and help",async()=>{
  const schema=OPERATION_SCHEMAS['midi.semantic']as Record<string,unknown>,branches=schema.anyOf as Array<{properties:Record<string,unknown>;required:string[]}>;expect(branches).toHaveLength(2);const groove=branches.find(branch=>(branch.properties.action as{const?:string}).const==='groove')!;expect(groove.required).toEqual(expect.arrayContaining(['kind','clipId','action','scope','gridTicks','grooveOffsetsTicks','strength']));expect((groove.properties.grooveOffsetsTicks as{minItems:number;maxItems:number})).toMatchObject({minItems:2,maxItems:64});expect(JSON.stringify(groove)).toContain('selected');expect(JSON.stringify(groove)).toContain('noteIds');expect(COMPOSITION_RULES.some(rule=>rule.includes('grooveOffsetsTicks')&&rule.includes('without quantizing'))).toBe(true);
 });

 it("refuses stale clip revisions before graph or journal work",async()=>{
  const tx=transaction();change(p=>{p.clips[clipId].revision++;});await refuse(authored,tx);
 });

 it("refuses a queued stale Groove after an earlier mutation settles",async()=>{
  const tx=transaction(),queue=(projects as unknown as{mutateProject<T>(id:string,work:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue(projectId,async()=>{await gate;change(p=>{p.clips[clipId].revision++;});}),pending=projects.apply(tx,core.HUMAN_ACTOR);await Promise.resolve();release();await held;const before=main();expect(await pending).toMatchObject({status:'conflict'});expect(main()).toEqual(before);expect(journal.appendTransaction).not.toHaveBeenCalled();expect(audio.prepareProject).not.toHaveBeenCalled();
 });

 it("keeps actor authentication and source creation attribution independent",async()=>{
  const agent:Actor={...core.HUMAN_ACTOR,id:'groove_agent',name:'Groove fixture agent',kind:'agent'},before=main(),tx=transaction();expect(await projects.apply(tx,agent)).toMatchObject({status:'committed'});assertEdited(before,main(),{groove_note_1:280,groove_note_3:290},agent);expect(journal.appendTransaction.mock.calls[0][1].actor).toEqual(agent);
 });

 it("preserves human locks before an agent Groove mutation",async()=>{
  const agent:Actor={...core.HUMAN_ACTOR,id:'groove_agent',kind:'agent'},before=main(),lock=projects.acquireLock({projectId,entityIds:[clipId]});expect(lock.acquired).toBe(true);expect(await projects.apply(transaction(),agent)).toMatchObject({status:'locked'});expect(main()).toEqual(before);expect(journal.appendTransaction).not.toHaveBeenCalled();expect(audio.prepareProject).not.toHaveBeenCalled();projects.releaseLock(lock.lockId!);
 });

 it("honors a late human lock after graph preparation without durable installation",async()=>{
  const agent:Actor={...core.HUMAN_ACTOR,id:'groove_agent',kind:'agent'},before=main();let lockId:string|undefined;audio.prepareProject.mockImplementationOnce(async()=>{lockId=projects.acquireLock({projectId,entityIds:[clipId]}).lockId;});expect(await projects.apply(transaction(),agent)).toMatchObject({status:'locked'});expect(main()).toEqual(before);expect(journal.appendTransaction).not.toHaveBeenCalled();expect(audio.commitPreparedProject).not.toHaveBeenCalled();expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);projects.releaseLock(lockId!);
 });

 it("retains the original project when durable append fails",async()=>{
  const before=main();journal.appendTransaction.mockRejectedValueOnce(new Error('Fixture journal failure'));expect(await projects.apply(transaction(),core.HUMAN_ACTOR)).toMatchObject({status:'engine-error'});expect(main()).toEqual(before);expect(audio.commitPreparedProject).not.toHaveBeenCalled();expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);expect(await projects.undo(projectId)).toMatchObject({status:'conflict'});
 });

 it("deduplicates an already committed client operation without reapplying the pattern",async()=>{
  const tx=transaction();expect(await projects.apply(tx,core.HUMAN_ACTOR)).toMatchObject({status:'committed'});const after=main();expect(await projects.apply(tx,core.HUMAN_ACTOR)).toMatchObject({status:'duplicate'});expect(main()).toEqual(after);expect(journal.appendTransaction).toHaveBeenCalledTimes(1);
 });

 it("persists explicit all scope and replays exact timing through ordinary transaction JSON",async()=>{
  const before=main(),tx=transaction(all());expect(await projects.apply(tx,core.HUMAN_ACTOR)).toMatchObject({status:'committed'});const stored=JSON.parse((await readFile(files.find(path=>path.endsWith('journal-transaction-0.json'))!)).toString()).tx as ProjectTransaction;expect(stored.operations[0]).toMatchObject({action:'groove',scope:'all',gridTicks:240,grooveOffsetsTicks:[0,40],strength:1});expect(Object.hasOwn(stored.operations[0],'noteIds')).toBe(false);const replayed=core.applyProjectTransaction(before,core.validateTransaction(stored),{authenticatedActor:core.HUMAN_ACTOR}).project;expect(music(replayed)).toEqual(music(main()));expect(replayed.clips).toEqual(main().clips);
 });
});
