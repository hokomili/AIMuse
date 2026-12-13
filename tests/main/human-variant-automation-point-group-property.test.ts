import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { selectedAutomationPoints, moveAutomationPoints, automationPointsEdit } from '../../src/renderer/automation-groups';
import { applyProjectTransaction, validateProjectIntegrity, createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject, type ProjectTransaction, type AutomationLane } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantRequest, HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type PropertyRequest = Extract<HumanVariantRequest, { action: 'edit-automation-point-group' }>;
describe('trusted captured variant automation point group property', () => {
  let selectedLaneId:string, selectedPointIds:string[], primaryPointId:string, change:common.HumanVariantAutomationPointGroupPropertyChange;
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, ownerId: string, laneId: string, deviceLaneId: string, deviceId: string, targetId: string, devicePointId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-10T04:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_AUTOMATION_POINT_GROUP_PROPERTY_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-automation-point-group-property-')); await mkdir(root, { recursive: true });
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
    sourceFile = join(root, 'retained-input.bin'); await writeFile(sourceFile, Uint8Array.from([0,1,2,255]));selectedLaneId=laneId;selectedPointIds=[targetId,project.automationLanes[laneId].pointOrder[0]];primaryPointId=targetId;change={kind:'curve',value:'hold'};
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
  const prepared = async () => {validateProjectIntegrity(main());return (await projects.createBranch(projectId, 'Automation group property proposal', HUMAN_ACTOR)).variantId;};
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  async function request(id:string,chosenLane=selectedLaneId,pointIds=selectedPointIds,primary=primaryPointId,setting=change):Promise<PropertyRequest>{
    const comparison=await compare(id),branch=(await projects.getBranch(id))!,lane=branch.automationLanes[chosenLane];
    return {action:'edit-automation-point-group',...frame(id),expectedComparison:comparison.comparisonCapture,expectedAutomationPointGroupProperty:comparison.variantAutomationPointGroupPropertyContext??comparison.variantAutomationPointGroupMoveContext??comparison.variantAutomationPointEditContext??{}as PropertyRequest['expectedAutomationPointGroupProperty'],expectedLane:{...structuredClone(lane),points:Object.values(lane.points).map(row=>({...row}))},pointIds:[...pointIds],primaryPointId:primary,change:{...setting}};
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantAutomationPointGroupPropertyDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantAutomationPointGroupPropertyDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantAutomationPointGroupPropertyRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantAutomationPointGroupPropertyRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }

  const retainedKeys=['name','lyrics','settings','tracks','trackOrder','devices','clips','takeLanes','compSegments','sends','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables']as const;
  function useLane(id:string){selectedLaneId=id;const lane=main().automationLanes[id];selectedPointIds=lane.pointOrder.length>1?[lane.pointOrder[1],lane.pointOrder[0]]:[...lane.pointOrder];primaryPointId=selectedPointIds[0];}
  function operationsFor(p:AIMuseProject,id=selectedLaneId,ids=selectedPointIds,primary=primaryPointId,setting=change){
    const lane=p.automationLanes[id],target=lane.target,device=target.kind==='device'?p.devices[target.deviceId]:undefined;
    return automationPointsEdit(lane,ids,primary,setting.kind==='curve'?{curve:setting.value}:{tension:setting.value}).map(operation=>{if(operation.kind!=='automation.point.upsert')throw new Error('Expected actual Main upsert.');return{...operation,...(device?{expectedDeviceRevision:device.revision}:{})};});
  }
  function canonicalMovement(before:AIMuseProject,id=selectedLaneId,ids=selectedPointIds,primary=primaryPointId,setting=change){
    const operations=operationsFor(before,id,ids,primary,setting);if(!operations.length)return structuredClone(before);
    const tx:ProjectTransaction={id:'expected_main_automation_group_property',clientOperationId:'expected_main_automation_group_property',projectId:before.id,actor:HUMAN_ACTOR,label:'Edit automation point group property',createdAt:nowIso(),checkpointPolicy:'none',operations};return applyProjectTransaction(before,tx,{authenticatedActor:HUMAN_ACTOR}).project;
  }
  function preserved(before:AIMuseProject,after:AIMuseProject,id=selectedLaneId,ids=selectedPointIds,primary=primaryPointId,setting=change){
    const operations=operationsFor(before,id,ids,primary,setting),changed=new Set(operations.map(operation=>operation.point.id)),expected=canonicalMovement(before,id,ids,primary,setting),original=before.automationLanes[id],saved=after.automationLanes[id];expect(after.automationLanes).toEqual(expected.automationLanes);expect(saved.revision).toBe(original.revision+operations.length);expect(saved.pointOrder).toEqual(expected.automationLanes[id].pointOrder);
    for(const[key,point]of Object.entries(original.points)){const next=saved.points[key];if(!changed.has(key))expect(next).toEqual(point);else{expect(next.revision).toBe(point.revision+1);expect(next.createdAt).toBe(point.createdAt);expect(next.createdBy).toBe(point.createdBy);expect(next.updatedBy).toBe(HUMAN_ACTOR.id);expect(next.tick).toBe(point.tick);if(setting.kind==='curve')expect(next.tension).toBe(point.tension);else expect(next.curve).toBe(point.curve);}}
    for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);return{original,saved,expected,operations};
  }
  function previewFor(q:PropertyRequest){return common.humanVariantAutomationPointGroupPropertyPreview(q.expectedAutomationPointGroupProperty,q.expectedLane,q.pointIds,q.primaryPointId,q.change);}
  function expectPreviewOracle(q:PropertyRequest){
    const before={...main(),automationLanes:{...main().automationLanes,[q.expectedLane.id]:{...structuredClone(q.expectedLane),points:Object.fromEntries(q.expectedLane.points.map(point=>[point.id,point]))}as AutomationLane}},preview=previewFor(q),operations=operationsFor(before,q.expectedLane.id,q.pointIds,q.primaryPointId,q.change),canonical=canonicalMovement(before,q.expectedLane.id,q.pointIds,q.primaryPointId,q.change),lane=canonical.automationLanes[q.expectedLane.id],setting=q.change;
    const proposed=moveAutomationPoints(selectedAutomationPoints(before.automationLanes[q.expectedLane.id],q.pointIds),0,0).map(point=>({...point,...(setting.kind==='curve'?{curve:setting.value}:{tension:setting.value})}));
    expect(preview.canonicalUpdatedPointIds).toEqual(operations.map(operation=>operation.point.id));expect(preview.canonicalPointUpdates).toEqual(operations.map(operation=>operation.point));expect(preview.canonicalLaneRevisionIncrement).toBe(operations.length);expect(preview.canonicalTouchedPointCount).toBe(operations.length);expect(preview.resultPointOrder).toEqual(lane.pointOrder);expect(preview.primaryPointId).toBe(q.primaryPointId);expect(preview.change).toEqual(q.change);expect(preview.changedPointIds).toEqual(q.pointIds.filter(id=>operations.some(operation=>operation.point.id===id)));expect(preview.proposedPoints).toEqual(q.pointIds.map(sourcePointId=>{const point=proposed.find(point=>point.id===sourcePointId)!;return{sourcePointId,tick:point.tick,value:point.value,curve:point.curve,...(point.tension===undefined?{}:{tension:point.tension})};}));return preview;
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
  function captureCurrent(h:Awaited<ReturnType<typeof local>>){return captureFunction()(h.review,h.project,h.variant,selectedLaneId,selectedPointIds,primaryPointId);}
  function produceCurrent(c:ReturnType<typeof captureCurrent>,h:Awaited<ReturnType<typeof local>>,setting=change){return producerFunction()(c,h.project,h.variant,setting);}

  it("[651 baseline] admits strict9 with explicit selected primary and separately authored property",async()=>{
    const id=await prepared(),q=await request(id);expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(q)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedAutomationPointGroupProperty','expectedLane','pointIds','primaryPointId','change'].sort());expect(q.pointIds).toEqual(selectedPointIds);expect(q.primaryPointId).toBe(primaryPointId);expect(q.change).toEqual({kind:'curve',value:'hold'});
  });
  it("[651 baseline] captures explicit primary originals without stored property defaults",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h),before=structuredClone(c);expect(c.primaryPointId).toBe(primaryPointId);expect(c.primaryPoint).toEqual(c.lane.points.find(point=>point.id===primaryPointId));expect('change'in c).toBe(false);const first=produceCurrent(c,h,{kind:'curve',value:'hold'}),second=produceCurrent(c,h,{kind:'curve',value:'linear'});expect(first.change).toEqual({kind:'curve',value:'hold'});expect(second.change).toEqual({kind:'curve',value:'linear'});first.pointIds.reverse();first.expectedLane.points[0].createdBy='packet mutation';expect(c).toEqual(before);
  });
  it("[651 baseline] commits one HUMAN Main Core property transaction with persistence cache Undo and Redo",async()=>{
        const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=main(),q=await request(id),service=projects as unknown as {applyBranchUnlocked:(variantId:string,tx:ProjectTransaction,actor:unknown,observation:unknown)=>Promise<unknown>},applied=vi.spyOn(service,'applyBranchUnlocked'),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length;expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expectPreviewOracle(q);const tx=applied.mock.calls[0][1];expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.operations).toEqual(operationsFor(before));expect(tx.checkpointPolicy).toBe('none');expect(writes.mock.calls).toHaveLength(writeCount+1);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount+1);expect(JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()).automationLanes).toEqual(after.automationLanes);for(const key of retainedKeys.filter(key=>key!=='assets'))expect(main()[key],key).toEqual(beforeMain[key]);expect(main().automationLanes).toEqual(beforeMain.automationLanes);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);expect(await projects.undo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes).toEqual(before.automationLanes);expect(await projects.redo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes).toEqual(after.automationLanes);
  });
  it("applies explicit curve hold through actual Main Core ordering",async()=>{
    change={kind:'curve',value:'hold'};if(change.value==='bezier')changeStoredMain(p=>{p.automationLanes[laneId].points[targetId].curve='linear';});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("applies explicit curve linear through actual Main Core ordering",async()=>{
    change={kind:'curve',value:'linear'};if(change.value==='bezier')changeStoredMain(p=>{p.automationLanes[laneId].points[targetId].curve='linear';});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("applies explicit curve bezier through actual Main Core ordering",async()=>{
    change={kind:'curve',value:'bezier'};if(change.value==='bezier')changeStoredMain(p=>{p.automationLanes[laneId].points[targetId].curve='linear';});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("applies explicit bezier tension -1 through actual Main Core",async()=>{
    change={kind:'tension',value:-1};const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("applies explicit bezier tension -0.5 through actual Main Core",async()=>{
    change={kind:'tension',value:-0.5};const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("applies explicit bezier tension 0 through actual Main Core",async()=>{
    change={kind:'tension',value:0};const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("applies explicit bezier tension 0.125 through actual Main Core",async()=>{
    change={kind:'tension',value:0.125};const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("applies explicit bezier tension 1 through actual Main Core",async()=>{
    change={kind:'tension',value:1};const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("retains other selected curves when bezier primary exposes shared tension",async()=>{
    change={kind:'tension',value:0.75};changeStoredMain(p=>{p.automationLanes[laneId].points[selectedPointIds[1]].curve='hold';});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("refuses tension when the explicit selected primary is not bezier",async()=>{
    change={kind:'tension',value:0.75};changeStoredMain(p=>{p.automationLanes[laneId].points[primaryPointId].curve='linear';});const id=await prepared(),h=await local(id),c=captureCurrent(h),q=await request(id);expect(()=>produceCurrent(c,h)).toThrow();expect(()=>previewFor(q)).toThrow();await refuse(q,id);
  });
  it("preserves absent tension when changing only curve",async()=>{
    changeStoredMain(p=>{for(const id of selectedPointIds)delete p.automationLanes[laneId].points[id].tension;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("materializes an explicitly authored zero tension only on the absent original",async()=>{
    change={kind:'tension',value:0};changeStoredMain(p=>{const lane=p.automationLanes[laneId];delete lane.points[selectedPointIds[1]].tension;lane.points[primaryPointId].tension=0;lane.points[primaryPointId].revision=Number.MAX_SAFE_INTEGER;lane.revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id),preview=expectPreviewOracle(q);expect(preview.changedPointCount).toBe(1);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("edits device group originals without changing peer descriptors",async()=>{
    useLane(deviceLaneId);const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("edits master group originals without changing peer descriptors",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId];p.tracks[ownerId].automationLaneIds=p.tracks[ownerId].automationLaneIds.filter(id=>id!==laneId);lane.trackId=masterId;lane.target={kind:'track',parameter:'pan'};p.tracks[masterId].automationLaneIds.push(laneId);});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("edits nested group originals without changing peer descriptors",async()=>{
    change={kind:'curve',value:'linear'};const nested=Object.values(main().automationLanes).find(lane=>main().tracks[lane.trackId].parentId)!;useLane(nested.id);const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("allows a fixed declared device range and MAX device revision for curve-only edits",async()=>{
    useLane(deviceLaneId);changeStoredMain(p=>{const d=p.devices[deviceId];d.revision=Number.MAX_SAFE_INTEGER;const parameter=d.parameters.gain;parameter.max=parameter.min;parameter.value=parameter.min;parameter.defaultValue=parameter.min;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("retains literal unselected finite values and safe selected MAX ticks",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId];lane.points[lane.pointOrder[2]].value=-Number.MAX_VALUE;lane.points[primaryPointId].tick=Number.MAX_SAFE_INTEGER;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("withholds whole curve no-op without spending MAX metadata",async()=>{
    change={kind:'curve',value:'bezier'};changeStoredMain(p=>{const lane=p.automationLanes[laneId];lane.revision=Number.MAX_SAFE_INTEGER;for(const id of selectedPointIds)lane.points[id].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),h=await local(id),c=captureCurrent(h),q=await request(id),preview=expectPreviewOracle(q);expect(preview.changedPointCount).toBe(0);expect(()=>produceCurrent(c,h)).toThrow();await refuse(q,id);
  });
  it("withholds whole tension no-op without spending MAX metadata",async()=>{
    change={kind:'tension',value:0.25};changeStoredMain(p=>{const lane=p.automationLanes[laneId];lane.revision=Number.MAX_SAFE_INTEGER;for(const id of selectedPointIds)lane.points[id].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),h=await local(id),c=captureCurrent(h),q=await request(id),preview=expectPreviewOracle(q);expect(preview.changedPointCount).toBe(0);expect(()=>produceCurrent(c,h)).toThrow();await refuse(q,id);
  });
  it("refuses changed point MAX before persistence graph and history",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].points[primaryPointId].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),h=await local(id),c=captureCurrent(h),q=await request(id);expect(()=>produceCurrent(c,h)).toThrow();expect(()=>previewFor(q)).toThrow();await refuse(q,id);
  });
  it("refuses exhausted full lane budget before persistence graph and history",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),h=await local(id),c=captureCurrent(h),q=await request(id);expect(()=>produceCurrent(c,h)).toThrow();expect(()=>previewFor(q)).toThrow();await refuse(q,id);
  });
  it("admits the exact full changed lane budget",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].revision=Number.MAX_SAFE_INTEGER-2;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("withholds non-normalized selected value under the Main group contract",async()=>{
    changeStoredMain(context=>{context.automationLanes[laneId].points[primaryPointId].value=-0.1;});const id=await prepared(),h=await local(id),q=await request(id);expect(()=>captureCurrent(h)).toThrow();expect(()=>previewFor(q)).toThrow();await refuse(q,id);
  });
  it("withholds selected duplicate tick under the Main group contract",async()=>{
    changeStoredMain(context=>{const lane=context.automationLanes[laneId];lane.points[selectedPointIds[1]].tick=lane.points[primaryPointId].tick;});const id=await prepared(),h=await local(id),q=await request(id);expect(()=>captureCurrent(h)).toThrow();expect(()=>previewFor(q)).toThrow();await refuse(q,id);
  });
  it("refuses missing primary without choosing a default",async()=>{
    const id=await prepared(),h=await local(id),q=await request(id);(q as unknown as Record<string,unknown>).primaryPointId=undefined;expect(()=>captureFunction()(h.review,h.project,h.variant,selectedLaneId,selectedPointIds,undefined as unknown as string)).toThrow();await refuse(q,id);
  });
  it("refuses non-selected primary without choosing a default",async()=>{
    const id=await prepared(),h=await local(id),q=await request(id);(q as unknown as Record<string,unknown>).primaryPointId='unknown-primary';expect(()=>captureFunction()(h.review,h.project,h.variant,selectedLaneId,selectedPointIds,'unknown-primary' as unknown as string)).toThrow();await refuse(q,id);
  });
  it("refuses numeric primary without choosing a default",async()=>{
    const id=await prepared(),h=await local(id),q=await request(id);(q as unknown as Record<string,unknown>).primaryPointId=4;expect(()=>captureFunction()(h.review,h.project,h.variant,selectedLaneId,selectedPointIds,4 as unknown as string)).toThrow();await refuse(q,id);
  });
  it("refuses missing authored change without coercion or fallback",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h),q=await request(id);(q as unknown as Record<string,unknown>).change=undefined;expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);expect(()=>producerFunction()(c,h.project,h.variant,undefined as unknown as common.HumanVariantAutomationPointGroupPropertyChange)).toThrow();await refuse(q,id);
  });
  it("refuses null authored change without coercion or fallback",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h),q=await request(id);(q as unknown as Record<string,unknown>).change=null;expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);expect(()=>producerFunction()(c,h.project,h.variant,null as unknown as common.HumanVariantAutomationPointGroupPropertyChange)).toThrow();await refuse(q,id);
  });
  it("refuses unknown kind authored change without coercion or fallback",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h),q=await request(id);(q as unknown as Record<string,unknown>).change={kind:'tick',value:1};expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);expect(()=>producerFunction()(c,h.project,h.variant,{kind:'tick',value:1} as unknown as common.HumanVariantAutomationPointGroupPropertyChange)).toThrow();await refuse(q,id);
  });
  it("refuses unknown curve authored change without coercion or fallback",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h),q=await request(id);(q as unknown as Record<string,unknown>).change={kind:'curve',value:'smooth'};expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);expect(()=>producerFunction()(c,h.project,h.variant,{kind:'curve',value:'smooth'} as unknown as common.HumanVariantAutomationPointGroupPropertyChange)).toThrow();await refuse(q,id);
  });
  it("refuses string tension authored change without coercion or fallback",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h),q=await request(id);(q as unknown as Record<string,unknown>).change={kind:'tension',value:'0.5'};expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);expect(()=>producerFunction()(c,h.project,h.variant,{kind:'tension',value:'0.5'} as unknown as common.HumanVariantAutomationPointGroupPropertyChange)).toThrow();await refuse(q,id);
  });
  it("refuses unsafe tension authored change without coercion or fallback",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h),q=await request(id);(q as unknown as Record<string,unknown>).change={kind:'tension',value:1.01};expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);expect(()=>producerFunction()(c,h.project,h.variant,{kind:'tension',value:1.01} as unknown as common.HumanVariantAutomationPointGroupPropertyChange)).toThrow();await refuse(q,id);
  });
  it("refuses nonfinite tension authored change without coercion or fallback",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h),q=await request(id);(q as unknown as Record<string,unknown>).change={kind:'tension',value:Infinity};expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);expect(()=>producerFunction()(c,h.project,h.variant,{kind:'tension',value:Infinity} as unknown as common.HumanVariantAutomationPointGroupPropertyChange)).toThrow();await refuse(q,id);
  });
  it("refuses extra property authored change without coercion or fallback",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h),q=await request(id);(q as unknown as Record<string,unknown>).change={kind:'curve',value:'hold',tension:0.5};expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);expect(()=>producerFunction()(c,h.project,h.variant,{kind:'curve',value:'hold',tension:0.5} as unknown as common.HumanVariantAutomationPointGroupPropertyChange)).toThrow();await refuse(q,id);
  });
  it("pins the full captured primary original",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);c.primaryPoint.createdBy='forged creator';expect(()=>produceCurrent(c,h)).toThrow();expect(await snapshotBytes()).toBeDefined();
  });
  it("keeps explicit numeric caller primary and ascending canonical update IDs distinct",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId],a=lane.points[selectedPointIds[1]],b=lane.points[primaryPointId],keep=lane.points[lane.pointOrder[2]];lane.points={'10':{...b,id:'10'},keep:{...keep,id:'keep'},'2':{...a,id:'2'}};lane.pointOrder=['10','keep','2'];});selectedPointIds=['10','2'];primaryPointId='10';const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id),preview=expectPreviewOracle(q);expect(preview.sourcePointIds).toEqual(['10','2']);expect(preview.canonicalUpdatedPointIds).toEqual(['2','10']);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("keeps a metadata-shaped selected primary identity meaningful",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId],point=lane.points[targetId];delete lane.points[targetId];lane.points.revision={...point,id:'revision'};lane.pointOrder=lane.pointOrder.map(id=>id===targetId?'revision':id);});selectedPointIds=selectedPointIds.map(id=>id===targetId?'revision':id);primaryPointId='revision';const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("edits512 explicit IDs with a separately chosen primary and complete safe costs",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId],template=lane.points[targetId];lane.points=Object.fromEntries(Array.from({length:512},(_,i)=>{const id='property_point_'+i;return[id,{...structuredClone(template),id,tick:i*120,value:0.5,curve:'bezier' as const}];}));lane.pointOrder=Object.keys(lane.points);});selectedPointIds=[...main().automationLanes[laneId].pointOrder].reverse();primaryPointId=selectedPointIds[255];const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id),preview=expectPreviewOracle(q);expect(preview.changedPointCount).toBe(512);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("refuses same-frame point drift before all group property effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"point");await refuse(q,id);
  });
  it("refuses same-frame point creator drift before all group property effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"point creator");await refuse(q,id);
  });
  it("refuses same-frame point order drift before all group property effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"point order");await refuse(q,id);
  });
  it("refuses same-frame owner drift before all group property effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"owner");await refuse(q,id);
  });
  it("refuses same-frame device descriptor drift before all group property effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"device descriptor");await refuse(q,id);
  });
  it("refuses same-frame cached base drift before all group property effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"cached base");await refuse(q,id);
  });
  it("refuses same-frame Main drift before all group property effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,"Main");await refuse(q,id);
  });
  it("refuses queued point drift at group property admission",async()=>{
        const id=await prepared(),q=await request(id),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes(),queue=(projects as unknown as {mutateProject<T>(key:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,'point');});const pending=projects.manageHumanVariants(q);await Promise.resolve();release();await held;const driftedMain=main(),driftedBranch=await projects.getBranch(id);expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });
  it("preserves late snapshot point drift and retained attempted property snapshot",async()=>{
        const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,beforeMain=main(),oldSnapshot=beforeMain.variants[id].snapshotAssetId,oldAssets=structuredClone(beforeMain.assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;let driftedMain:AIMuseProject|undefined,driftedBranch:AIMuseProject|undefined;const change=()=>{drift(id,'point');driftedMain=structuredClone(main());driftedBranch=structuredClone(privateBranch(id).current);};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(driftedMain).toBeDefined();expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(oldAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString())as AIMuseProject;preserved(before,candidate);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);
  });
  it("preserves late graph owner drift and retained attempted property snapshot",async()=>{
        const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,beforeMain=main(),oldSnapshot=beforeMain.variants[id].snapshotAssetId,oldAssets=structuredClone(beforeMain.assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;let driftedMain:AIMuseProject|undefined,driftedBranch:AIMuseProject|undefined;const change=()=>{drift(id,'owner');driftedMain=structuredClone(main());driftedBranch=structuredClone(privateBranch(id).current);};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(driftedMain).toBeDefined();expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(oldAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString())as AIMuseProject;preserved(before,candidate);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);
  });
  it("allows only one simultaneous captured automation group property commit",async()=>{
        const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,results=await Promise.all([projects.manageHumanVariants(q),projects.manageHumanVariants(structuredClone(q))]);expect(results.map(row=>row.kind==='edit'?row.result.status:row.kind).sort()).toEqual(['committed','conflict']);preserved(before,(await projects.getBranch(id))!);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls+1);
  });
  it("captures all123 complete property owners and preserves every peer descriptor",async()=>{
        changeStoredMain(p=>{const n=123-Object.keys(p.tracks).length;for(let i=0;i<n;i++){const track=createTrack('audio','Recorded peer '+i,'#123456',HUMAN_ACTOR);track.routing.outputTrackId=masterId;p.tracks[track.id]=track;p.trackOrder.push(track.id);}});const id=await prepared(),h=await local(id),c=captureCurrent(h),before=(await projects.getBranch(id))!;expect(c.context.tracks).toHaveLength(123);expect(await projects.manageHumanVariants(producerFunction()(c,h.project,h.variant,change))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("retains complete persisted group property after branch cache eviction",async()=>{
        const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);(projects as unknown as {branches:Map<string,unknown>}).branches.delete(id);expect((await projects.getBranch(id))!.automationLanes).toEqual(after.automationLanes);
  });
});
