import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AIMuseProjectSchema, applyProjectTransaction, createProject, createTrack, entityBase, HUMAN_ACTOR, previewMidiGroove, validateProjectIntegrity, type AIMuseProject, type MidiClip, type MidiGrooveInput, type ProjectTransaction } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import * as model from '../../src/renderer/variant-dialog-model';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';

type Request = Extract<common.HumanVariantRequest, { action: 'groove-midi-notes' }>;
type Scope = common.HumanVariantMidiGrooveScope;
type Settings = common.HumanVariantMidiGrooveSettings;
const originalWrite = persistence.atomicWriteFile;
const retainedRoots = ['name','lyrics','settings','tracks','trackOrder','takeLanes','compSegments','devices','sends','sidechains','automationLanes','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance','sfxDeliverables'] as const;

describe('captured variant MIDI Groove', () => {
  const evidence = process.env.AIMUSE_VARIANT_MIDI_GROOVE_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let serial=0, root:string, retainedFile:string, projectId:string, trackId:string, clipId:string, laneId:string, peerClipId:string, parentId:string;
  let projects:ProjectService, initial:AIMuseProject, attempt:unknown, response:unknown, oracle:unknown;
  let ids:string[], settings:Settings, scope:Scope;
  let state:{projects:Map<string,AIMuseProject>;operationIds:Map<string,Map<string,number>>;changes:Map<string,unknown[]>;activeProjectId?:string};
  let audio:{start:ReturnType<typeof vi.fn>;prepareProject:ReturnType<typeof vi.fn>;commitPreparedProject:ReturnType<typeof vi.fn>;abortPreparedProject:ReturnType<typeof vi.fn>};
  let journal:{appendTransaction:ReturnType<typeof vi.fn>;appendSnapshot:ReturnType<typeof vi.fn>};
  let writes:MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async()=>{
    vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-10-20T20:00:00.000Z'));
    root=evidence?join(evidence,'case-'+serial++):await mkdtemp(join(tmpdir(),'aimuse-midi-groove-proposal-'));await mkdir(root,{recursive:true});
    retainedFile=join(root,'retained-input.bin');await writeFile(retainedFile,Uint8Array.from([1,2,17,255]));
    audio=Object.assign(new EventEmitter(),{snapshot:vi.fn(()=>({playing:false,playheadTick:0})),start:vi.fn(async()=>{throw new Error('Native start is outside this fixture.');}),prepareProject:vi.fn(async()=>undefined),commitPreparedProject:vi.fn(async()=>undefined),abortPreparedProject:vi.fn(async()=>undefined)});
    journal={appendTransaction:vi.fn(async()=>undefined),appendSnapshot:vi.fn(async()=>undefined)};
    projects=new ProjectService({appVersion:'fixture',checkpointRoot:join(root,'checkpoints'),audio,journal,trace:{append:vi.fn(async()=>undefined)}}as unknown as ConstructorParameters<typeof ProjectService>[0]);
    state=projects as unknown as typeof state;
    const p=createProject('song','Main Groove originals <img src=x> &🙂'),track=p.tracks[p.trackOrder[0]],parent=createTrack('folder','Full recorded parent','#123456'),peer=createTrack('aux','Complete unchanged peer','#654321');
    trackId=track.id;parentId=parent.id;track.parentId=parent.id;parent.childTrackIds=[track.id];p.tracks[parent.id]=parent;p.tracks[peer.id]=peer;p.trackOrder=[parent.id,...p.trackOrder.filter(id=>id!==track.id),peer.id];
    const lane={...entityBase('take'),trackId,name:'Recorded active take',clipIds:[]as string[],active:true},otherLane={...entityBase('take'),trackId,name:'Recorded inactive take',clipIds:[]as string[],active:false};laneId=lane.id;p.takeLanes={[lane.id]:lane,[otherLane.id]:otherLane};
    const makeClip=(takeLaneId:string):MidiClip=>({...entityBase('clip'),kind:'midi',trackId,takeLaneId,name:'Full recorded MIDI source',color:'#765432',startTick:7321,durationTicks:1920,muted:false,gainDb:-1.125,fadeIn:{durationTicks:0,curve:'equal-power'},fadeOut:{durationTicks:0,curve:'s-curve'},loopEnabled:true,loopLengthTicks:720,notes:{},noteOrder:[],controls:{},controlOrder:[],pitchBends:{},pitchBendOrder:[]});
    const clip=makeClip(lane.id),peerClip=makeClip(otherLane.id);clipId=clip.id;peerClipId=peerClip.id;track.clipIds=[clip.id,peerClip.id];lane.clipIds=[clip.id];otherLane.clipIds=[peerClip.id];p.clips={[clip.id]:clip,[peerClip.id]:peerClip};
    for(let index=0;index<5;index++){const note={...entityBase('note'),id:'groove-note-'+index,startTick:[0,240,480,250,901][index],durationTicks:[120,81,73,57,41][index],pitch:60+index,velocity:0.7123456789,releaseVelocity:0.23456789,channel:index*2,probability:0.8125};clip.notes[note.id]=note;clip.noteOrder.push(note.id);}
    const cc={...entityBase('cc'),tick:29,controller:74,value:0.6123456789,channel:3},bend={...entityBase('bend'),tick:31,value:-0.3123456789,channel:3};clip.controls[cc.id]=cc;clip.controlOrder=[cc.id];clip.pitchBends[bend.id]=bend;clip.pitchBendOrder=[bend.id];
    const segment={...entityBase('comp'),trackId,takeLaneId:lane.id,startTick:0,endTick:480};p.compSegments={[segment.id]:segment};
    ids=[clip.noteOrder[3],clip.noteOrder[1],clip.noteOrder[0]];scope={scope:'selected',noteIds:[...ids]};settings={gridTicks:240,grooveOffsetsTicks:[0,40],strength:1};
    projectId=p.id;initial=structuredClone(p);attempt=response=oracle=undefined;
    state.projects.set(projectId,p);state.operationIds.set(projectId,new Map());state.changes.set(projectId,[]);state.activeProjectId=projectId;writes=vi.spyOn(persistence,'atomicWriteFile');
  });
  afterEach(async()=>{
    try{
      expect(audio.start).not.toHaveBeenCalled();
      const data={initial,main:projects.getProject(projectId),branches:[...(projects as unknown as {branches:Map<string,unknown>}).branches.entries()],attempt,response,oracle};
      const dataPath=join(root,'input-and-result.json'),effectsPath=join(root,'effects.json');
      await writeFile(dataPath,JSON.stringify(data,null,2)+'\n');
      await writeFile(effectsPath,JSON.stringify({noNativeStart:true,prepare:audio.prepareProject.mock.calls,commit:audio.commitPreparedProject.mock.calls,abort:audio.abortPreparedProject.mock.calls,journalTransactions:journal.appendTransaction.mock.calls,journalSnapshots:journal.appendSnapshot.mock.calls,writePaths:writes.mock.calls.map(call=>call[0])},null,2)+'\n');
      const paths=[...new Set([retainedFile,dataPath,effectsPath,...writes.mock.calls.map(call=>call[0])])];
      const subjects=await Promise.all(paths.map(async path=>{const b=await readFile(path);return{path,bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};}));
      await writeFile(join(root,'subjects.json'),JSON.stringify({title:expect.getState().currentTestName,noNativeStart:true,subjects},null,2)+'\n');
      if(evidence){labels.push({index:labels.length,title:expect.getState().currentTestName!,root});await writeFile(join(evidence,'case-index.json'),JSON.stringify({cases:labels},null,2)+'\n');}
    }finally{vi.restoreAllMocks();vi.useRealTimers();}
  });
  const main=()=>projects.getProject(projectId)!;
  const clip=(p:AIMuseProject)=>p.clips[clipId]as MidiClip;
  function frame(id:string){const p=main();return{expectedProject:model.variantProjectFrame(p),expectedVariant:model.activeVariantFrame(p.variants[id])!};}
  async function prepared(){validateProjectIntegrity(main());return(await projects.createBranch(projectId,'Authored Groove proposal',HUMAN_ACTOR)).variantId;}
  async function compare(id:string){const result=await projects.manageHumanVariants({action:'compare',...frame(id)});expect(result.kind).toBe('comparison');if(result.kind!=='comparison')throw new Error('Comparison missing.');return result.comparison;}
  function branch(id:string){return(projects as unknown as {branches:Map<string,{base:AIMuseProject;current:AIMuseProject}>}).branches.get(id)!;}
  function changeMain(change:(p:AIMuseProject)=>void){const p=structuredClone(main());change(p);state.projects.set(projectId,p);}
  function changeBranch(id:string,change:(p:AIMuseProject)=>void){const p=structuredClone(branch(id).current);change(p);branch(id).current=p;}
  function selection():Scope{return structuredClone(scope);}
  function context(p:AIMuseProject){return{...AIMuseProjectSchema.pick({id:true,createdAt:true,tracks:true,clips:true,takeLanes:true,compSegments:true}).strict().parse({id:p.id,createdAt:p.createdAt,tracks:p.tracks,clips:p.clips,takeLanes:p.takeLanes,compSegments:p.compSegments}),revision:p.revision};}
  async function request(id:string):Promise<Request>{const comparison=await compare(id),ctx=context((await projects.getBranch(id))!);return{action:'groove-midi-notes',...frame(id),expectedComparison:comparison.comparisonCapture,expectedMidiGroove:ctx,expectedTrack:structuredClone(ctx.tracks[trackId]),expectedClip:AIMuseProjectSchema.shape.clips.valueType.options[1].parse(ctx.clips[clipId]),...selection(),...structuredClone(settings)};}
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return{project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){const fn=model.captureVariantMidiGrooveDraft;expect(typeof fn).toBe('function');return fn;}
  function producerFunction(){const fn=model.variantMidiGrooveRequest;expect(typeof fn).toBe('function');return fn;}
  async function send(value:unknown){attempt=structuredClone(value);response=await projects.manageHumanVariants(value);return response as Awaited<ReturnType<ProjectService['manageHumanVariants']>>;}
  async function bytes(){const paths=[...new Set([retainedFile,...writes.mock.calls.map(call=>call[0])])];return Object.fromEntries(await Promise.all(paths.map(async path=>[path,createHash('sha256').update(await readFile(path)).digest('hex')])));}
  async function refuse(value:unknown,id:string){const before=structuredClone(main()),oldBranch=await projects.getBranch(id),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,oldBytes=await bytes();expect(await send(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main()).toEqual(before);expect(await projects.getBranch(id)).toEqual(oldBranch);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await bytes()).toEqual(oldBytes);}
  function input():MidiGrooveInput{return{...selection(),...structuredClone(settings)};}
  function canonical(before:AIMuseProject){const tx:ProjectTransaction={id:'expected_groove',clientOperationId:'expected_groove',projectId,actor:HUMAN_ACTOR,label:'Groove MIDI',createdAt:new Date().toISOString(),checkpointPolicy:'none',operations:[{kind:'midi.semantic',action:'groove',clipId,expectedRevision:clip(before).revision,...input()}]};const result=applyProjectTransaction(before,tx,{authenticatedActor:HUMAN_ACTOR}).project;oracle={tx,project:result};return result;}
  function expectGroove(before:AIMuseProject,after:AIMuseProject){const expected=canonical(before),a=clip(after),b=clip(before);expect(a).toEqual(clip(expected));expect(a.noteOrder).toEqual(b.noteOrder);expect(a.controls).toEqual(b.controls);expect(a.pitchBends).toEqual(b.pitchBends);for(const key of retainedRoots)expect(after[key],key).toEqual(before[key]);for(const[id,c]of Object.entries(before.clips))if(id!==clipId)expect(after.clips[id]).toEqual(c);return a;}

  it('[662 baseline] admits strict twelve-field selected Groove and eleven-field all scope',async()=>{
    const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedMidiGroove','expectedTrack','expectedClip','scope','noteIds','gridTicks','grooveOffsetsTicks','strength'].sort());
    scope={scope:'all'};const all=await request(id);expect(common.HumanVariantRequestSchema.safeParse(all).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(all))).toHaveLength(11);expect(Object.hasOwn(all,'noteIds')).toBe(false);
  });
  it('[662 baseline] captures detached complete Groove sources without authored setting defaults',async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,trackId,clipId,selection()),before=structuredClone(capture),value=producerFunction()(capture,h.project,h.variant,settings);
    expect(value).toEqual(await request(id));expect(capture.sourceNoteIds).toEqual(ids);expect(capture.notes).toEqual(ids.map(id=>capture.clip.notes[id]));expect(Object.hasOwn(capture,'settings')).toBe(false);
    value.grooveOffsetsTicks.reverse();value.expectedClip.notes[ids[0]].velocity=0.1;value.expectedMidiGroove.takeLanes[laneId].name+=' mutation';value.expectedComparison.stateSha256='a'.repeat(64);expect(capture).toEqual(before);expect(capture.review.observedProject).toBe(h.project);
  });
  it('[662 baseline] saves one canonical HUMAN Groove with exact history cache JSON Undo Redo and Main retained',async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),value=await request(id),oldSnapshot=main().variants[id].snapshotAssetId,spy=vi.spyOn(projects as unknown as {applyBranchUnlocked(...args:unknown[]):Promise<unknown>},'applyBranchUnlocked');
    expect(await send(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expect(spy).toHaveBeenCalledTimes(1);const tx=spy.mock.calls[0][1]as ProjectTransaction;
    expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.operations).toEqual([{kind:'midi.semantic',action:'groove',clipId,expectedRevision:clip(before).revision,...input()}]);const after=(await projects.getBranch(id))!;expectGroove(before,after);
    for(const key of retainedRoots)expect(main()[key],key).toEqual(beforeMain[key]);expect(main().clips).toEqual(beforeMain.clips);const newSnapshot=main().variants[id].snapshotAssetId;expect(newSnapshot).not.toBe(oldSnapshot);const savedBytes=await bytes();
    (projects as unknown as {branches:Map<string,unknown>}).branches.delete(id);expectGroove(before,(await projects.getBranch(id))!);
    expect(await projects.undo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(clip((await projects.getBranch(id))!)).toEqual(clip(before));
    expect(await projects.redo(projectId,HUMAN_ACTOR)).toMatchObject({status:'committed'});expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);expect(clip((await projects.getBranch(id))!)).toEqual(clip(after));expect(await bytes()).toEqual(savedBytes);
  });
  it('preserves literal selected duration identity expression saved order unselected CC bends and loop',async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!;expect(await send(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=expectGroove(before,(await projects.getBranch(id))!);
    expect(ids.map(id=>after.notes[id].startTick)).toEqual([290,280,0]);expect(ids.map(id=>after.notes[id].durationTicks)).toEqual([57,81,120]);expect(after.notes[ids[2]]).toEqual(clip(before).notes[ids[2]]);expect(after.notes['groove-note-4']).toEqual(clip(before).notes['groove-note-4']);expect(after.loopLengthTicks).toBe(720);
  });
  it('uses the exact shared preview with no mutation of captured data or authored arrays',async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,h=await local(id),c=captureFunction()(h.review,h.project,h.variant,trackId,clipId,selection()),old=structuredClone(c),authored=input(),oldInput=structuredClone(authored);
    expect(common.humanVariantMidiGroovePreview(c.clip,authored)).toEqual(previewMidiGroove(c.clip,authored));expect(c).toEqual(old);expect(authored).toEqual(oldInput);expect(await projects.getBranch(id)).toEqual(before);
  });
  for(const field of ['context','track','clip','notes','ids','scope','frame']as const)it('rejects forged captured '+field+' before producing a request',async()=>{
    const id=await prepared(),h=await local(id),c=captureFunction()(h.review,h.project,h.variant,trackId,clipId,selection());
    if(field==='context')c.context.takeLanes[laneId].name+=' forged';if(field==='track')c.track.name+=' forged';if(field==='clip')c.clip.notes[ids[0]].velocity=0.3;if(field==='notes')c.notes[0].durationTicks++;if(field==='ids')c.sourceNoteIds.reverse();if(field==='scope')c.selection={scope:'all'};if(field==='frame')c.review.expectedVariant.revision++;
    expect(()=>producerFunction()(c,h.project,h.variant,settings)).toThrow();
  });
  for(const field of ['source','unselected','CC','loop','order','parent','peer','comp','revision']as const)it('refuses current full comparison drift '+field+' without effects',async()=>{
    const id=await prepared(),value=await request(id);changeBranch(id,p=>{const c=clip(p);if(field==='source')c.notes[ids[0]].startTick++;if(field==='unselected')c.notes['groove-note-4'].velocity=0.4;if(field==='CC')c.controls[c.controlOrder[0]].value=0.5;if(field==='loop')c.loopLengthTicks=480;if(field==='order')c.noteOrder.reverse();if(field==='parent')p.tracks[parentId].name+=' drift';if(field==='peer')p.clips[peerClipId].name+=' drift';if(field==='comp')Object.values(p.compSegments)[0].endTick--;if(field==='revision')p.revision++;});await refuse(value,id);
  });
  for(const field of ['expectedProject','expectedVariant','expectedComparison']as const)it('refuses altered comparison frame '+field,async()=>{
    const id=await prepared(),value=await request(id);if(field==='expectedProject')value.expectedProject.revision++;if(field==='expectedVariant')value.expectedVariant.revision++;if(field==='expectedComparison')value.expectedComparison.stateSha256='0'.repeat(64);await refuse(value,id);
  });
  for(const mode of ['branch','Main']as const)it('revalidates queued '+mode+' drift before allocating snapshot',async()=>{
    const id=await prepared(),value=await request(id),beforeBytes=await bytes(),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length;
    const queue=(projects as unknown as {mutateProject<T>(id:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const held=queue('branch:'+id,async()=>{await new Promise<void>(resolve=>{release=resolve;});if(mode==='branch')changeBranch(id,p=>{clip(p).notes[ids[0]].velocity=0.3;});else changeMain(p=>{p.lyrics+=' queued';});});await Promise.resolve();
    const pending=send(value);await Promise.resolve();release();await held;const mainBefore=structuredClone(main()),branchBefore=await projects.getBranch(id);expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main()).toEqual(mainBefore);expect(await projects.getBranch(id)).toEqual(branchBefore);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await bytes()).toEqual(beforeBytes);
  });
  for(const phase of ['snapshot','graph']as const)it('preserves attempted candidate and late '+phase+' comparison drift',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,oldAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;
    const drift=()=>changeBranch(id,p=>{p.tracks[parentId].name+=' late';});
    if(phase==='snapshot')writes.mockImplementationOnce(async(...args)=>{await originalWrite(...args);drift();});else audio.prepareProject.mockImplementationOnce(async()=>{drift();});
    expect(await send(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(oldAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+(phase==='graph'?1:0));
    const after=(await projects.getBranch(id))!;expect(clip(after)).toEqual(clip(before));expect(after.tracks[parentId].name).toBe(before.tracks[parentId].name+' late');const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString())as AIMuseProject;expectGroove(before,candidate);
  });
  for(const mode of ['strength0','offsets0','negative-half']as const)it('withholds entire no-op '+mode+' without durable history',async()=>{
    if(mode==='strength0')settings.strength=0;if(mode==='offsets0')settings.grooveOffsetsTicks=[0,0];if(mode==='negative-half'){settings.grooveOffsetsTicks=[0,-1];settings.strength=0.5;}
    const id=await prepared(),h=await local(id),c=captureFunction()(h.review,h.project,h.variant,trackId,clipId,selection());expect(common.humanVariantMidiGroovePreview(c.clip,input()).changedCount).toBe(0);expect(()=>producerFunction()(c,h.project,h.variant,settings)).toThrow();await refuse(await request(id),id);
  });
  for(const [field,value]of [['gridTicks',0],['gridTicks',240.5],['gridTicks',Number.MAX_SAFE_INTEGER],['grooveOffsetsTicks',[1]],['grooveOffsetsTicks',[0,0.5]],['grooveOffsetsTicks',Array.from({length:65},()=>0)],['strength',1.01],['strength',NaN]]as const)it('strictly rejects invalid authored '+field+' '+JSON.stringify(value),async()=>{
    const id=await prepared(),value0=await request(id);(value0 as unknown as Record<string,unknown>)[field]=value;await refuse(value0,id);
  });
  for(const mode of ['missing','empty','duplicate','unknown','all-with-ids']as const)it('strictly refuses scope '+mode,async()=>{
    const id=await prepared(),value=await request(id),raw=value as unknown as Record<string,unknown>;if(mode==='missing')delete raw.scope;if(mode==='empty')raw.noteIds=[];if(mode==='duplicate')raw.noteIds=[ids[0],ids[0]];if(mode==='unknown')raw.noteIds=['absent'];if(mode==='all-with-ids')raw.scope='all';await refuse(value,id);
  });
  for(const mode of ['negative-start','unsafe-end','source-end']as const)it('refuses atomic full timing '+mode,async()=>{
    const id=await prepared();if(mode==='negative-start')settings.grooveOffsetsTicks=[-1,40];if(mode==='unsafe-end')changeBranch(id,p=>{const n=clip(p).notes[ids[0]];n.startTick=Number.MAX_SAFE_INTEGER-n.durationTicks;settings.grooveOffsetsTicks=[40,40];});if(mode==='source-end')changeBranch(id,p=>{clip(p).notes[ids[0]].startTick=Number.MAX_SAFE_INTEGER;});await refuse(await request(id),id);
  });
  for(const mode of ['changed-note','clip','branch','Main','variant']as const)it('refuses exhausted '+mode+' revision budget before effects',async()=>{
    const id=await prepared();if(mode==='Main')changeMain(p=>{p.revision=Number.MAX_SAFE_INTEGER;});else if(mode==='variant')changeMain(p=>{p.variants[id].revision=Number.MAX_SAFE_INTEGER;});else changeBranch(id,p=>{if(mode==='branch')p.revision=Number.MAX_SAFE_INTEGER;else if(mode==='clip')clip(p).revision=Number.MAX_SAFE_INTEGER;else clip(p).notes[ids[0]].revision=Number.MAX_SAFE_INTEGER;});
    await refuse(await request(id),id);
  });
  it('preserves unchanged selected MAX metadata while touching only actual changed notes',async()=>{
    const id=await prepared();changeBranch(id,p=>{clip(p).notes[ids[2]].revision=Number.MAX_SAFE_INTEGER;});const h=await local(id),c=captureFunction()(h.review,h.project,h.variant,trackId,clipId,selection());expect(c.notes[2].revision).toBe(Number.MAX_SAFE_INTEGER);const before=(await projects.getBranch(id))!;
    expect(await send(producerFunction()(c,h.project,h.variant,settings))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=expectGroove(before,(await projects.getBranch(id))!);expect(after.notes[ids[2]]).toEqual(clip(before).notes[ids[2]]);
  });
  it('consumes the final safe full note clip branch Main and variant increments',async()=>{
    const id=await prepared();changeBranch(id,p=>{p.revision=Number.MAX_SAFE_INTEGER-1;clip(p).revision=Number.MAX_SAFE_INTEGER-1;for(const noteId of[ids[0],ids[1]])clip(p).notes[noteId].revision=Number.MAX_SAFE_INTEGER-1;clip(p).notes[ids[2]].revision=Number.MAX_SAFE_INTEGER;});changeMain(p=>{p.revision=Number.MAX_SAFE_INTEGER-1;p.variants[id].revision=Number.MAX_SAFE_INTEGER-1;});const before=(await projects.getBranch(id))!;
    expect(await send(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expectGroove(before,after);expect(after.revision).toBe(Number.MAX_SAFE_INTEGER);expect(clip(after).revision).toBe(Number.MAX_SAFE_INTEGER);expect(main().revision).toBe(Number.MAX_SAFE_INTEGER);expect(main().variants[id].revision).toBe(Number.MAX_SAFE_INTEGER);
  });
  for(const mode of ['all','selected']as const)it('keeps complete513-note '+mode+' scope without512 truncation',async()=>{
    const id=await prepared();changeBranch(id,p=>{const c=clip(p),prototype=c.notes[ids[0]];for(let i=5;i<513;i++){const note={...structuredClone(prototype),id:'many-'+i,startTick:i*240,durationTicks:17};c.notes[note.id]=note;c.noteOrder.push(note.id);}c.durationTicks=200000;});const p=(await projects.getBranch(id))!;scope=mode==='all'?{scope:'all'}:{scope:'selected',noteIds:[...clip(p).noteOrder]};
    const h=await local(id),c=captureFunction()(h.review,h.project,h.variant,trackId,clipId,selection());expect(c.sourceNoteIds).toHaveLength(513);expect(await send(producerFunction()(c,h.project,h.variant,settings))).toMatchObject({kind:'edit',result:{status:'committed'}});expectGroove(p,(await projects.getBranch(id))!);
  });
  for(const name of ['revision','updatedAt','17']as const)it('preserves own metadata-shaped source ID '+name,async()=>{
    const id=await prepared();changeBranch(id,p=>{const c=clip(p),old=ids[0],note={...c.notes[old],id:name};delete c.notes[old];c.notes[name]=note;c.noteOrder=c.noteOrder.map(x=>x===old?name:x);ids[0]=name;scope={scope:'selected',noteIds:[...ids]};});const before=(await projects.getBranch(id))!;expect(await send(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectGroove(before,(await projects.getBranch(id))!);
  });
  it('supports an unlaned external MIDI owner without substituting sources',async()=>{
    changeMain(p=>{p.tracks[trackId].kind='midi';for(const c of Object.values(p.clips))delete c.takeLaneId;p.takeLanes={};p.compSegments={};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await send(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expectGroove(before,(await projects.getBranch(id))!);
  });
  it('retains overlaps and out-of-clip notes without clamping expansion or arrangement phase',async()=>{
    const id=await prepared();changeBranch(id,p=>{const c=clip(p);c.durationTicks=1;c.loopLengthTicks=1;c.startTick=99999;c.notes[ids[0]].durationTicks=900;});const before=(await projects.getBranch(id))!;expect(await send(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=expectGroove(before,(await projects.getBranch(id))!);expect(after.durationTicks).toBe(1);expect(after.notes[ids[0]].startTick).toBe(290);expect(after.notes[ids[0]].durationTicks).toBe(900);
  });
  it('retains all123 recorded owners and lazy-comparison source context through save',async()=>{
    changeMain(p=>{while(Object.keys(p.tracks).length<123){const t=createTrack('aux','Recorded full peer '+Object.keys(p.tracks).length,'#123456');p.tracks[t.id]=t;p.trackOrder.push(t.id);}});const id=await prepared(),h=await local(id),c=captureFunction()(h.review,h.project,h.variant,trackId,clipId,selection());expect(Object.keys(c.context.tracks)).toHaveLength(123);expect(c.context.revision).toBe((await projects.getBranch(id))!.revision);const before=(await projects.getBranch(id))!;expect(await send(producerFunction()(c,h.project,h.variant,settings))).toMatchObject({kind:'edit',result:{status:'committed'}});expectGroove(before,(await projects.getBranch(id))!);
  });
  it('leaves empty all scope readable and unsavable without history',async()=>{
    const id=await prepared();changeBranch(id,p=>{clip(p).notes={};clip(p).noteOrder=[];});scope={scope:'all'};const h=await local(id),c=captureFunction()(h.review,h.project,h.variant,trackId,clipId,selection());expect(c.sourceNoteIds).toEqual([]);expect(()=>producerFunction()(c,h.project,h.variant,settings)).toThrow();await refuse(await request(id),id);
  });
  it('preserves attempted Groove snapshot when journal installation rejects',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldMain=structuredClone(main()),count=writes.mock.calls.length; journal.appendTransaction.mockRejectedValueOnce(new Error('Fixture journal rejected.'));
    expect(await send(value)).toMatchObject({kind:'edit',result:{status:'engine-error'}});expect(main()).toEqual(oldMain);expect(await projects.getBranch(id)).toEqual(before);expect(writes.mock.calls).toHaveLength(count+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString())as AIMuseProject;expectGroove(before,candidate);
  });
  it('keeps existing six strict semantic proposal branches independent from Groove fields',async()=>{
    const id=await prepared(),value=await request(id);for(const action of['quantize-midi-notes','humanize-midi-notes','transpose-midi-notes','legato-midi-notes','arpeggiate-midi-notes','duplicate-midi-notes'])expect(common.HumanVariantRequestSchema.safeParse({...value,action}).success).toBe(false);
  });
});
