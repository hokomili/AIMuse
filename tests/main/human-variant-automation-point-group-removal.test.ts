import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { selectedAutomationPoints, automationPointsDelete } from '../../src/renderer/automation-groups';
import { applyProjectTransaction, validateProjectIntegrity, createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject, type ProjectTransaction, type AutomationLane } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantRequest, HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type RemovalRequest = Extract<HumanVariantRequest, { action: 'delete-automation-points' }>;
describe('trusted captured variant automation point group removal', () => {
  let selectedLaneId:string, selectedPointIds:string[];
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
    evidenceRoot = process.env.AIMUSE_VARIANT_AUTOMATION_POINT_GROUP_REMOVAL_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-automation-point-group-removal-')); await mkdir(root, { recursive: true });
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
    const original = { ...entity(targetId), revision: 2, createdBy: 'original-point-creator', updatedBy: 'original-point-editor', tick: 360, value: -2.123456789012345, curve: 'bezier' as const, tension: 0.25 };
    laneId = createId('lane'); project.automationLanes[laneId] = { ...entity(laneId), revision: 4, trackId: owner.id, target: { kind: 'track', parameter: 'gainDb' }, armed: true, visible: false,
      points: { [firstId]: { ...original, id: firstId, tick: 120, createdBy: 'peer-before', revision: 1 }, [targetId]: original, [lastId]: { ...original, id: lastId, tick: 720, createdBy: 'peer-after', revision: 3 } }, pointOrder: [firstId, targetId, lastId] };
    deviceLaneId = createId('lane'); devicePointId = createId('point'); project.automationLanes[deviceLaneId] = { ...entity(deviceLaneId), trackId: owner.id, target: { kind: 'device', deviceId, parameterId: 'gain' }, armed: false, visible: true, bypassed: false,
      points: { [devicePointId]: { ...original, id: devicePointId } }, pointOrder: [devicePointId] };
    const deviceLane=project.automationLanes[deviceLaneId],deviceSecondId=createId('point'),deviceKeepId=createId('point');deviceLane.points[deviceSecondId]={...original,id:deviceSecondId,tick:120,value:Number.MAX_VALUE,curve:'hold'};deviceLane.points[deviceKeepId]={...original,id:deviceKeepId,tick:901,value:Number.MIN_VALUE,curve:'linear'};deviceLane.pointOrder.push(deviceSecondId,deviceKeepId);
    owner.automationLaneIds = [deviceLaneId, laneId];
    const nestedLaneId = createId('lane'), nestedPointId = createId('point'); project.automationLanes[nestedLaneId] = { ...entity(nestedLaneId), trackId: child.id, target: { kind: 'track', parameter: 'pan' }, armed: false, visible: true,
      points: { [nestedPointId]: { ...entity(nestedPointId), tick: 0, value: 0.1234567890123456, curve: 'hold' } }, pointOrder: [nestedPointId] }; child.automationLaneIds = [nestedLaneId];
    sourceFile = join(root, 'retained-input.bin'); await writeFile(sourceFile, Uint8Array.from([0,1,2,255]));selectedLaneId=laneId;selectedPointIds=[targetId,project.automationLanes[laneId].pointOrder[0]];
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
  const prepared = async () => {validateProjectIntegrity(main());return (await projects.createBranch(projectId, 'Automation group proposal', HUMAN_ACTOR)).variantId;};
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  async function request(id:string,chosenLane=selectedLaneId,pointIds=selectedPointIds):Promise<RemovalRequest>{
    const comparison=await compare(id),branch=(await projects.getBranch(id))!,lane=branch.automationLanes[chosenLane];
    return {action:'delete-automation-points',...frame(id),expectedComparison:comparison.comparisonCapture,expectedAutomationPointGroupRemoval:comparison.variantAutomationPointGroupRemovalContext??comparison.variantAutomationPointEditContext??{}as RemovalRequest['expectedAutomationPointGroupRemoval'],expectedLane:{...structuredClone(lane),points:Object.values(lane.points).map(row=>({...row}))},pointIds:[...pointIds]};
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantAutomationPointGroupRemovalDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantAutomationPointGroupRemovalDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantAutomationPointGroupRemovalRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantAutomationPointGroupRemovalRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }
  const retainedKeys=['name','lyrics','settings','tracks','trackOrder','devices','clips','takeLanes','compSegments','sends','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables']as const;
  function useLane(id:string){selectedLaneId=id;const lane=main().automationLanes[id];selectedPointIds=lane.pointOrder.length>1?[lane.pointOrder[1],lane.pointOrder[0]]:[...lane.pointOrder];}
  function operationsFor(p:AIMuseProject,id=selectedLaneId,ids=selectedPointIds){const lane=p.automationLanes[id],target=lane.target,device=target.kind==='device'?p.devices[target.deviceId]:undefined;return automationPointsDelete(lane,ids).map(operation=>({...operation,...(device?{expectedDeviceRevision:device.revision}:{})}));}
  function canonicalRemoval(before:AIMuseProject,id=selectedLaneId,ids=selectedPointIds){const tx:ProjectTransaction={id:'expected_main_automation_group_removal',clientOperationId:'expected_main_automation_group_removal',projectId:before.id,actor:HUMAN_ACTOR,label:'Delete automation points',createdAt:nowIso(),checkpointPolicy:'none',operations:operationsFor(before,id,ids)};return applyProjectTransaction(before,tx,{authenticatedActor:HUMAN_ACTOR}).project;}
  function preserved(before:AIMuseProject,after:AIMuseProject,id=selectedLaneId,ids=selectedPointIds){
    const expected=canonicalRemoval(before,id,ids),original=before.automationLanes[id],saved=after.automationLanes[id];expect(after.automationLanes).toEqual(expected.automationLanes);expect(saved.revision).toBe(original.revision+ids.length);expect(saved.pointOrder).toEqual(original.pointOrder.filter(key=>!ids.includes(key)));expect(saved.updatedBy).toBe(HUMAN_ACTOR.id);
    for(const[key,point]of Object.entries(original.points))if(!ids.includes(key))expect(saved.points[key]).toEqual(point);else expect(Object.hasOwn(saved.points,key)).toBe(false);
    for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);return{original,saved,expected};
  }
  function previewFor(q:RemovalRequest){return common.humanVariantAutomationPointGroupRemovalPreview(q.expectedLane,q.pointIds);}
  function expectPreviewOracle(q:RemovalRequest){
    const before={...main(),automationLanes:{...main().automationLanes,[q.expectedLane.id]:{...structuredClone(q.expectedLane),points:Object.fromEntries(q.expectedLane.points.map(point=>[point.id,point]))}as AutomationLane}},preview=previewFor(q),canonical=canonicalRemoval(before,q.expectedLane.id,q.pointIds),lane=canonical.automationLanes[q.expectedLane.id],ids=selectedAutomationPoints(before.automationLanes[q.expectedLane.id],q.pointIds).map(point=>point.id);
    expect(preview.canonicalRemovedPointIds).toEqual(ids);expect(preview.canonicalLaneRevisionIncrement).toBe(ids.length);expect(preview.canonicalTouchedPointCount).toBe(0);expect(preview.remainingPoints).toEqual(Object.values(lane.points));expect(preview.remainingPointOrder).toEqual(lane.pointOrder);expect(preview.remainingPointCount).toBe(Object.keys(lane.points).length);expect(preview.removedPointOriginals).toEqual(ids.map(id=>q.expectedLane.points.find(point=>point.id===id)));
    return preview;
  }

  const originalAtomicWrite=persistence.atomicWriteFile;
  type Drift='point'|'unselected point'|'point creator'|'point order'|'lane target'|'lane flags'|'owner'|'nested owner'|'track order'|'device descriptor'|'parameter descriptor'|'parameter key'|'cached base'|'Main';
  function drift(id:string,mode:Drift){
    if(mode==='Main'){changeStoredMain(p=>{p.lyrics+=' Main drift';});return;}
    const entry=privateBranch(id),p=structuredClone(mode==='cached base'?entry.base:entry.current),lane=p.automationLanes[selectedLaneId];
    if(mode==='point')lane.points[selectedPointIds[0]].value=99;
    else if(mode==='unselected point')lane.points[lane.pointOrder.find(key=>!selectedPointIds.includes(key))!].createdBy='peer drift';
    else if(mode==='point creator')lane.points[selectedPointIds[0]].createdBy='creator drift';
    else if(mode==='point order')lane.pointOrder.reverse();
    else if(mode==='lane target')lane.target={kind:'track',parameter:'pan'};
    else if(mode==='lane flags')lane.visible=!lane.visible;
    else if(mode==='owner')p.tracks[ownerId].name+=' drift';
    else if(mode==='nested owner')Object.values(p.tracks).find(row=>row.parentId!==undefined)!.name+=' drift';
    else if(mode==='track order')p.trackOrder.reverse();
    else if(mode==='device descriptor')p.devices[deviceId].name+=' drift';
    else if(mode==='parameter descriptor')p.devices[deviceId].parameters.gain.max=25;
    else if(mode==='parameter key'){const parameter=p.devices[deviceId].parameters.revision;delete p.devices[deviceId].parameters.revision;p.devices[deviceId].parameters.other=parameter;}
    else p.lyrics+=' base drift';
    if(mode==='cached base')entry.base=p;else entry.current=p;
  }
  function captureCurrent(h:Awaited<ReturnType<typeof local>>){return captureFunction()(h.review,h.project,h.variant,selectedLaneId,selectedPointIds);}
  it("[647 baseline] admits one strict7 captured group packet with explicit caller point IDs",async()=>{
    const id=await prepared(),q=await request(id);expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(q)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedAutomationPointGroupRemoval','expectedLane','pointIds'].sort());expect(q.pointIds).toEqual([targetId,q.expectedLane.pointOrder[0]]);
  });
  it("[647 baseline] captures detached complete originals and produces fresh repeated packets",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h),before=structuredClone(c),first=producerFunction()(c,h.project,h.variant),second=producerFunction()(c,h.project,h.variant);expect(c.pointIds).toEqual(selectedPointIds);expect(c.points).toEqual(c.pointIds.map(key=>c.lane.points.find(point=>point.id===key)));expect(first).not.toBe(second);expect(first.expectedLane).not.toBe(second.expectedLane);expect(first.pointIds).not.toBe(second.pointIds);expect(first.expectedAutomationPointGroupRemoval).not.toBe(second.expectedAutomationPointGroupRemoval);first.pointIds.reverse();first.expectedLane.points[0].value=99;first.expectedAutomationPointGroupRemoval.devices[0].parameters[0].parameter.value=99;expect(c).toEqual(before);expect(second.expectedLane).toEqual(before.lane);expect(second.expectedAutomationPointGroupRemoval).toEqual(before.context);expect(h.review.comparison.variantAutomationPointGroupRemovalContext).toEqual(before.context);
  });
  it("[647 baseline] commits one HUMAN Main Core group transaction with persistence cache Undo and Redo",async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=main(),q=await request(id),service=projects as unknown as {applyBranchUnlocked:(variantId:string,tx:ProjectTransaction,actor:unknown,observation:unknown)=>Promise<unknown>},applied=vi.spyOn(service,'applyBranchUnlocked'),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length,preview=expectPreviewOracle(q);expect(preview.canonicalRemovedPointIds).toEqual([before.automationLanes[laneId].pointOrder[0],targetId]);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);const tx=applied.mock.calls[0][1];expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.operations).toEqual(operationsFor(before));expect(tx.checkpointPolicy).toBe('none');expect(writes.mock.calls).toHaveLength(writeCount+1);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount+1);expect(JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()).automationLanes).toEqual(after.automationLanes);for(const key of retainedKeys.filter(key=>key!=='assets'))expect(main()[key],key).toEqual(beforeMain[key]);expect(main().automationLanes).toEqual(beforeMain.automationLanes);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);expect(await projects.undo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes).toEqual(before.automationLanes);expect(await projects.redo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes).toEqual(after.automationLanes);
  });
  it("removes explicit track gain originals through actual Main Core saved-order operations",async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);const tx=operationsFor(before);expect(tx).toHaveLength(selectedPointIds.length);
  });
  it("removes explicit device parameter originals through actual Main Core saved-order operations",async()=>{
    useLane(deviceLaneId);const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);const tx=operationsFor(before);expect(tx).toHaveLength(selectedPointIds.length);for(const operation of tx)expect(operation).toHaveProperty('expectedDeviceRevision',before.devices[deviceId].revision);expect(after.devices).toEqual(before.devices);
  });
  it("removes explicit nested pan originals through actual Main Core saved-order operations",async()=>{
    useLane(Object.values(main().automationLanes).find(row=>main().tracks[row.trackId].parentId!==undefined)!.id);const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);const tx=operationsFor(before);expect(tx).toHaveLength(selectedPointIds.length);
  });
  it("removes explicit master pan originals through actual Main Core saved-order operations",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId];p.tracks[ownerId].automationLaneIds=p.tracks[ownerId].automationLaneIds.filter(key=>key!==laneId);p.tracks[masterId].automationLaneIds.push(laneId);lane.trackId=masterId;lane.target={kind:'track',parameter:'pan'};});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);const tx=operationsFor(before);expect(tx).toHaveLength(selectedPointIds.length);
  });
  it("keeps lane flags target membership and static values after singleton removal",async()=>{
    selectedPointIds=[targetId];const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(await projects.undo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes).toEqual(before.automationLanes);expect(await projects.redo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes).toEqual(after.automationLanes);
  });
  it("keeps lane flags target membership and static values after all points removal",async()=>{
    selectedPointIds=[...main().automationLanes[laneId].pointOrder].reverse();const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(after.automationLanes[laneId].points).toEqual({});expect(after.automationLanes[laneId].pointOrder).toEqual([]);expect(await projects.undo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes).toEqual(before.automationLanes);expect(await projects.redo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes).toEqual(after.automationLanes);
  });
  it("keeps lane flags target membership and static values after last point removal",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId];lane.points={[targetId]:lane.points[targetId]};lane.pointOrder=[targetId];});selectedPointIds=[targetId];const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(after.automationLanes[laneId].points).toEqual({});expect(after.automationLanes[laneId].pointOrder).toEqual([]);expect(await projects.undo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes).toEqual(before.automationLanes);expect(await projects.redo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes).toEqual(after.automationLanes);
  });
  it("deletes literal finite negative max raw value without normalization",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].points[targetId].value=-Number.MAX_VALUE;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(q.expectedLane.points.find(point=>point.id===targetId)!.value).toBe(-Number.MAX_VALUE);expect(await projects.undo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes[laneId].points[targetId]).toEqual(before.automationLanes[laneId].points[targetId]);
  });
  it("deletes literal finite negative tiny raw value without normalization",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].points[targetId].value=-Number.MIN_VALUE;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(q.expectedLane.points.find(point=>point.id===targetId)!.value).toBe(-Number.MIN_VALUE);expect(await projects.undo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes[laneId].points[targetId]).toEqual(before.automationLanes[laneId].points[targetId]);
  });
  it("deletes literal finite zero raw value without normalization",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].points[targetId].value=0;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(q.expectedLane.points.find(point=>point.id===targetId)!.value).toBe(0);expect(await projects.undo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes[laneId].points[targetId]).toEqual(before.automationLanes[laneId].points[targetId]);
  });
  it("deletes literal finite positive tiny raw value without normalization",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].points[targetId].value=Number.MIN_VALUE;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(q.expectedLane.points.find(point=>point.id===targetId)!.value).toBe(Number.MIN_VALUE);expect(await projects.undo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes[laneId].points[targetId]).toEqual(before.automationLanes[laneId].points[targetId]);
  });
  it("deletes literal finite positive max raw value without normalization",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].points[targetId].value=Number.MAX_VALUE;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(q.expectedLane.points.find(point=>point.id===targetId)!.value).toBe(Number.MAX_VALUE);expect(await projects.undo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes[laneId].points[targetId]).toEqual(before.automationLanes[laneId].points[targetId]);
  });
  it("preserves exact hold absent curve and optional tension originals",async()=>{
    changeStoredMain(p=>{const point=p.automationLanes[laneId].points[targetId];point.curve='hold';delete point.tension;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(await projects.undo(projectId)).toMatchObject({status:'committed'});const point=(await projects.getBranch(id))!.automationLanes[laneId].points[targetId];expect(point).toEqual(before.automationLanes[laneId].points[targetId]);expect(Object.hasOwn(point,'tension')).toBe(false);
  });
  it("preserves exact linear zero curve and optional tension originals",async()=>{
    changeStoredMain(p=>{const point=p.automationLanes[laneId].points[targetId];point.curve='linear';point.tension=0;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(await projects.undo(projectId)).toMatchObject({status:'committed'});const point=(await projects.getBranch(id))!.automationLanes[laneId].points[targetId];expect(point).toEqual(before.automationLanes[laneId].points[targetId]);expect(Object.hasOwn(point,'tension')).toBe(true);
  });
  it("preserves exact bezier lower curve and optional tension originals",async()=>{
    changeStoredMain(p=>{const point=p.automationLanes[laneId].points[targetId];point.curve='bezier';point.tension=-1;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(await projects.undo(projectId)).toMatchObject({status:'committed'});const point=(await projects.getBranch(id))!.automationLanes[laneId].points[targetId];expect(point).toEqual(before.automationLanes[laneId].points[targetId]);expect(Object.hasOwn(point,'tension')).toBe(true);
  });
  it("preserves exact bezier upper curve and optional tension originals",async()=>{
    changeStoredMain(p=>{const point=p.automationLanes[laneId].points[targetId];point.curve='bezier';point.tension=1;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(await projects.undo(projectId)).toMatchObject({status:'committed'});const point=(await projects.getBranch(id))!.automationLanes[laneId].points[targetId];expect(point).toEqual(before.automationLanes[laneId].points[targetId]);expect(Object.hasOwn(point,'tension')).toBe(true);
  });
  it("admits exact safe source tick 0 without sorting a lane",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].points[targetId].tick=0;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(q.expectedLane.points.find(point=>point.id===targetId)!.tick).toBe(0);
  });
  it("admits exact safe source tick Number.MAX_SAFE_INTEGER without sorting a lane",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].points[targetId].tick=Number.MAX_SAFE_INTEGER;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(q.expectedLane.points.find(point=>point.id===targetId)!.tick).toBe(Number.MAX_SAFE_INTEGER);
  });
  it("distinguishes identities at equal ticks values and curves in recorded order",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId];for(const point of Object.values(lane.points)){point.tick=360;point.value=-2.25;}lane.pointOrder.reverse();});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(previewFor(q).canonicalRemovedPointIds).toEqual(before.automationLanes[laneId].pointOrder.filter(key=>selectedPointIds.includes(key)));
  });
  it("allows MAX revisions on every removed and surviving point without metadata updates",async()=>{
    changeStoredMain(p=>{for(const point of Object.values(p.automationLanes[laneId].points))point.revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);
  });
  it("admits exact full lane revision budget ending at MAX",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].revision=Number.MAX_SAFE_INTEGER-selectedPointIds.length;});const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(after.automationLanes[laneId].revision).toBe(Number.MAX_SAFE_INTEGER);
  });
  it("refuses insufficient full lane revision budget before capture and all effects",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].revision=Number.MAX_SAFE_INTEGER-selectedPointIds.length+1;});const id=await prepared(),q=await request(id),h=await local(id);expect(()=>captureCurrent(h)).toThrow();expect(()=>previewFor(q)).toThrow();await refuse(q,id);
  });
  it("keeps numeric dictionary IDs and saved order distinct from caller order",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId],old=Object.values(lane.points);lane.points={'2':{...old[0],id:'2'},'10':{...old[1],id:'10'},'1':{...old[2],id:'1'}};lane.pointOrder=['10','2','1'];});selectedPointIds=['2','10'];const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(previewFor(q).canonicalRemovedPointIds).toEqual(['10','2']);expect(after.automationLanes[laneId].pointOrder).toEqual(['1']);
  });
  it("retains metadata-shaped point dictionary ID id as a real chosen point",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId],old=lane.points[targetId];delete lane.points[targetId];lane.points['id']={...old,id:'id'};lane.pointOrder=lane.pointOrder.map(id=>id===targetId?'id':id);});selectedPointIds=['id',main().automationLanes[laneId].pointOrder[0]];const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);
  });
  it("retains metadata-shaped point dictionary ID revision as a real chosen point",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId],old=lane.points[targetId];delete lane.points[targetId];lane.points['revision']={...old,id:'revision'};lane.pointOrder=lane.pointOrder.map(id=>id===targetId?'revision':id);});selectedPointIds=['revision',main().automationLanes[laneId].pointOrder[0]];const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);
  });
  it("retains metadata-shaped point dictionary ID createdAt as a real chosen point",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId],old=lane.points[targetId];delete lane.points[targetId];lane.points['createdAt']={...old,id:'createdAt'};lane.pointOrder=lane.pointOrder.map(id=>id===targetId?'createdAt':id);});selectedPointIds=['createdAt',main().automationLanes[laneId].pointOrder[0]];const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);
  });
  it("retains metadata-shaped point dictionary ID updatedAt as a real chosen point",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId],old=lane.points[targetId];delete lane.points[targetId];lane.points['updatedAt']={...old,id:'updatedAt'};lane.pointOrder=lane.pointOrder.map(id=>id===targetId?'updatedAt':id);});selectedPointIds=['updatedAt',main().automationLanes[laneId].pointOrder[0]];const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);
  });
  it("retains metadata-shaped point dictionary ID createdBy as a real chosen point",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId],old=lane.points[targetId];delete lane.points[targetId];lane.points['createdBy']={...old,id:'createdBy'};lane.pointOrder=lane.pointOrder.map(id=>id===targetId?'createdBy':id);});selectedPointIds=['createdBy',main().automationLanes[laneId].pointOrder[0]];const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);
  });
  it("retains metadata-shaped point dictionary ID updatedBy as a real chosen point",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId],old=lane.points[targetId];delete lane.points[targetId];lane.points['updatedBy']={...old,id:'updatedBy'};lane.pointOrder=lane.pointOrder.map(id=>id===targetId?'updatedBy':id);});selectedPointIds=['updatedBy',main().automationLanes[laneId].pointOrder[0]];const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);
  });
  it("removes512 reversed caller IDs in recorded order while preserving the513th full survivor",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId],template=lane.points[targetId];lane.points={};lane.pointOrder=[];for(let i=0;i<513;i++){const key='bulk_point_'+i;lane.points[key]={...template,id:key,tick:i%7,revision:Number.MAX_SAFE_INTEGER,value:i===0?Number.MAX_VALUE:template.value};lane.pointOrder.push(key);}lane.pointOrder.reverse();lane.revision=Number.MAX_SAFE_INTEGER-512;});selectedPointIds=main().automationLanes[laneId].pointOrder.slice(0,512).reverse();const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(after.automationLanes[laneId].pointOrder).toHaveLength(1);expect(after.automationLanes[laneId].revision).toBe(Number.MAX_SAFE_INTEGER);
  });
  it("preserves device lane optional bypass absent and exact static descriptors",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[deviceLaneId];delete lane.bypassed;});useLane(deviceLaneId);const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(Object.hasOwn(after.automationLanes[deviceLaneId],'bypassed')).toBe(false);
  });
  it("preserves device lane optional bypass false and exact static descriptors",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[deviceLaneId];lane.bypassed=false;});useLane(deviceLaneId);const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(Object.hasOwn(after.automationLanes[deviceLaneId],'bypassed')).toBe(true);
  });
  it("preserves device lane optional bypass true and exact static descriptors",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[deviceLaneId];lane.bypassed=true;});useLane(deviceLaneId);const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(Object.hasOwn(after.automationLanes[deviceLaneId],'bypassed')).toBe(true);
  });
  it("refuses missing explicit point ID selection before capture and effects",async()=>{
    const id=await prepared(),q=await request(id),h=await local(id);(q as unknown as Record<string,unknown>).pointIds=undefined;expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);expect(()=>captureFunction()(h.review,h.project,h.variant,selectedLaneId,undefined as unknown as string[])).toThrow();await refuse(q,id);
  });
  it("refuses null explicit point ID selection before capture and effects",async()=>{
    const id=await prepared(),q=await request(id),h=await local(id);(q as unknown as Record<string,unknown>).pointIds=null;expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);expect(()=>captureFunction()(h.review,h.project,h.variant,selectedLaneId,null as unknown as string[])).toThrow();await refuse(q,id);
  });
  it("refuses scalar explicit point ID selection before capture and effects",async()=>{
    const id=await prepared(),q=await request(id),h=await local(id);(q as unknown as Record<string,unknown>).pointIds='point';expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);expect(()=>captureFunction()(h.review,h.project,h.variant,selectedLaneId,'point' as unknown as string[])).toThrow();await refuse(q,id);
  });
  it("refuses number explicit point ID selection before capture and effects",async()=>{
    const id=await prepared(),q=await request(id),h=await local(id);(q as unknown as Record<string,unknown>).pointIds=7;expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);expect(()=>captureFunction()(h.review,h.project,h.variant,selectedLaneId,7 as unknown as string[])).toThrow();await refuse(q,id);
  });
  it("refuses Boolean explicit point ID selection before capture and effects",async()=>{
    const id=await prepared(),q=await request(id),h=await local(id);(q as unknown as Record<string,unknown>).pointIds=true;expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);expect(()=>captureFunction()(h.review,h.project,h.variant,selectedLaneId,true as unknown as string[])).toThrow();await refuse(q,id);
  });
  it("refuses empty explicit point ID selection before capture and effects",async()=>{
    const id=await prepared(),q=await request(id),h=await local(id);(q as unknown as Record<string,unknown>).pointIds=[];expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);expect(()=>captureFunction()(h.review,h.project,h.variant,selectedLaneId,[] as unknown as string[])).toThrow();await refuse(q,id);
  });
  it("refuses duplicate explicit point ID selection before capture and effects",async()=>{
    const id=await prepared(),q=await request(id),h=await local(id);(q as unknown as Record<string,unknown>).pointIds=[targetId,targetId];expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);expect(()=>captureFunction()(h.review,h.project,h.variant,selectedLaneId,[targetId,targetId] as unknown as string[])).toThrow();await refuse(q,id);
  });
  it("refuses mixed explicit point ID selection before capture and effects",async()=>{
    const id=await prepared(),q=await request(id),h=await local(id);(q as unknown as Record<string,unknown>).pointIds=[targetId,7];expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);expect(()=>captureFunction()(h.review,h.project,h.variant,selectedLaneId,[targetId,7] as unknown as string[])).toThrow();await refuse(q,id);
  });
  it("refuses blank ID explicit point ID selection before capture and effects",async()=>{
    const id=await prepared(),q=await request(id),h=await local(id);(q as unknown as Record<string,unknown>).pointIds=[''];expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);expect(()=>captureFunction()(h.review,h.project,h.variant,selectedLaneId,[''] as unknown as string[])).toThrow();await refuse(q,id);
  });
  it("refuses oversized ID explicit point ID selection before capture and effects",async()=>{
    const id=await prepared(),q=await request(id),h=await local(id);(q as unknown as Record<string,unknown>).pointIds=['x'.repeat(241)];expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);expect(()=>captureFunction()(h.review,h.project,h.variant,selectedLaneId,['x'.repeat(241)] as unknown as string[])).toThrow();await refuse(q,id);
  });
  it("refuses 513 IDs explicit point ID selection before capture and effects",async()=>{
    const id=await prepared(),q=await request(id),h=await local(id);(q as unknown as Record<string,unknown>).pointIds=Array.from({length:513},(_,i)=>'point_'+i);expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);expect(()=>captureFunction()(h.review,h.project,h.variant,selectedLaneId,Array.from({length:513},(_,i)=>'point_'+i) as unknown as string[])).toThrow();await refuse(q,id);
  });
  it("refuses missing lane selector without focus or coercion",async()=>{
    const id=await prepared(),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,undefined as unknown as string,selectedPointIds)).toThrow();
  });
  it("refuses number lane selector without focus or coercion",async()=>{
    const id=await prepared(),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,7 as unknown as string,selectedPointIds)).toThrow();
  });
  it("refuses Boolean lane selector without focus or coercion",async()=>{
    const id=await prepared(),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,true as unknown as string,selectedPointIds)).toThrow();
  });
  it("refuses null lane selector without focus or coercion",async()=>{
    const id=await prepared(),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,null as unknown as string,selectedPointIds)).toThrow();
  });
  it("refuses blank lane selector without focus or coercion",async()=>{
    const id=await prepared(),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,'' as unknown as string,selectedPointIds)).toThrow();
  });
  it("refuses unrecorded lane selector without focus or coercion",async()=>{
    const id=await prepared(),h=await local(id);expect(()=>captureFunction()(h.review,h.project,h.variant,'missing-lane' as unknown as string,selectedPointIds)).toThrow();
  });
  it('rejects every caller-only authority key before effects', async () => {
    const id = await prepared();
    const extras = {
      actor: true, operations: [{kind:'automation.lane.delete',laneId}], projectId: true,
      variantId: true, label: true, point: true,
      pointId: true, value: true, deltaValue: true,
      deltaTicks: true, clipboard: true, allPoints: true,
      primaryPointId: true, selectedPointIds: true,
    };
    const packet = withRejectedAuthority(await request(id), extras);
    await refuse(packet, id);
  });
  it("refuses incomplete or changed missing context original without effects",async()=>{
    const id=await prepared(),q=await request(id);delete (q as Partial<RemovalRequest>).expectedAutomationPointGroupRemoval;await refuse(q,id);
  });
  it("refuses incomplete or changed missing lane original without effects",async()=>{
    const id=await prepared(),q=await request(id);delete (q as Partial<RemovalRequest>).expectedLane;await refuse(q,id);
  });
  it("refuses incomplete or changed missing comparison original without effects",async()=>{
    const id=await prepared(),q=await request(id);delete (q as Partial<RemovalRequest>).expectedComparison;await refuse(q,id);
  });
  it("refuses incomplete or changed lane value original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.expectedLane.points[0].value=99;await refuse(q,id);
  });
  it("refuses incomplete or changed lane creator original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.expectedLane.createdBy='caller';await refuse(q,id);
  });
  it("refuses incomplete or changed point creator original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.expectedLane.points[0].createdBy='caller';await refuse(q,id);
  });
  it("refuses incomplete or changed point revision original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.expectedLane.points[0].revision++;await refuse(q,id);
  });
  it("refuses incomplete or changed selected point missing original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.expectedLane.points=q.expectedLane.points.filter(point=>point.id!==targetId);await refuse(q,id);
  });
  it("refuses incomplete or changed survivor missing original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.expectedLane.points=q.expectedLane.points.filter(point=>point.id!==q.expectedLane.pointOrder.at(-1));q.expectedLane.pointOrder.pop();await refuse(q,id);
  });
  it("refuses incomplete or changed point order original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.expectedLane.pointOrder.reverse();await refuse(q,id);
  });
  it("refuses incomplete or changed duplicate point order original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.expectedLane.pointOrder.push(q.expectedLane.pointOrder[0]);await refuse(q,id);
  });
  it("refuses incomplete or changed lane target original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.expectedLane.target={kind:'track',parameter:'pan'};await refuse(q,id);
  });
  it("refuses incomplete or changed lane optional bypass original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.expectedLane.bypassed=false;await refuse(q,id);
  });
  it("refuses incomplete or changed owner membership original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.expectedAutomationPointGroupRemoval.tracks.find(track=>track.id===ownerId)!.automationLaneIds=[];await refuse(q,id);
  });
  it("refuses incomplete or changed owner creation original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.expectedAutomationPointGroupRemoval.tracks.find(track=>track.id===ownerId)!.createdBy='caller';await refuse(q,id);
  });
  it("refuses incomplete or changed nested membership original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.expectedAutomationPointGroupRemoval.tracks.find(track=>track.childTrackIds.length>0)!.childTrackIds=[];await refuse(q,id);
  });
  it("refuses incomplete or changed root order original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.expectedAutomationPointGroupRemoval.trackOrder.reverse();await refuse(q,id);
  });
  it("refuses incomplete or changed master binding original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.expectedAutomationPointGroupRemoval.masterId=ownerId;await refuse(q,id);
  });
  it("refuses incomplete or changed peer lane original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.expectedAutomationPointGroupRemoval.lanes.find(lane=>lane.id!==laneId)!.visible=false;await refuse(q,id);
  });
  it("refuses incomplete or changed device descriptor original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.expectedAutomationPointGroupRemoval.devices[0].name+=' caller';await refuse(q,id);
  });
  it("refuses incomplete or changed parameter descriptor original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.expectedAutomationPointGroupRemoval.devices[0].parameters[0].parameter.min=-121;await refuse(q,id);
  });
  it("refuses incomplete or changed parameter dictionary key original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.expectedAutomationPointGroupRemoval.devices[0].parameters[0].key='other';await refuse(q,id);
  });
  it("refuses incomplete or changed unknown context property original without effects",async()=>{
    const id=await prepared(),q=await request(id);(q.expectedAutomationPointGroupRemoval as unknown as Record<string,unknown>).caller=true;await refuse(q,id);
  });
  it("refuses incomplete or changed unknown lane property original without effects",async()=>{
    const id=await prepared(),q=await request(id);(q.expectedLane as unknown as Record<string,unknown>).caller=true;await refuse(q,id);
  });
  it("refuses incomplete or changed unknown point property original without effects",async()=>{
    const id=await prepared(),q=await request(id);(q.expectedLane.points[0] as unknown as Record<string,unknown>).caller=true;await refuse(q,id);
  });
  it("refuses incomplete or changed nonpoint ID original without effects",async()=>{
    const id=await prepared(),q=await request(id);q.pointIds=[deviceId];await refuse(q,id);
  });
  it("refuses Core-inadmissible negative tick metadata in full lane originals",async()=>{
    const id=await prepared(),q=await request(id);q.expectedLane.points[0].tick=-1;expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);await refuse(q,id);
  });
  it("refuses Core-inadmissible unsafe tick metadata in full lane originals",async()=>{
    const id=await prepared(),q=await request(id);q.expectedLane.points[0].tick=Number.MAX_SAFE_INTEGER+1;expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);await refuse(q,id);
  });
  it("refuses Core-inadmissible fractional tick metadata in full lane originals",async()=>{
    const id=await prepared(),q=await request(id);q.expectedLane.points[0].tick=0.5;expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);await refuse(q,id);
  });
  it("refuses Core-inadmissible nonfinite value metadata in full lane originals",async()=>{
    const id=await prepared(),q=await request(id);q.expectedLane.points[0].value=Infinity;expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);await refuse(q,id);
  });
  it("refuses Core-inadmissible invalid curve metadata in full lane originals",async()=>{
    const id=await prepared(),q=await request(id);(q.expectedLane.points[0] as unknown as Record<string,unknown>).curve='caller';expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);await refuse(q,id);
  });
  it("refuses Core-inadmissible excess tension metadata in full lane originals",async()=>{
    const id=await prepared(),q=await request(id);q.expectedLane.points[0].tension=1.1;expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);await refuse(q,id);
  });
  it("refuses Core-inadmissible unsafe point revision metadata in full lane originals",async()=>{
    const id=await prepared(),q=await request(id);q.expectedLane.points[0].revision=Number.MAX_SAFE_INTEGER+1;expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);await refuse(q,id);
  });
  it("refuses Core-inadmissible missing point creator metadata in full lane originals",async()=>{
    const id=await prepared(),q=await request(id);delete (q.expectedLane.points[0] as Partial<RemovalRequest['expectedLane']['points'][number]>).createdBy;expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(false);await refuse(q,id);
  });
  it("refuses ineligible wrong device owner before capture and all effects",async()=>{
    const id=await prepared(),entry=privateBranch(id),p=structuredClone(entry.current);p.devices[deviceId].trackId=masterId;entry.current=p;useLane(deviceLaneId);const q=await request(id),h=await local(id);expect(()=>captureCurrent(h)).toThrow();await refuse(q,id);
  });
  it("refuses ineligible missing device parameter before capture and all effects",async()=>{
    const id=await prepared(),entry=privateBranch(id),p=structuredClone(entry.current);delete p.devices[deviceId].parameters.gain;entry.current=p;useLane(deviceLaneId);const q=await request(id),h=await local(id);expect(()=>captureCurrent(h)).toThrow();await refuse(q,id);
  });
  it("refuses ineligible unautomatable device parameter before capture and all effects",async()=>{
    const id=await prepared(),entry=privateBranch(id),p=structuredClone(entry.current);p.devices[deviceId].parameters.gain.automatable=false;entry.current=p;useLane(deviceLaneId);const q=await request(id),h=await local(id);expect(()=>captureCurrent(h)).toThrow();await refuse(q,id);
  });
  it("refuses ineligible mismatched parameter identity before capture and all effects",async()=>{
    const id=await prepared(),entry=privateBranch(id),p=structuredClone(entry.current);p.devices[deviceId].parameters.gain.id='other';entry.current=p;useLane(deviceLaneId);const q=await request(id),h=await local(id);expect(()=>captureCurrent(h)).toThrow();await refuse(q,id);
  });
  it("refuses ineligible missing device before capture and all effects",async()=>{
    const id=await prepared(),entry=privateBranch(id),p=structuredClone(entry.current);delete p.devices[deviceId];entry.current=p;useLane(deviceLaneId);const q=await request(id),h=await local(id);expect(()=>captureCurrent(h)).toThrow();await refuse(q,id);
  });
  it("refuses ineligible mismatched lane dictionary identity before capture and all effects",async()=>{
    const id=await prepared(),entry=privateBranch(id),p=structuredClone(entry.current);p.automationLanes[deviceLaneId].id='other';entry.current=p;useLane(deviceLaneId);const q=await request(id),h=await local(id);expect(()=>captureCurrent(h)).toThrow();await refuse(q,id);
  });
  it("producer pins selected original identity to complete captured originals",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);c.points[0].id='caller';expect(()=>producerFunction()(c,h.project,h.variant)).toThrow();
  });
  it("producer pins selected original creator to complete captured originals",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);c.points[0].createdBy='caller';expect(()=>producerFunction()(c,h.project,h.variant)).toThrow();
  });
  it("producer pins selected original value to complete captured originals",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);c.points[0].value=99;expect(()=>producerFunction()(c,h.project,h.variant)).toThrow();
  });
  it("producer pins selected original order to complete captured originals",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);c.points.reverse();expect(()=>producerFunction()(c,h.project,h.variant)).toThrow();
  });
  it("producer pins duplicate explicit IDs to complete captured originals",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);c.pointIds=[targetId,targetId];expect(()=>producerFunction()(c,h.project,h.variant)).toThrow();
  });
  it("producer pins changed explicit IDs to complete captured originals",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);c.pointIds=[...c.pointIds].reverse();expect(()=>producerFunction()(c,h.project,h.variant)).toThrow();
  });
  it("producer pins missing selected originals to complete captured originals",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);c.points.pop();expect(()=>producerFunction()(c,h.project,h.variant)).toThrow();
  });
  it("producer pins full context to complete captured originals",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);c.context.lanes[0].points[0].value=99;expect(()=>producerFunction()(c,h.project,h.variant)).toThrow();
  });
  it("producer pins full lane to complete captured originals",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);c.lane.points[0].value=99;expect(()=>producerFunction()(c,h.project,h.variant)).toThrow();
  });
  it("producer pins project name to complete captured originals",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);c.projectName+=' caller';expect(()=>producerFunction()(c,h.project,h.variant)).toThrow();
  });
  it("producer pins variant name to complete captured originals",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);c.variantName+=' caller';expect(()=>producerFunction()(c,h.project,h.variant)).toThrow();
  });
  it("producer pins review context to complete captured originals",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);c.review.comparison.variantAutomationPointGroupRemovalContext!.lanes[0].points[0].value=99;expect(()=>producerFunction()(c,h.project,h.variant)).toThrow();
  });
  it("producer pins missing review context to complete captured originals",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);delete c.review.comparison.variantAutomationPointGroupRemovalContext;expect(()=>producerFunction()(c,h.project,h.variant)).toThrow();
  });
  it("producer pins project creation frame to complete captured originals",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);c.review.expectedProject.createdAt='2020-01-01T00:00:00.000Z';expect(()=>producerFunction()(c,h.project,h.variant)).toThrow();
  });
  it("producer pins variant creation frame to complete captured originals",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);c.review.expectedVariant.createdAt='2020-01-01T00:00:00.000Z';expect(()=>producerFunction()(c,h.project,h.variant)).toThrow();
  });
  it("producer pins comparison project ID to complete captured originals",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);c.review.comparison.comparisonCapture.projectId='other';expect(()=>producerFunction()(c,h.project,h.variant)).toThrow();
  });
  it("producer pins comparison variant ID to complete captured originals",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);c.review.comparison.comparisonCapture.variantId='other';expect(()=>producerFunction()(c,h.project,h.variant)).toThrow();
  });
  it("producer pins comparison project revision to complete captured originals",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);c.review.comparison.comparisonCapture.projectRevision++;expect(()=>producerFunction()(c,h.project,h.variant)).toThrow();
  });
  it("producer pins comparison variant revision to complete captured originals",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);c.review.comparison.comparisonCapture.variantRevision++;expect(()=>producerFunction()(c,h.project,h.variant)).toThrow();
  });
  it("refuses same-frame point drift before group effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,'point');await refuse(q,id);
  });
  it("refuses same-frame unselected point drift before group effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,'unselected point');await refuse(q,id);
  });
  it("refuses same-frame point creator drift before group effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,'point creator');await refuse(q,id);
  });
  it("refuses same-frame point order drift before group effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,'point order');await refuse(q,id);
  });
  it("refuses same-frame lane target drift before group effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,'lane target');await refuse(q,id);
  });
  it("refuses same-frame lane flags drift before group effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,'lane flags');await refuse(q,id);
  });
  it("refuses same-frame owner drift before group effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,'owner');await refuse(q,id);
  });
  it("refuses same-frame nested owner drift before group effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,'nested owner');await refuse(q,id);
  });
  it("refuses same-frame track order drift before group effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,'track order');await refuse(q,id);
  });
  it("refuses same-frame device descriptor drift before group effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,'device descriptor');await refuse(q,id);
  });
  it("refuses same-frame parameter descriptor drift before group effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,'parameter descriptor');await refuse(q,id);
  });
  it("refuses same-frame parameter key drift before group effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,'parameter key');await refuse(q,id);
  });
  it("refuses same-frame cached base drift before group effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,'cached base');await refuse(q,id);
  });
  it("refuses same-frame Main drift before group effects",async()=>{
    const id=await prepared(),q=await request(id);drift(id,'Main');await refuse(q,id);
  });
  it("refuses queued point drift at group removal admission",async()=>{
    const id=await prepared(),q=await request(id),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes(),queue=(projects as unknown as {mutateProject<T>(key:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,'point');});const pending=projects.manageHumanVariants(q);await Promise.resolve();release();await held;const driftedMain=main(),driftedBranch=await projects.getBranch(id);expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });
  it("refuses queued point order drift at group removal admission",async()=>{
    const id=await prepared(),q=await request(id),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes(),queue=(projects as unknown as {mutateProject<T>(key:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,'point order');});const pending=projects.manageHumanVariants(q);await Promise.resolve();release();await held;const driftedMain=main(),driftedBranch=await projects.getBranch(id);expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });
  it("preserves late snapshot point drift and retained attempted group snapshot",async()=>{
    const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,beforeMain=main(),oldSnapshot=beforeMain.variants[id].snapshotAssetId,oldAssets=structuredClone(beforeMain.assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;let driftedMain:AIMuseProject|undefined,driftedBranch:AIMuseProject|undefined;const change=()=>{drift(id,'point');driftedMain=structuredClone(main());driftedBranch=structuredClone(privateBranch(id).current);};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(driftedMain).toBeDefined();expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(oldAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString())as AIMuseProject;preserved(before,candidate);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);
  });
  it("preserves late snapshot unselected point drift and retained attempted group snapshot",async()=>{
    const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,beforeMain=main(),oldSnapshot=beforeMain.variants[id].snapshotAssetId,oldAssets=structuredClone(beforeMain.assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;let driftedMain:AIMuseProject|undefined,driftedBranch:AIMuseProject|undefined;const change=()=>{drift(id,'unselected point');driftedMain=structuredClone(main());driftedBranch=structuredClone(privateBranch(id).current);};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(driftedMain).toBeDefined();expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(oldAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString())as AIMuseProject;preserved(before,candidate);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);
  });
  it("preserves late snapshot owner drift and retained attempted group snapshot",async()=>{
    const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,beforeMain=main(),oldSnapshot=beforeMain.variants[id].snapshotAssetId,oldAssets=structuredClone(beforeMain.assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;let driftedMain:AIMuseProject|undefined,driftedBranch:AIMuseProject|undefined;const change=()=>{drift(id,'owner');driftedMain=structuredClone(main());driftedBranch=structuredClone(privateBranch(id).current);};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(driftedMain).toBeDefined();expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(oldAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString())as AIMuseProject;preserved(before,candidate);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);
  });
  it("preserves late snapshot Main drift and retained attempted group snapshot",async()=>{
    const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,beforeMain=main(),oldSnapshot=beforeMain.variants[id].snapshotAssetId,oldAssets=structuredClone(beforeMain.assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;let driftedMain:AIMuseProject|undefined,driftedBranch:AIMuseProject|undefined;const change=()=>{drift(id,'Main');driftedMain=structuredClone(main());driftedBranch=structuredClone(privateBranch(id).current);};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(driftedMain).toBeDefined();expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(oldAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString())as AIMuseProject;preserved(before,candidate);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);
  });
  it("preserves late graph point drift and retained attempted group snapshot",async()=>{
    const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,beforeMain=main(),oldSnapshot=beforeMain.variants[id].snapshotAssetId,oldAssets=structuredClone(beforeMain.assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;let driftedMain:AIMuseProject|undefined,driftedBranch:AIMuseProject|undefined;const change=()=>{drift(id,'point');driftedMain=structuredClone(main());driftedBranch=structuredClone(privateBranch(id).current);};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(driftedMain).toBeDefined();expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(oldAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString())as AIMuseProject;preserved(before,candidate);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);
  });
  it("preserves late graph unselected point drift and retained attempted group snapshot",async()=>{
    const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,beforeMain=main(),oldSnapshot=beforeMain.variants[id].snapshotAssetId,oldAssets=structuredClone(beforeMain.assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;let driftedMain:AIMuseProject|undefined,driftedBranch:AIMuseProject|undefined;const change=()=>{drift(id,'unselected point');driftedMain=structuredClone(main());driftedBranch=structuredClone(privateBranch(id).current);};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(driftedMain).toBeDefined();expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(oldAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString())as AIMuseProject;preserved(before,candidate);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);
  });
  it("preserves late graph owner drift and retained attempted group snapshot",async()=>{
    const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,beforeMain=main(),oldSnapshot=beforeMain.variants[id].snapshotAssetId,oldAssets=structuredClone(beforeMain.assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;let driftedMain:AIMuseProject|undefined,driftedBranch:AIMuseProject|undefined;const change=()=>{drift(id,'owner');driftedMain=structuredClone(main());driftedBranch=structuredClone(privateBranch(id).current);};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(driftedMain).toBeDefined();expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(oldAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString())as AIMuseProject;preserved(before,candidate);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);
  });
  it("preserves late graph Main drift and retained attempted group snapshot",async()=>{
    const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,beforeMain=main(),oldSnapshot=beforeMain.variants[id].snapshotAssetId,oldAssets=structuredClone(beforeMain.assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;let driftedMain:AIMuseProject|undefined,driftedBranch:AIMuseProject|undefined;const change=()=>{drift(id,'Main');driftedMain=structuredClone(main());driftedBranch=structuredClone(privateBranch(id).current);};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(driftedMain).toBeDefined();expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(oldAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString())as AIMuseProject;preserved(before,candidate);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);
  });
  it("allows only one simultaneous captured automation point group commit",async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,results=await Promise.all([projects.manageHumanVariants(q),projects.manageHumanVariants(structuredClone(q))]);expect(results.map(row=>row.kind==='edit'?row.result.status:row.kind).sort()).toEqual(['committed','conflict']);preserved(before,(await projects.getBranch(id))!);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls+1);
  });
  it("captures all123 complete owners and preserves every peer descriptor",async()=>{
    changeStoredMain(p=>{const n=123-Object.keys(p.tracks).length;for(let i=0;i<n;i++){const track=createTrack('audio','Recorded peer '+i,'#123456',HUMAN_ACTOR);track.routing.outputTrackId=masterId;p.tracks[track.id]=track;p.trackOrder.push(track.id);}});const id=await prepared(),h=await local(id),c=captureCurrent(h),before=(await projects.getBranch(id))!;expect(c.context.tracks).toHaveLength(123);expect(await projects.manageHumanVariants(producerFunction()(c,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
  it("uses complete captured branch originals when current Main differs",async()=>{
    const id=await prepared();changeStoredMain(p=>{p.tracks[ownerId].name+=' Main';p.trackOrder.reverse();p.automationLanes[laneId].visible=!p.automationLanes[laneId].visible;});const h=await local(id),c=captureCurrent(h),before=(await projects.getBranch(id))!;expect(c.context.tracks.find(track=>track.id===ownerId)!.name).not.toBe(h.project.tracks[ownerId].name);expect(await projects.manageHumanVariants(producerFunction()(c,h.project,h.variant))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);expect(main().tracks).toEqual(h.project.tracks);expect(main().automationLanes).toEqual(h.project.automationLanes);expect(main().trackOrder).toEqual(h.project.trackOrder);
  });
  it("retains complete persisted group removal after branch cache eviction",async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);(projects as unknown as {branches:Map<string,unknown>}).branches.delete(id);expect((await projects.getBranch(id))!.automationLanes).toEqual(after.automationLanes);
  });
  it("removes explicit device points with a MAX device revision without consuming it",async()=>{
    changeStoredMain(p=>{p.devices[deviceId].revision=Number.MAX_SAFE_INTEGER;});useLane(deviceLaneId);const id=await prepared(),before=(await projects.getBranch(id))!,q=await request(id);expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after);expect(after.devices[deviceId]).toEqual(before.devices[deviceId]);
  });
  it("refuses an empty lane as an implicit whole-lane removal",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].points={};p.automationLanes[laneId].pointOrder=[];});selectedPointIds=[];const id=await prepared(),h=await local(id),q=await request(id);expect(()=>captureCurrent(h)).toThrow();await refuse(q,id);
  });
});
