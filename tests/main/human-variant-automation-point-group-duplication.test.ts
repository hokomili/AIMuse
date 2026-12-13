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

type DuplicationRequest = Extract<HumanVariantRequest, { action: 'duplicate-automation-points' }>;
describe('trusted captured variant automation point group duplication', () => {
  let selectedLaneId:string, selectedPointIds:string[], destinationTick:number;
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
    evidenceRoot = process.env.AIMUSE_VARIANT_AUTOMATION_POINT_GROUP_DUPLICATION_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-automation-point-group-duplication-')); await mkdir(root, { recursive: true });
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
      parameters: { gain: { id: 'gain', name: 'Recorded gain &🙂', value: -2, defaultValue: 0, min: -120, max: 24, unit: 'dB', automatable: true },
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
  const prepared = async () => {validateProjectIntegrity(main());return (await projects.createBranch(projectId, 'Automation group duplication proposal', HUMAN_ACTOR)).variantId;};
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  async function request(id:string,chosenLane=selectedLaneId,pointIds=selectedPointIds,destination=destinationTick):Promise<DuplicationRequest>{
    const comparison=await compare(id),branch=(await projects.getBranch(id))!,lane=branch.automationLanes[chosenLane];
    return {action:'duplicate-automation-points',...frame(id),expectedComparison:comparison.comparisonCapture,expectedAutomationPointGroupDuplication:comparison.variantAutomationPointGroupDuplicationContext??comparison.variantAutomationPointGroupMoveContext??comparison.variantAutomationPointEditContext??{}as DuplicationRequest['expectedAutomationPointGroupDuplication'],expectedLane:{...structuredClone(lane),points:Object.values(lane.points).map(row=>({...row}))},pointIds:[...pointIds],destinationTick:destination};
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantAutomationPointGroupDuplicationDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantAutomationPointGroupDuplicationDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantAutomationPointGroupDuplicationRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantAutomationPointGroupDuplicationRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }


  const retainedKeys=['name','lyrics','settings','tracks','trackOrder','devices','clips','takeLanes','compSegments','sends','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables']as const;
  function useLane(id:string){selectedLaneId=id;const lane=main().automationLanes[id];selectedPointIds=lane.pointOrder.length>1?[lane.pointOrder[1],lane.pointOrder[0]]:[...lane.pointOrder];}
  function operationsFor(p:AIMuseProject,id=selectedLaneId,ids=selectedPointIds,destination=destinationTick,assignedIds?:string[]){
    const lane=p.automationLanes[id],target=lane.target,device=target.kind==='device'?p.devices[target.deviceId]:undefined;
    const copied=duplication.duplicateAutomationPhrase(lane,duplication.captureAutomationPhrase(lane,ids),String(destination));
    return copied.operations.map((operation,index)=>({...operation,point:{...operation.point,...(assignedIds?{id:assignedIds[index]}:{})},...(device?{expectedDeviceRevision:device.revision}:{})}));
  }
  function canonicalDuplication(before:AIMuseProject,id=selectedLaneId,ids=selectedPointIds,destination=destinationTick,assignedIds?:string[]){
    const operations=operationsFor(before,id,ids,destination,assignedIds);
    const tx:ProjectTransaction={id:'expected_main_automation_group_duplication',clientOperationId:'expected_main_automation_group_duplication',projectId:before.id,actor:HUMAN_ACTOR,label:'Duplicate automation points',createdAt:nowIso(),checkpointPolicy:'none',operations};
    return applyProjectTransaction(before,tx,{authenticatedActor:HUMAN_ACTOR}).project;
  }
  function preserved(before:AIMuseProject,after:AIMuseProject,id=selectedLaneId,ids=selectedPointIds,destination=destinationTick){
    const original=before.automationLanes[id],saved=after.automationLanes[id],newPoints=Object.values(saved.points).filter(point=>!Object.hasOwn(original.points,point.id)),selected=new Set(ids),canonicalIds=original.pointOrder.filter(key=>selected.has(key)),start=Math.min(...ids.map(key=>original.points[key].tick));
    expect(newPoints).toHaveLength(ids.length);
    const assignedIds=canonicalIds.map(key=>{const tick=destination+(original.points[key].tick-start),matches=newPoints.filter(point=>point.tick===tick);expect(matches).toHaveLength(1);return matches[0].id;});
    const operations=operationsFor(before,id,ids,destination,assignedIds),expected=canonicalDuplication(before,id,ids,destination,assignedIds);
    expect(after.automationLanes).toEqual(expected.automationLanes);expect(saved.revision).toBe(original.revision+ids.length);expect(saved.pointOrder).toEqual(expected.automationLanes[id].pointOrder);
    for(const[key,point]of Object.entries(original.points))expect(saved.points[key]).toEqual(point);
    for(const point of newPoints){expect(point.revision).toBe(0);expect(point.createdBy).toBe(HUMAN_ACTOR.id);expect(point.updatedBy).toBe(HUMAN_ACTOR.id);expect(point.createdAt).toBe(nowIso());expect(point.updatedAt).toBe(nowIso());expect(Object.hasOwn(original.points,point.id)).toBe(false);}
    for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);return{original,saved,expected,operations,newPoints,canonicalIds};
  }
  function previewFor(q:DuplicationRequest){return common.humanVariantAutomationPointGroupDuplicationPreview(q.expectedAutomationPointGroupDuplication,q.expectedLane,q.pointIds,q.destinationTick);}
  function expectPreviewOracle(q:DuplicationRequest){
    const original={...structuredClone(q.expectedLane),points:Object.fromEntries(q.expectedLane.points.map(point=>[point.id,point]))}as AutomationLane,before={...main(),automationLanes:{...main().automationLanes,[original.id]:original}},preview=previewFor(q),selected=new Set(q.pointIds),canonicalIds=original.pointOrder.filter(id=>selected.has(id)),phrase=duplication.captureAutomationPhrase(original,q.pointIds),operations=operationsFor(before,original.id,q.pointIds,q.destinationTick),canonical=canonicalDuplication(before,original.id,q.pointIds,q.destinationTick,operations.map(operation=>operation.point.id));
    const linked=operations.map((operation,index)=>{const{tick,value,curve,tension}=operation.point;return{sourcePointId:canonicalIds[index],tick,value,curve,...(tension===undefined?{}:{tension})};}),bySource=new Map(linked.map(point=>[point.sourcePointId,point]));
    expect(preview.sourcePointIds).toEqual(q.pointIds);expect(preview.canonicalSourcePointIds).toEqual(canonicalIds);expect(preview.proposedPoints).toEqual(q.pointIds.map(id=>bySource.get(id)));expect(preview.canonicalProposedPoints).toEqual(linked);expect(preview.sourceStartTick).toBe(phrase.startTick);expect(preview.sourceEndTick).toBe(phrase.endTick);expect(preview.proposedStartTick).toBe(q.destinationTick);expect(preview.proposedEndTick).toBe(q.destinationTick+(phrase.endTick-phrase.startTick));
    const roles=canonical.automationLanes[original.id].pointOrder.map(pointId=>Object.hasOwn(original.points,pointId)?{kind:'recorded',pointId}:{kind:'copy',sourcePointId:canonicalIds[operations.findIndex(operation=>operation.point.id===pointId)]});
    expect(preview.resultPointOrderRoles).toEqual(roles);expect(preview.canonicalTouchedPointCount).toBe(0);expect(preview.canonicalNewPointCount).toBe(q.pointIds.length);expect(preview.canonicalNewPointRevision).toBe(0);expect(preview.canonicalLaneRevisionIncrement).toBe(q.pointIds.length);return preview;
  }
  const originalAtomicWrite=persistence.atomicWriteFile;
  type Drift='point'|'unselected point'|'point creator'|'point order'|'lane target'|'lane flags'|'owner'|'nested owner'|'track order'|'device descriptor'|'parameter descriptor'|'parameter key'|'cached base'|'Main';
  function drift(id:string,mode:Drift){
    if(mode==='Main'){changeStoredMain(p=>{p.lyrics+=' Main drift';});return;}
    const entry=privateBranch(id),p=structuredClone(mode==='cached base'?entry.base:entry.current),lane=p.automationLanes[selectedLaneId];
    if(mode==='point')lane.points[selectedPointIds[0]].value=0.99;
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

  function captureCurrent(h:Awaited<ReturnType<typeof local>>){return captureFunction()(h.review,h.project,h.variant,selectedLaneId,selectedPointIds);}
  function produceCurrent(c:ReturnType<typeof captureCurrent>,h:Awaited<ReturnType<typeof local>>,destination=destinationTick){return producerFunction()(c,h.project,h.variant,destination);}

  it("[653 baseline] admits strict8 full originals explicit IDs and authored absolute destination",async()=>{
    const id=await prepared(),q=await request(id);expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(q)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedAutomationPointGroupDuplication','expectedLane','pointIds','destinationTick'].sort());expect(q.pointIds).toEqual(selectedPointIds);expect(q.destinationTick).toBe(1000);
  });

  it("[653 baseline] captures detached source originals without a stored destination default",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h),before=structuredClone(c);expect(c.pointIds).toEqual(selectedPointIds);expect(c.points).toEqual(selectedPointIds.map(key=>c.lane.points.find(point=>point.id===key)));expect('destinationTick'in c).toBe(false);const first=produceCurrent(c,h,1000),second=produceCurrent(c,h,2000);expect(first.destinationTick).toBe(1000);expect(second.destinationTick).toBe(2000);first.pointIds.reverse();first.expectedLane.points[0].createdBy='packet mutation';expect(c).toEqual(before);
  });

  it("[653 baseline] commits actual Main Core copies with persistence cache Undo and Redo",async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=main(),q=await request(id),service=projects as unknown as {applyBranchUnlocked:(variantId:string,tx:ProjectTransaction,actor:unknown,observation:unknown)=>Promise<unknown>},applied=vi.spyOn(service,'applyBranchUnlocked'),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length;expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!,oracle=preserved(before,after);expectPreviewOracle(q);const tx=applied.mock.calls[0][1];expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.operations).toEqual(oracle.operations);expect(tx.checkpointPolicy).toBe('none');expect(writes.mock.calls).toHaveLength(writeCount+1);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount+1);expect(JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()).automationLanes).toEqual(after.automationLanes);for(const key of retainedKeys.filter(key=>key!=='assets'))expect(main()[key],key).toEqual(beforeMain[key]);expect(main().automationLanes).toEqual(beforeMain.automationLanes);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);expect(await projects.undo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes).toEqual(before.automationLanes);expect(await projects.redo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes).toEqual(after.automationLanes);
  });

  it("copies to zero absolute start",async()=>{
    destinationTick=0;const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("copies to overlapping source span with every exact tick free",async()=>{
    destinationTick=121;const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("copies to full span ending at MAX exact tick",async()=>{
    destinationTick=Number.MAX_SAFE_INTEGER-240;const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("keeps device source saved order distinct from caller order and Core sorted copies",async()=>{
    useLane(deviceLaneId);const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,preview=expectPreviewOracle(q);expect(preview.canonicalSourcePointIds).toEqual([...selectedPointIds].reverse());expect(preview.canonicalProposedPoints[0].tick).toBeGreaterThan(preview.canonicalProposedPoints[1].tick);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const oracle=preserved(before,(await projects.getBranch(id))!);expect(oracle.operations.every(operation=>operation.expectedDeviceRevision===before.devices[deviceId].revision)).toBe(true);
  });

  it("copies one nested owner point with exact raw musical precision",async()=>{
    const lane=Object.values(main().automationLanes).find(row=>row.trackId!==ownerId)!;useLane(lane.id);const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("copies explicit master automation while preserving every owner descriptor",async()=>{
    changeStoredMain(p=>{const id='master_duplication_lane',pointId='master_duplication_point';p.automationLanes[id]={...entity(id),trackId:masterId,target:{kind:'track',parameter:'pan'},armed:false,visible:true,points:{[pointId]:{...entity(pointId),tick:0,value:0.125,curve:'linear'}},pointOrder:[pointId]};p.tracks[masterId].automationLaneIds.push(id);});useLane('master_duplication_lane');const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("preserves hold linear bezier and absent tension exactly in new musical values",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId];lane.points[lane.pointOrder[0]].curve='hold';delete lane.points[lane.pointOrder[0]].tension;lane.points[targetId].curve='linear';lane.points[lane.pointOrder[2]].tension=-0.125;});selectedPointIds=[...main().automationLanes[laneId].pointOrder].reverse();const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("copies MAX source metadata while using the last complete safe lane budget",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId];lane.revision=Number.MAX_SAFE_INTEGER-2;for(const point of Object.values(lane.points))point.revision=Number.MAX_SAFE_INTEGER;p.tracks[ownerId].revision=Number.MAX_SAFE_INTEGER;p.devices[deviceId].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("accepts fixed device range and MAX device guard without converting normalized values",async()=>{
    useLane(deviceLaneId);changeStoredMain(p=>{const device=p.devices[deviceId],parameter=device.parameters.gain;device.revision=Number.MAX_SAFE_INTEGER;parameter.max=parameter.min;parameter.value=parameter.min;parameter.defaultValue=parameter.min;});const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("preserves unselected raw finite values and duplicate peer ticks literally",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId],point=lane.points[lane.pointOrder[2]];point.value=9876.123456789;const id='unselected_same_tick';lane.points[id]={...structuredClone(point),id};lane.pointOrder.push(id);});const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("keeps numeric source IDs distinct from server copy roles",async()=>{
    const keys=["2", "10", "1"];changeStoredMain(p=>{const lane=p.automationLanes[laneId],old=Object.values(lane.points);lane.points=Object.fromEntries(old.map((point,index)=>[keys[index],{...point,id:keys[index]}]));lane.pointOrder=[keys[1],keys[0],keys[2]];});selectedPointIds=[keys[0],keys[1]];const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("keeps metadata-shaped source IDs distinct from server copy roles",async()=>{
    const keys=["revision", "createdAt", "updatedBy"];changeStoredMain(p=>{const lane=p.automationLanes[laneId],old=Object.values(lane.points);lane.points=Object.fromEntries(old.map((point,index)=>[keys[index],{...point,id:keys[index]}]));lane.pointOrder=[keys[1],keys[0],keys[2]];});selectedPointIds=[keys[0],keys[1]];const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("refuses unavailable complete lane budget before new identity allocation",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');expect(()=>previewFor(q)).toThrow();await refuse(q,id);expect(called).not.toHaveBeenCalled();
  });

  it("refuses selected raw value outside normalized bounds before new identity allocation",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].points[targetId].value=1.25;});const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');expect(()=>previewFor(q)).toThrow();await refuse(q,id);expect(called).not.toHaveBeenCalled();
  });

  it("refuses selected duplicate source tick before new identity allocation",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].points[targetId].tick=p.automationLanes[laneId].points[selectedPointIds[1]].tick;});const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');expect(()=>previewFor(q)).toThrow();await refuse(q,id);expect(called).not.toHaveBeenCalled();
  });

  it("refuses source ticks stay occupied before new identity allocation",async()=>{
    destinationTick=120;const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');expect(()=>previewFor(q)).toThrow();await refuse(q,id);expect(called).not.toHaveBeenCalled();
  });

  it("refuses later copy collides after a free first destination before new identity allocation",async()=>{
    destinationTick=480;const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');expect(()=>previewFor(q)).toThrow();await refuse(q,id);expect(called).not.toHaveBeenCalled();
  });

  it("refuses full copied span overflows safe ticks before new identity allocation",async()=>{
    destinationTick=Number.MAX_SAFE_INTEGER;const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');expect(()=>previewFor(q)).toThrow();await refuse(q,id);expect(called).not.toHaveBeenCalled();
  });

  it("strictly refuses missing fractional unsafe nonfinite or coerced destination values",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h),q=await request(id);for(const value of[undefined,-1,1.5,Number.MAX_SAFE_INTEGER+1,NaN,Infinity,'1000',null]){const bad={...q,destinationTick:value};expect(common.HumanVariantRequestSchema.safeParse(bad).success).toBe(false);expect(()=>producerFunction()(c,h.project,h.variant,value as number)).toThrow();await refuse(bad,id);}
  });

  it("strictly refuses absent duplicate unknown or oversized source ID selections",async()=>{
    const id=await prepared(),h=await local(id),q=await request(id);for(const ids of[undefined,[],[targetId,targetId],['unknown_point'],Array.from({length:513},(_,i)=>'point_'+i)]){const bad={...q,pointIds:ids};expect(()=>captureFunction()(h.review,h.project,h.variant,selectedLaneId,ids as string[])).toThrow();await refuse(bad,id);}
  });

  it("refuses caller-authored copy IDs operation lists or extra request fields",async()=>{
    const id=await prepared(),q=await request(id);for(const extra of[{pointIdsToCreate:['chosen_id']},{operations:[]},{destination:1000},{point:{id:'chosen_id',tick:1000,value:0.5,curve:'hold'}}]){const bad={...q,...extra};expect(common.HumanVariantRequestSchema.safeParse(bad).success).toBe(false);await refuse(bad,id);}
  });

  it("requires all three current observation frames before allocating copies",async()=>{
    const id=await prepared(),q=await request(id),called=vi.spyOn(duplication,'duplicateAutomationPhrase');for(const bad of[{...q,expectedComparison:{...q.expectedComparison,stateSha256:'f'.repeat(64)}},{...q,expectedProject:{...q.expectedProject,revision:q.expectedProject.revision+1}},{...q,expectedVariant:{...q.expectedVariant,createdAt:'2026-01-01T00:00:00.000Z'}}])await refuse(bad,id);expect(called).not.toHaveBeenCalled();
  });

  it("rejects detached capture point names lane or context tampering",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);for(const change of[(x:typeof c)=>{x.points.reverse();},(x:typeof c)=>{x.points[0].createdBy+=' altered';},(x:typeof c)=>{x.lane.visible=!x.lane.visible;},(x:typeof c)=>{x.context.devices[0].name+=' altered';},(x:typeof c)=>{x.projectName+=' altered';},(x:typeof c)=>{x.variantName+=' altered';}]){const changed=structuredClone(c);change(changed);expect(()=>produceCurrent(changed,h)).toThrow();}expect(main().automationLanes[laneId].pointOrder).toHaveLength(3);
  });

  it("requires explicit complete duplication context without falling back to other observations",async()=>{
    const id=await prepared(),h=await local(id);delete h.review.comparison.variantAutomationPointGroupDuplicationContext;expect(()=>captureCurrent(h)).toThrow();
  });

  it("refuses unavailable target parameter or reversed captured range without normalization",async()=>{
    useLane(deviceLaneId);const id=await prepared(),h=await local(id),q=await request(id);for(const mode of['missing','reversed']){const bad=structuredClone(q),device=bad.expectedAutomationPointGroupDuplication.devices.find(row=>row.id===deviceId)!;if(mode==='missing')device.parameters=device.parameters.filter(row=>row.key!=='gain');else device.parameters.find(row=>row.key==='gain')!.parameter.min=25;const review=structuredClone(h.review);review.comparison.variantAutomationPointGroupDuplicationContext=bad.expectedAutomationPointGroupDuplication;expect(()=>captureFunction()(review,h.project,h.variant,selectedLaneId,selectedPointIds)).toThrow();await refuse(bad,id);}
  });

  it("atomically refuses server IDs colliding with a source identity",async()=>{
    const id=await prepared(),q=await request(id);vi.spyOn(editorHelpers,'entity').mockImplementation(()=>entity(selectedPointIds[0]));await refuse(q,id);
  });

  it("atomically refuses server IDs repeated between new copies",async()=>{
    const id=await prepared(),q=await request(id);vi.spyOn(editorHelpers,'entity').mockImplementation(()=>entity('same_new_copy_id'));await refuse(q,id);
  });

  it("copies512 IDs through saved source order while preserving every original",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId],template=lane.points[targetId];lane.points=Object.fromEntries(Array.from({length:512},(_,i)=>{const id='duplication_point_'+i;return[id,{...structuredClone(template),id,tick:i*120,value:0.5,curve:'bezier' as const}];}));lane.pointOrder=Object.keys(lane.points);});selectedPointIds=[...main().automationLanes[laneId].pointOrder].reverse();destinationTick=100000;const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id),preview=expectPreviewOracle(q);expect(preview.duplicatedPointCount).toBe(512);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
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

  it("refuses current Main drift without replacing retained bytes",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h),q=await request(id);drift(id,"Main");const current=main();expect(()=>producerFunction()(c,current,current.variants[id],destinationTick)).toThrow();await refuse(q,id);
  });

  it("refuses queued point drift at group duplication admission",async()=>{

        const id=await prepared(),q=await request(id),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes(),queue=(projects as unknown as {mutateProject<T>(key:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,'point');});const pending=projects.manageHumanVariants(q);await Promise.resolve();release();await held;const driftedMain=main(),driftedBranch=await projects.getBranch(id);expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });

  it("refuses queued Main drift at group duplication admission",async()=>{

        const id=await prepared(),q=await request(id),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes(),queue=(projects as unknown as {mutateProject<T>(key:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,'Main');});const pending=projects.manageHumanVariants(q);await Promise.resolve();release();await held;const driftedMain=main(),driftedBranch=await projects.getBranch(id);expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });

  it("preserves late snapshot point drift and retained attempted duplication snapshot",async()=>{

        const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,beforeMain=main(),oldSnapshot=beforeMain.variants[id].snapshotAssetId,oldAssets=structuredClone(beforeMain.assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;let driftedMain:AIMuseProject|undefined,driftedBranch:AIMuseProject|undefined;const change=()=>{drift(id,'point');driftedMain=structuredClone(main());driftedBranch=structuredClone(privateBranch(id).current);};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(driftedMain).toBeDefined();expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(oldAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString())as AIMuseProject;preserved(before,candidate);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);
  });

  it("preserves late graph owner drift and retained attempted duplication snapshot",async()=>{

        const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,beforeMain=main(),oldSnapshot=beforeMain.variants[id].snapshotAssetId,oldAssets=structuredClone(beforeMain.assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;let driftedMain:AIMuseProject|undefined,driftedBranch:AIMuseProject|undefined;const change=()=>{drift(id,'owner');driftedMain=structuredClone(main());driftedBranch=structuredClone(privateBranch(id).current);};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(driftedMain).toBeDefined();expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(oldAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString())as AIMuseProject;preserved(before,candidate);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);
  });

  it("captures all123 owners and retains every unrelated descriptor",async()=>{
    changeStoredMain(p=>{const n=123-Object.keys(p.tracks).length;for(let i=0;i<n;i++){const track=createTrack('audio','Recorded peer '+i,'#123456',HUMAN_ACTOR);track.routing.outputTrackId=masterId;p.tracks[track.id]=track;p.trackOrder.push(track.id);}});const id=await prepared(),h=await local(id),c=captureCurrent(h),before=(await projects.getBranch(id))!;expect(c.context.tracks).toHaveLength(123);expect(await projects.manageHumanVariants(produceCurrent(c,h))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
});
