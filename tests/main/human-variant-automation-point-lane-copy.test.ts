import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import * as duplication from '../../src/renderer/automation-duplication';
import * as editorHelpers from '../../src/renderer/editor-helpers';
import { applyProjectTransaction, validateProjectIntegrity, createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject, type ProjectTransaction, type AutomationLane } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantRequest, HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type LaneCopyRequest = Extract<HumanVariantRequest, { action: 'copy-automation-points-to-lane' }>;
describe('trusted captured variant automation point lane copy', () => {
  let selectedLaneId:string, selectedPointIds:string[], destinationTick:number, destinationLaneId:string, destinationDeviceId:string;
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, ownerId: string, laneId: string, deviceLaneId: string, deviceId: string, targetId: string, devicePointId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-20T09:15:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_AUTOMATION_POINT_LANE_COPY_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-automation-point-lane-copy-')); await mkdir(root, { recursive: true });
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }),
      prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]); state = projects as unknown as typeof state;
    const project = createProject('song'); project.name = 'Main originals stay'; project.lyrics = 'Literal lyrics &🙂 stay.\n';
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!, owner = Object.values(project.tracks).find(track => track.kind === 'instrument')!;
    masterId = master.id; ownerId = owner.id; master.name = ' Master <img src=x> &🙂 \n'; owner.name = ' Owner original &🙂 \n';
    const folder = createTrack('folder', 'Nested folder', ''), child = createTrack('audio', 'Nested audio', '');
    child.parentId = folder.id; child.routing.outputTrackId = master.id; folder.childTrackIds = [child.id]; project.tracks[folder.id] = folder; project.tracks[child.id] = child; project.trackOrder.push(folder.id);
    deviceId = createId('device'); project.devices[deviceId] = { ...entity(deviceId), trackId: owner.id, format: 'builtin', builtinKind: 'utility', name: 'Stored target <img src=x> &🙂', bypassed: false, degraded: false, latencySamples: 0,
      parameters: { gain: { id: 'gain', name: 'Recorded gain &🙂', value: -2, defaultValue: 0, min: -48, max: 24, unit: 'dB', automatable: true },
        revision: { id: 'revision', name: 'Recorded dictionary key', value: 2, defaultValue: 1, min: 0, max: 4, automatable: true } } }; owner.deviceIds.push(deviceId);
    targetId = createId('point'); const firstId = createId('point'), lastId = createId('point');
    const original = { ...entity(targetId), revision: 2, createdBy: 'original-point-creator', updatedBy: 'original-point-editor', tick: 360, value: 0.5, curve: 'bezier' as const, tension: 0.25 };
    laneId = createId('lane'); project.automationLanes[laneId] = { ...entity(laneId), revision: 4, trackId: owner.id, target: { kind: 'track', parameter: 'gainDb' }, armed: true, visible: false,
      points: { [firstId]: { ...original, id: firstId, tick: 120, value: 0.2, createdBy: 'peer-before', revision: 1 }, [targetId]: original, [lastId]: { ...original, id: lastId, tick: 720, value: 0.8, createdBy: 'peer-after', revision: 3 } }, pointOrder: [firstId, targetId, lastId] };
    deviceLaneId = createId('lane'); devicePointId = createId('point'); project.automationLanes[deviceLaneId] = { ...entity(deviceLaneId), trackId: owner.id, target: { kind: 'device', deviceId, parameterId: 'gain' }, armed: false, visible: true, bypassed: false,
      points: { [devicePointId]: { ...original, id: devicePointId } }, pointOrder: [devicePointId] };
    const deviceLane=project.automationLanes[deviceLaneId],deviceSecondId=createId('point'),deviceKeepId=createId('point');deviceLane.points[deviceSecondId]={...original,id:deviceSecondId,tick:120,value:0.2,curve:'hold'};deviceLane.points[deviceKeepId]={...original,id:deviceKeepId,tick:901,value:0.9,curve:'linear'};deviceLane.pointOrder.push(deviceSecondId,deviceKeepId);
    owner.automationLaneIds = [deviceLaneId, laneId];
    const nestedLaneId = createId('lane'), nestedPointId = createId('point'); project.automationLanes[nestedLaneId] = { ...entity(nestedLaneId), trackId: child.id, target: { kind: 'track', parameter: 'pan' }, armed: false, visible: true,
      points: { [nestedPointId]: { ...entity(nestedPointId), tick: 0, value: 0.1234567890123456, curve: 'hold' } }, pointOrder: [nestedPointId] }; child.automationLaneIds = [nestedLaneId];
    destinationLaneId=createId('lane');destinationDeviceId=createId('device');
    project.devices[destinationDeviceId]={...structuredClone(project.devices[deviceId]),...entity(destinationDeviceId),trackId:masterId,name:'Destination utility original'};
    master.deviceIds.push(destinationDeviceId);
    const destinationPointId=createId('point'),destinationPeerId=createId('point');
    project.automationLanes[destinationLaneId]={...entity(destinationLaneId),revision:3,trackId:masterId,target:{kind:'track',parameter:'gainDb'},armed:false,visible:true,
      points:{[destinationPointId]:{...entity(destinationPointId),revision:5,tick:10,value:0.25,curve:'hold'},[destinationPeerId]:{...entity(destinationPeerId),revision:8,tick:901,value:0.75,curve:'linear'}},pointOrder:[destinationPeerId,destinationPointId]};
    master.automationLaneIds.push(destinationLaneId);
    sourceFile = join(root, 'retained-input.bin'); await writeFile(sourceFile, Uint8Array.from([0,1,2,255]));selectedLaneId=laneId;selectedPointIds=[targetId,project.automationLanes[laneId].pointOrder[0]];destinationTick=1000;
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
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(state.projects.get(projectId)!); change(project); state.projects.set(projectId, project); }
  function frame(id: string) { const project = main(), variant = project.variants[id]; return { expectedProject: model.variantProjectFrame(project), expectedVariant: model.activeVariantFrame(variant)! }; }
  const prepared = async () => {validateProjectIntegrity(main());return (await projects.createBranch(projectId, 'Automation lane copy proposal', HUMAN_ACTOR)).variantId;};
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  async function request(id:string,chosenLane=selectedLaneId,pointIds=selectedPointIds,destination=destinationTick,targetLane=destinationLaneId):Promise<LaneCopyRequest>{
    const comparison=await compare(id),branch=(await projects.getBranch(id))!,sourceLane=branch.automationLanes[chosenLane],destinationLane=branch.automationLanes[targetLane];
    const automation=comparison.variantAutomationPointEditContext!;
    const fallback={automation,transferTargets:automation.lanes.map(lane=>{try{return{laneId:lane.id,parameter:duplication.automationClipboardTarget(branch,branch.automationLanes[lane.id])};}catch{return{laneId:lane.id,parameter:null};}})};
    return {action:'copy-automation-points-to-lane',...frame(id),expectedComparison:comparison.comparisonCapture,expectedAutomationPointLaneCopy:comparison.variantAutomationPointLaneCopyContext??fallback,
      expectedSourceLane:{...structuredClone(sourceLane),points:Object.values(sourceLane.points).map(row=>({...row}))},expectedDestinationLane:{...structuredClone(destinationLane),points:Object.values(destinationLane.points).map(row=>({...row}))},pointIds:[...pointIds],destinationTick:destination};
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantAutomationPointLaneCopyDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantAutomationPointLaneCopyDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantAutomationPointLaneCopyRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantAutomationPointLaneCopyRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }


  const retainedKeys=['name','lyrics','settings','tracks','trackOrder','devices','clips','takeLanes','compSegments','sends','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables']as const;
  function selectLane(id:string){selectedLaneId=id;const lane=main().automationLanes[id];selectedPointIds=lane.pointOrder.length>1?[lane.pointOrder[1],lane.pointOrder[0]]:[...lane.pointOrder];}
  function devicePair(sourceRange:[number,number]=[-48,24],destinationRange:[number,number]=[-48,24]){
    selectLane(deviceLaneId);changeStoredMain(p=>{const target=p.automationLanes[destinationLaneId];target.target={kind:'device',deviceId:destinationDeviceId,parameterId:'gain'};
      for(const[id,range]of[[deviceId,sourceRange],[destinationDeviceId,destinationRange]]as const){const parameter=p.devices[id].parameters.gain;parameter.min=range[0];parameter.max=range[1];parameter.value=parameter.defaultValue=range[0];}});
  }
  function operationsFor(p:AIMuseProject,id=selectedLaneId,ids=selectedPointIds,destination=destinationTick,targetId=destinationLaneId,assignedIds?:string[]){
    const source=p.automationLanes[id],target=p.automationLanes[targetId],device=target.target.kind==='device'?p.devices[target.target.deviceId]:undefined;
    const copied=duplication.duplicateAutomationPhrase(target,duplication.automationPhraseFromClipboard(duplication.automationClipboardFromSelection(source,ids,p),duplication.automationClipboardTarget(p,target)),String(destination));
    return copied.operations.map((operation,index)=>({...operation,point:{...operation.point,...(assignedIds?{id:assignedIds[index]}:{})},...(device?{expectedDeviceRevision:device.revision}:{})}));
  }
  function canonicalCopy(before:AIMuseProject,id=selectedLaneId,ids=selectedPointIds,destination=destinationTick,targetId=destinationLaneId,assignedIds?:string[]){
    const operations=operationsFor(before,id,ids,destination,targetId,assignedIds);
    const tx:ProjectTransaction={id:'expected_main_automation_lane_copy',clientOperationId:'expected_main_automation_lane_copy',projectId:before.id,actor:HUMAN_ACTOR,label:'Copy automation points to lane',createdAt:nowIso(),checkpointPolicy:'none',operations};
    return applyProjectTransaction(before,tx,{authenticatedActor:HUMAN_ACTOR}).project;
  }
  function preserved(before:AIMuseProject,after:AIMuseProject,id=selectedLaneId,ids=selectedPointIds,destination=destinationTick,targetId=destinationLaneId){
    const source=before.automationLanes[id],original=before.automationLanes[targetId],saved=after.automationLanes[targetId],newPoints=Object.values(saved.points).filter(point=>!Object.hasOwn(original.points,point.id)),selected=new Set(ids),canonicalIds=source.pointOrder.filter(key=>selected.has(key)),start=Math.min(...ids.map(key=>source.points[key].tick));
    expect(newPoints).toHaveLength(ids.length);
    const assignedIds=canonicalIds.map(key=>{const tick=destination+(source.points[key].tick-start),matches=newPoints.filter(point=>point.tick===tick);expect(matches).toHaveLength(1);return matches[0].id;});
    const operations=operationsFor(before,id,ids,destination,targetId,assignedIds),expected=canonicalCopy(before,id,ids,destination,targetId,assignedIds);
    expect(after.automationLanes).toEqual(expected.automationLanes);expect(after.automationLanes[id]).toEqual(source);expect(saved.revision).toBe(original.revision+ids.length);
    for(const[key,point]of Object.entries(original.points))expect(saved.points[key]).toEqual(point);
    for(const point of newPoints){expect(point.revision).toBe(0);expect(point.createdBy).toBe(HUMAN_ACTOR.id);expect(point.updatedBy).toBe(HUMAN_ACTOR.id);expect(point.createdAt).toBe(nowIso());expect(point.updatedAt).toBe(nowIso());}
    for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);return{source,original,saved,expected,operations,newPoints,canonicalIds};
  }
  function previewFor(q:LaneCopyRequest){return common.humanVariantAutomationPointLaneCopyPreview(q.expectedAutomationPointLaneCopy,q.expectedSourceLane,q.expectedDestinationLane,q.pointIds,q.destinationTick);}
  function expectPreviewOracle(q:LaneCopyRequest){
    const lane=(row:LaneCopyRequest['expectedSourceLane'])=>({...structuredClone(row),points:Object.fromEntries(row.points.map(point=>[point.id,point]))})as AutomationLane,
      source=lane(q.expectedSourceLane),target=lane(q.expectedDestinationLane),before={...main(),automationLanes:{...main().automationLanes,[source.id]:source,[target.id]:target}},preview=previewFor(q),selected=new Set(q.pointIds),canonicalIds=source.pointOrder.filter(id=>selected.has(id)),
      originalPhrase=duplication.captureAutomationPhrase(source,q.pointIds),clipboard=duplication.automationClipboardFromSelection(source,q.pointIds,before),parameter=duplication.automationClipboardTarget(before,target),
      operations=operationsFor(before,source.id,q.pointIds,q.destinationTick,target.id),canonical=canonicalCopy(before,source.id,q.pointIds,q.destinationTick,target.id,operations.map(operation=>operation.point.id));
    const linked=operations.map((operation,index)=>{const{tick,value,curve,tension}=operation.point;return{sourcePointId:canonicalIds[index],tick,value,curve,...(tension===undefined?{}:{tension})};}),bySource=new Map(linked.map(point=>[point.sourcePointId,point]));
    expect(preview.sourcePointIds).toEqual(q.pointIds);expect(preview.canonicalSourcePointIds).toEqual(canonicalIds);expect(preview.proposedPoints).toEqual(q.pointIds.map(id=>bySource.get(id)));expect(preview.canonicalProposedPoints).toEqual(linked);expect(preview.sourceParameter).toEqual(clipboard.parameter);expect(preview.destinationParameter).toEqual(parameter);expect(preview.clipboardVersion).toBe(clipboard.version);
    expect(preview.sourceStartTick).toBe(originalPhrase.startTick);expect(preview.sourceEndTick).toBe(originalPhrase.endTick);expect(preview.proposedStartTick).toBe(q.destinationTick);expect(preview.proposedEndTick).toBe(q.destinationTick+(originalPhrase.endTick-originalPhrase.startTick));
    const roles=canonical.automationLanes[target.id].pointOrder.map(pointId=>Object.hasOwn(target.points,pointId)?{kind:'recorded',pointId}:{kind:'copy',sourcePointId:canonicalIds[operations.findIndex(operation=>operation.point.id===pointId)]});
    expect(preview.resultPointOrderRoles).toEqual(roles);expect(preview.canonicalTouchedPointCount).toBe(0);expect(preview.canonicalNewPointCount).toBe(q.pointIds.length);expect(preview.canonicalNewPointRevision).toBe(0);expect(preview.canonicalDestinationLaneRevisionIncrement).toBe(q.pointIds.length);return preview;
  }
  const originalAtomicWrite=persistence.atomicWriteFile;
  type Drift='point'|'unselected point'|'point creator'|'point order'|'lane target'|'lane flags'|'owner'|'nested owner'|'track order'|'device descriptor'|'parameter descriptor'|'parameter key'|'cached base'|'destination point'|'destination flags'|'destination device'|'destination range'|'Main';
  function drift(id:string,mode:Drift){
    if(mode==='Main'){changeStoredMain(p=>{p.lyrics+=' Main drift';});return;}
    const entry=privateBranch(id),p=structuredClone(mode==='cached base'?entry.base:entry.current),lane=p.automationLanes[selectedLaneId];
    if(mode==='destination point')p.automationLanes[destinationLaneId].points[p.automationLanes[destinationLaneId].pointOrder[0]].createdBy='destination drift';
    else if(mode==='destination flags')p.automationLanes[destinationLaneId].armed=!p.automationLanes[destinationLaneId].armed;
    else if(mode==='destination device')p.devices[destinationDeviceId].revision++;
    else if(mode==='destination range')p.devices[destinationDeviceId].parameters.gain.max=12;
    else if(mode==='point')lane.points[selectedPointIds[0]].value=0.99;
    else if(mode==='unselected point')lane.points[lane.pointOrder.find(key=>!selectedPointIds.includes(key))!].createdBy='peer drift';
    else if(mode==='point creator')lane.points[selectedPointIds[0]].createdBy='creator drift';
    else if(mode==='point order')lane.pointOrder.reverse();
    else if(mode==='lane target')lane.target={kind:'track',parameter:'pan'};
    else if(mode==='lane flags')lane.visible=!lane.visible;
    else if(mode==='owner')p.tracks[ownerId].name+=' drift';
    else if(mode==='nested owner')Object.values(p.tracks).find(row=>typeof row.parentId==='string')!.name+=' drift';
    else if(mode==='track order')p.trackOrder.reverse();
    else if(mode==='device descriptor')p.devices[deviceId].name+=' drift';
    else if(mode==='parameter descriptor')p.devices[deviceId].parameters.gain.max=25;
    else if(mode==='parameter key'){const parameter=p.devices[deviceId].parameters.revision;delete p.devices[deviceId].parameters.revision;p.devices[deviceId].parameters.other=parameter;}
    else p.lyrics+=' base drift';
    if(mode==='cached base')entry.base=p;else entry.current=p;
  }


  function captureCurrent(h:Awaited<ReturnType<typeof local>>){return captureFunction()(h.review,h.project,h.variant,selectedLaneId,destinationLaneId,selectedPointIds);}
  function produceCurrent(c:ReturnType<typeof captureCurrent>,h:Awaited<ReturnType<typeof local>>,destination=destinationTick){return producerFunction()(c,h.project,h.variant,destination);}
  async function commitAndCheck(){const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,preview=expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});return{q,preview,...preserved(before,(await projects.getBranch(id))!)};}

  it("[657 baseline] admits strict9 complete lane pair explicit IDs and authored absolute destination",async()=>{
    const id=await prepared(),q=await request(id);expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(q)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedAutomationPointLaneCopy','expectedSourceLane','expectedDestinationLane','pointIds','destinationTick'].sort());expect(q.pointIds).toEqual(selectedPointIds);expect(q.destinationTick).toBe(1000);
  });

  it("[657 baseline] captures detached lane pair and source originals without a destination default",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h),before=structuredClone(c);expect(c.pointIds).toEqual(selectedPointIds);expect(c.points).toEqual(selectedPointIds.map(key=>c.sourceLane.points.find(point=>point.id===key)));expect('destinationTick'in c).toBe(false);const first=produceCurrent(c,h,1000),second=produceCurrent(c,h,2000);expect(first.destinationTick).toBe(1000);expect(second.destinationTick).toBe(2000);first.pointIds.reverse();first.expectedSourceLane.points[0].createdBy='packet mutation';first.expectedDestinationLane.points.reverse();expect(c).toEqual(before);
  });

  it("[657 baseline] commits actual Main Core lane copies with persistence cache Undo and Redo",async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=main(),q=await request(id),service=projects as unknown as {applyBranchUnlocked:(variantId:string,tx:ProjectTransaction,actor:unknown,observation:unknown)=>Promise<unknown>},applied=vi.spyOn(service,'applyBranchUnlocked'),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length;expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!,oracle=preserved(before,after);expectPreviewOracle(q);const tx=applied.mock.calls[0][1];expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.operations).toEqual(oracle.operations);expect(tx.checkpointPolicy).toBe('none');expect(writes.mock.calls).toHaveLength(writeCount+1);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount+1);expect(JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()).automationLanes).toEqual(after.automationLanes);for(const key of retainedKeys.filter(key=>key!=='assets'))expect(main()[key],key).toEqual(beforeMain[key]);expect(main().automationLanes).toEqual(beforeMain.automationLanes);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);expect(await projects.undo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes).toEqual(before.automationLanes);expect(await projects.redo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes).toEqual(after.automationLanes);
  });

  it("copies track volume to zero absolute start",async()=>{
    destinationTick=0;await commitAndCheck();
  });

  it("copies track volume to the same source ticks in a distinct target",async()=>{
    destinationTick=120;await commitAndCheck();
  });

  it("copies track volume to full span ending at MAX exact tick",async()=>{
    destinationTick=Number.MAX_SAFE_INTEGER-240;await commitAndCheck();
  });

  it("copies into an empty recorded target lane",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[destinationLaneId];lane.points={};lane.pointOrder=[];});destinationTick=0;const result=await commitAndCheck();expect(result.saved.pointOrder).toHaveLength(2);
  });

  it("copies pan to pan across nested and master owners",async()=>{
    const source=Object.values(main().automationLanes).find(row=>row.trackId!==ownerId&&row.id!==destinationLaneId)!;selectLane(source.id);changeStoredMain(p=>{p.automationLanes[destinationLaneId].target={kind:'track',parameter:'pan'};});const result=await commitAndCheck();expect(result.newPoints[0].value).toBe(0.1234567890123456);
  });

  it("keeps device saved source order distinct from caller order and guards the target device",async()=>{
    devicePair();const result=await commitAndCheck();expect(result.preview.canonicalSourcePointIds).toEqual([...selectedPointIds].reverse());expect(result.preview.canonicalProposedPoints[0].tick).toBeGreaterThan(result.preview.canonicalProposedPoints[1].tick);expect(result.operations.every(operation=>operation.expectedDeviceRevision===main().devices[destinationDeviceId].revision)).toBe(true);
  });

  it("converts native gain values into a narrower supported destination range",async()=>{
    devicePair([-48,24],[-24,12]);changeStoredMain(p=>{p.automationLanes[deviceLaneId].points[selectedPointIds[0]].value=0.75;p.automationLanes[deviceLaneId].points[selectedPointIds[1]].value=0.5;});const result=await commitAndCheck();expect(result.preview.linkedValues.map(row=>row.sourceNativeValue)).toEqual([6,-12]);expect(result.preview.proposedPoints.map(row=>row.value)).toEqual([5/6,1/3]);
  });

  it("allows cross-kind device transfer for the same parameter and units",async()=>{
    devicePair();changeStoredMain(p=>{for(const[id,kind,min,max]of[[deviceId,'compressor',0.01,3],[destinationDeviceId,'gate',0.001,2]]as const){const device=p.devices[id];device.builtinKind=kind;device.parameters={release:{id:'release',name:'Recorded release',min,max,value:min,defaultValue:min,unit:'s',automatable:true}};}for(const id of[deviceLaneId,destinationLaneId]){const lane=p.automationLanes[id];if(lane.target.kind==='device')lane.target.parameterId='release';}});const result=await commitAndCheck();expect(result.preview.sourceParameter).toMatchObject({deviceKind:'compressor',parameterId:'release'});expect(result.preview.destinationParameter).toMatchObject({deviceKind:'gate',parameterId:'release'});expect(result.preview.linkedValues.map(row=>row.sourceNativeValue)).toEqual([0.6080000000000001,1.5050000000000001]);
  });

  it("retains equal-range fixed device normalized values exactly",async()=>{
    devicePair([0,0],[0,0]);changeStoredMain(p=>{p.devices[destinationDeviceId].revision=Number.MAX_SAFE_INTEGER;});const result=await commitAndCheck();expect(result.preview.proposedPoints.map(row=>row.value)).toEqual(selectedPointIds.map(id=>result.source.points[id].value));expect(result.operations.every(op=>op.expectedDeviceRevision===Number.MAX_SAFE_INTEGER)).toBe(true);
  });

  it("converts a fixed source native value into a wider range",async()=>{
    devicePair([0,0],[-24,12]);const result=await commitAndCheck();expect(result.preview.proposedPoints.every(row=>row.value===2/3)).toBe(true);
  });

  it("converts every fitting source value to zero for a fixed target",async()=>{
    devicePair([-48,24],[0,0]);changeStoredMain(p=>{for(const id of selectedPointIds)p.automationLanes[deviceLaneId].points[id].value=2/3;});const result=await commitAndCheck();expect(result.preview.proposedPoints.every(row=>row.value===0)).toBe(true);
  });

  it("pins the exact source upper endpoint before native conversion",async()=>{
    devicePair([-0.3,0.1],[-1,1]);changeStoredMain(p=>{for(const id of selectedPointIds)p.automationLanes[deviceLaneId].points[id].value=1;});const result=await commitAndCheck();expect(result.preview.linkedValues.every(row=>row.sourceNativeValue===0.1)).toBe(true);expect(result.preview.proposedPoints.every(row=>row.value===0.55)).toBe(true);
  });

  it("preserves curve and optional tension while stripping source identity and attribution",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId];lane.points[lane.pointOrder[0]].curve='hold';delete lane.points[lane.pointOrder[0]].tension;lane.points[targetId].curve='linear';lane.points[lane.pointOrder[2]].tension=-0.125;});selectedPointIds=[...main().automationLanes[laneId].pointOrder].reverse();await commitAndCheck();
  });

  it("reads MAX source metadata and old target points with the last complete target lane budget",async()=>{
    changeStoredMain(p=>{const source=p.automationLanes[laneId],target=p.automationLanes[destinationLaneId];source.revision=Number.MAX_SAFE_INTEGER;target.revision=Number.MAX_SAFE_INTEGER-2;for(const lane of[source,target])for(const point of Object.values(lane.points))point.revision=Number.MAX_SAFE_INTEGER;p.tracks[ownerId].revision=Number.MAX_SAFE_INTEGER;});await commitAndCheck();
  });

  it("preserves raw unselected source and target values with duplicate peer ticks",async()=>{
    changeStoredMain(p=>{for(const lane of[p.automationLanes[laneId],p.automationLanes[destinationLaneId]]){const point=lane.points[lane.pointOrder.at(-1)!],id=createId('raw-peer');point.value=9876.123456789;lane.points[id]={...structuredClone(point),id};lane.pointOrder.push(id);}});await commitAndCheck();
  });

  it("keeps numeric source IDs separate from server copy roles",async()=>{
    const keys=["2", "10", "1"];changeStoredMain(p=>{const lane=p.automationLanes[laneId],old=Object.values(lane.points);lane.points=Object.fromEntries(old.map((point,index)=>[keys[index],{...point,id:keys[index]}]));lane.pointOrder=[keys[1],keys[0],keys[2]];});selectedPointIds=[keys[0],keys[1]];await commitAndCheck();
  });

  it("keeps metadata-shaped source IDs separate from server copy roles",async()=>{
    const keys=["revision", "createdAt", "updatedBy"];changeStoredMain(p=>{const lane=p.automationLanes[laneId],old=Object.values(lane.points);lane.points=Object.fromEntries(old.map((point,index)=>[keys[index],{...point,id:keys[index]}]));lane.pointOrder=[keys[1],keys[0],keys[2]];});selectedPointIds=[keys[0],keys[1]];await commitAndCheck();
  });

  it("refuses same recorded lane before allocating new identities",async()=>{
    destinationLaneId=selectedLaneId;const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');expect(()=>previewFor(q)).toThrow();await refuse(q,id);expect(called).not.toHaveBeenCalled();
  });

  it("refuses track parameter mismatch before allocating new identities",async()=>{
    changeStoredMain(p=>{p.automationLanes[destinationLaneId].target={kind:'track',parameter:'pan'};});const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');expect(()=>previewFor(q)).toThrow();await refuse(q,id);expect(called).not.toHaveBeenCalled();
  });

  it("refuses device source to track target before allocating new identities",async()=>{
    selectLane(deviceLaneId);const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');expect(()=>previewFor(q)).toThrow();await refuse(q,id);expect(called).not.toHaveBeenCalled();
  });

  it("refuses track source to device target before allocating new identities",async()=>{
    devicePair();selectLane(laneId);const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');expect(()=>previewFor(q)).toThrow();await refuse(q,id);expect(called).not.toHaveBeenCalled();
  });

  it("refuses different device parameter before allocating new identities",async()=>{
    devicePair();changeStoredMain(p=>{const device=p.devices[destinationDeviceId];device.parameters.width={id:'width',name:'Width',value:1,defaultValue:1,min:0,max:2,automatable:true};const target=p.automationLanes[destinationLaneId].target;if(target.kind==='device')target.parameterId='width';});const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');expect(()=>previewFor(q)).toThrow();await refuse(q,id);expect(called).not.toHaveBeenCalled();
  });

  it("refuses native source value outside the complete target range before allocating new identities",async()=>{
    devicePair([-48,24],[-24,12]);const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');expect(()=>previewFor(q)).toThrow();await refuse(q,id);expect(called).not.toHaveBeenCalled();
  });

  it("refuses unavailable full target lane budget before allocating new identities",async()=>{
    changeStoredMain(p=>{p.automationLanes[destinationLaneId].revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');expect(()=>previewFor(q)).toThrow();await refuse(q,id);expect(called).not.toHaveBeenCalled();
  });

  it("refuses selected raw value outside normalized bounds before allocating new identities",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].points[targetId].value=1.25;});const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');expect(()=>previewFor(q)).toThrow();await refuse(q,id);expect(called).not.toHaveBeenCalled();
  });

  it("refuses selected duplicate source tick before allocating new identities",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].points[targetId].tick=p.automationLanes[laneId].points[selectedPointIds[1]].tick;});const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');expect(()=>previewFor(q)).toThrow();await refuse(q,id);expect(called).not.toHaveBeenCalled();
  });

  it("refuses first occupied target tick before allocating new identities",async()=>{
    destinationTick=10;const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');expect(()=>previewFor(q)).toThrow();await refuse(q,id);expect(called).not.toHaveBeenCalled();
  });

  it("refuses later occupied target tick after a free first copy before allocating new identities",async()=>{
    destinationTick=661;const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');expect(()=>previewFor(q)).toThrow();await refuse(q,id);expect(called).not.toHaveBeenCalled();
  });

  it("refuses copied span beyond MAX safe tick before allocating new identities",async()=>{
    destinationTick=Number.MAX_SAFE_INTEGER;const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');expect(()=>previewFor(q)).toThrow();await refuse(q,id);expect(called).not.toHaveBeenCalled();
  });

  it("withholds unsupported Main transfer capability for catalog range widening",async()=>{
    devicePair();changeStoredMain(p=>{p.devices[deviceId].parameters.gain.min=-120;});const id=await prepared(),h=await local(id),q=await request(id);expect(q.expectedAutomationPointLaneCopy.transferTargets.find(row=>row.laneId===deviceLaneId)?.parameter).toBeNull();expect(()=>captureCurrent(h)).toThrow();await refuse(q,id);
  });

  it("withholds unsupported Main transfer capability for absent builtin identity",async()=>{
    devicePair();changeStoredMain(p=>{delete p.devices[deviceId].builtinKind;});const id=await prepared(),h=await local(id),q=await request(id);expect(q.expectedAutomationPointLaneCopy.transferTargets.find(row=>row.laneId===deviceLaneId)?.parameter).toBeNull();expect(()=>captureCurrent(h)).toThrow();await refuse(q,id);
  });

  it("withholds unsupported Main transfer capability for saved nonautomatable descriptor",async()=>{
    devicePair();changeStoredMain(p=>{p.devices[deviceId].parameters.gain.automatable=false;});const id=await prepared(),h=await local(id),q=await request(id);expect(q.expectedAutomationPointLaneCopy.transferTargets.find(row=>row.laneId===deviceLaneId)?.parameter).toBeNull();expect(()=>captureCurrent(h)).toThrow();await refuse(q,id);
  });

  it("requires an explicitly recorded device parameter without materializing defaults",async()=>{
    devicePair();const id=await prepared(),h=await local(id),q=await request(id),bad=structuredClone(q),device=bad.expectedAutomationPointLaneCopy.automation.devices.find(row=>row.id===deviceId)!;device.parameters=device.parameters.filter(row=>row.key!=='gain');const review=structuredClone(h.review);review.comparison.variantAutomationPointLaneCopyContext=bad.expectedAutomationPointLaneCopy;expect(()=>captureFunction()(review,h.project,h.variant,selectedLaneId,destinationLaneId,selectedPointIds)).toThrow();await refuse(bad,id);
  });

  it("strictly refuses missing fractional unsafe nonfinite or coerced destination values",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h),q=await request(id);for(const value of[undefined,-1,1.5,Number.MAX_SAFE_INTEGER+1,NaN,Infinity,'1000',null]){const bad={...q,destinationTick:value};expect(common.HumanVariantRequestSchema.safeParse(bad).success).toBe(false);expect(()=>producerFunction()(c,h.project,h.variant,value as number)).toThrow();await refuse(bad,id);}
  });

  it("requires explicit source target and unique bounded source IDs",async()=>{
    const id=await prepared(),h=await local(id),q=await request(id);for(const ids of[undefined,[],[targetId,targetId],['unknown_point'],Array.from({length:513},(_,i)=>'point_'+i)]){expect(()=>captureFunction()(h.review,h.project,h.variant,selectedLaneId,destinationLaneId,ids as string[])).toThrow();await refuse({...q,pointIds:ids},id);}for(const source of[undefined,'unknown_lane'])expect(()=>captureFunction()(h.review,h.project,h.variant,source as string,destinationLaneId,selectedPointIds)).toThrow();for(const target of[undefined,'unknown_lane'])expect(()=>captureFunction()(h.review,h.project,h.variant,selectedLaneId,target as string,selectedPointIds)).toThrow();
  });

  it("refuses caller copy identities clipboard payload operations and extra request fields",async()=>{
    const id=await prepared(),q=await request(id);for(const extra of[{newPointIds:['chosen_id']},{clipboard:{format:'aimuse-automation'}},{operations:[]},{destination:1000}]){const bad={...q,...extra};expect(common.HumanVariantRequestSchema.safeParse(bad).success).toBe(false);await refuse(bad,id);}
  });

  it("requires all three observation frames before allocating any copy",async()=>{
    const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');for(const bad of[{...q,expectedComparison:{...q.expectedComparison,stateSha256:'f'.repeat(64)}},{...q,expectedProject:{...q.expectedProject,revision:q.expectedProject.revision+1}},{...q,expectedVariant:{...q.expectedVariant,createdAt:'2026-01-01T00:00:00.000Z'}}])await refuse(bad,id);expect(called).not.toHaveBeenCalled();
  });

  it("rejects detached source target points full context and name tampering",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);for(const change of[(x:typeof c)=>{x.points.reverse();},(x:typeof c)=>{x.points[0].createdBy+=' altered';},(x:typeof c)=>{x.sourceLane.visible=!x.sourceLane.visible;},(x:typeof c)=>{x.destinationLane.points.reverse();},(x:typeof c)=>{x.context.automation.devices[0].name+=' altered';},(x:typeof c)=>{x.context.transferTargets.reverse();},(x:typeof c)=>{x.projectName+=' altered';},(x:typeof c)=>{x.variantName+=' altered';}]){const changed=structuredClone(c);change(changed);expect(()=>produceCurrent(changed,h)).toThrow();}
  });

  it("requires own complete lane copy context without falling back to other observations",async()=>{
    const id=await prepared(),h=await local(id);delete h.review.comparison.variantAutomationPointLaneCopyContext;expect(()=>captureCurrent(h)).toThrow();
  });

  it("requires complete ordered transfer capabilities and refuses caller capability substitution",async()=>{
    devicePair();const id=await prepared(),q=await request(id);for(const mode of['missing','duplicate','extra','parameter']){const bad=structuredClone(q),rows=bad.expectedAutomationPointLaneCopy.transferTargets;if(mode==='missing')rows.pop();else if(mode==='duplicate')rows[1]=structuredClone(rows[0]);else if(mode==='extra')(rows[0]as unknown as Record<string,unknown>).extra=true;else{const row=rows.find(row=>row.laneId===deviceLaneId)!;if(row.parameter&&typeof row.parameter!=='string')row.parameter.min=-24;}if(mode!=='parameter')expect(common.HumanVariantRequestSchema.safeParse(bad).success).toBe(false);await refuse(bad,id);}
  });

  it("atomically refuses server identities colliding with an existing target identity",async()=>{
    const id=await prepared(),q=await request(id);vi.spyOn(editorHelpers,'entity').mockImplementation(()=>entity(main().automationLanes[destinationLaneId].pointOrder[0]));await refuse(q,id);
  });

  it("atomically refuses server identities repeated between new copies",async()=>{
    const id=await prepared(),q=await request(id);vi.spyOn(editorHelpers,'entity').mockImplementation(()=>entity('same_new_copy_id'));await refuse(q,id);
  });

  it("copies512 sources through saved order without altering any original",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId],template=lane.points[targetId];lane.points=Object.fromEntries(Array.from({length:512},(_,i)=>{const id='lane_copy_point_'+i;return[id,{...structuredClone(template),id,tick:i*120,value:0.5,curve:'bezier' as const}];}));lane.pointOrder=Object.keys(lane.points);});selectedPointIds=[...main().automationLanes[laneId].pointOrder].reverse();destinationTick=100000;const result=await commitAndCheck();expect(result.preview.copiedPointCount).toBe(512);
  });

  it("refuses current point drift without replacing retained bytes",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"point");await refuse(q,id);
  });

  it("refuses current unselected point drift without replacing retained bytes",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"unselected point");await refuse(q,id);
  });

  it("refuses current point creator drift without replacing retained bytes",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"point creator");await refuse(q,id);
  });

  it("refuses current point order drift without replacing retained bytes",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"point order");await refuse(q,id);
  });

  it("refuses current lane target drift without replacing retained bytes",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"lane target");await refuse(q,id);
  });

  it("refuses current lane flags drift without replacing retained bytes",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"lane flags");await refuse(q,id);
  });

  it("refuses current owner drift without replacing retained bytes",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"owner");await refuse(q,id);
  });

  it("refuses current nested owner drift without replacing retained bytes",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"nested owner");await refuse(q,id);
  });

  it("refuses current track order drift without replacing retained bytes",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"track order");await refuse(q,id);
  });

  it("refuses current device descriptor drift without replacing retained bytes",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"device descriptor");await refuse(q,id);
  });

  it("refuses current parameter descriptor drift without replacing retained bytes",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"parameter descriptor");await refuse(q,id);
  });

  it("refuses current parameter key drift without replacing retained bytes",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"parameter key");await refuse(q,id);
  });

  it("refuses current cached base drift without replacing retained bytes",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"cached base");await refuse(q,id);
  });

  it("refuses current destination point drift without replacing retained bytes",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"destination point");await refuse(q,id);
  });

  it("refuses current destination flags drift without replacing retained bytes",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"destination flags");await refuse(q,id);
  });

  it("refuses current destination device drift without replacing retained bytes",async()=>{
    devicePair();const id=await prepared(),q=await request(id);drift(id,"destination device");await refuse(q,id);
  });

  it("refuses current destination range drift without replacing retained bytes",async()=>{
    devicePair();const id=await prepared(),q=await request(id);drift(id,"destination range");await refuse(q,id);
  });

  it("refuses current Main drift without replacing retained bytes",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h),q=await request(id);drift(id,'Main');const current=main();expect(()=>producerFunction()(c,current,current.variants[id],destinationTick)).toThrow();await refuse(q,id);
  });

  it("refuses queued point drift at lane copy admission",async()=>{
    const id=await prepared(),q=await request(id),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes(),queue=(projects as unknown as {mutateProject<T>(key:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,"point");});const pending=projects.manageHumanVariants(q);await Promise.resolve();release();await held;const driftedMain=main(),driftedBranch=await projects.getBranch(id);expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });

  it("refuses queued destination range drift at lane copy admission",async()=>{
    devicePair();

        const id=await prepared(),q=await request(id),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes(),queue=(projects as unknown as {mutateProject<T>(key:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,"destination range");});const pending=projects.manageHumanVariants(q);await Promise.resolve();release();await held;const driftedMain=main(),driftedBranch=await projects.getBranch(id);expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });


  it("preserves late snapshot source point drift and retained attempted copy snapshot",async()=>{
    const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,beforeMain=main(),oldSnapshot=beforeMain.variants[id].snapshotAssetId,oldAssets=structuredClone(beforeMain.assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;let driftedMain:AIMuseProject|undefined,driftedBranch:AIMuseProject|undefined;const change=()=>{drift(id,"point");driftedMain=structuredClone(main());driftedBranch=structuredClone(privateBranch(id).current);};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(driftedMain).toBeDefined();expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(oldAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString())as AIMuseProject;preserved(before,candidate);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);
  });

  it("preserves late snapshot destination range drift and retained attempted copy snapshot",async()=>{
    devicePair();

        const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,beforeMain=main(),oldSnapshot=beforeMain.variants[id].snapshotAssetId,oldAssets=structuredClone(beforeMain.assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;let driftedMain:AIMuseProject|undefined,driftedBranch:AIMuseProject|undefined;const change=()=>{drift(id,"destination range");driftedMain=structuredClone(main());driftedBranch=structuredClone(privateBranch(id).current);};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(driftedMain).toBeDefined();expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(oldAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString())as AIMuseProject;preserved(before,candidate);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);
  });

  it("preserves late graph target owner drift and retained attempted copy snapshot",async()=>{
    const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,beforeMain=main(),oldSnapshot=beforeMain.variants[id].snapshotAssetId,oldAssets=structuredClone(beforeMain.assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;let driftedMain:AIMuseProject|undefined,driftedBranch:AIMuseProject|undefined;const change=()=>{drift(id,'owner');driftedMain=structuredClone(main());driftedBranch=structuredClone(privateBranch(id).current);};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(driftedMain).toBeDefined();expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(oldAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString())as AIMuseProject;preserved(before,candidate);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);
  });

  it("captures all123 owners and keeps every unrelated descriptor unchanged",async()=>{
    changeStoredMain(p=>{const n=123-Object.keys(p.tracks).length;for(let i=0;i<n;i++){const track=createTrack('audio','Recorded peer '+i,'#123456',HUMAN_ACTOR);track.routing.outputTrackId=masterId;p.tracks[track.id]=track;p.trackOrder.push(track.id);}});const id=await prepared(),h=await local(id),c=captureCurrent(h),before=(await projects.getBranch(id))!;expect(c.context.automation.tracks).toHaveLength(123);expect(await projects.manageHumanVariants(produceCurrent(c,h))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
});
