import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import * as scaling from '../../src/renderer/automation-scaling';
import { applyProjectTransaction, validateProjectIntegrity, createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject, type ProjectTransaction, type AutomationLane } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantRequest, HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type ScaleRequest = Extract<HumanVariantRequest, { action: 'scale-automation-points' }>;
describe('trusted captured variant automation point group scale', () => {
  let selectedLaneId:string, selectedPointIds:string[], settings:common.HumanVariantAutomationPointGroupScaleSettings;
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
    evidenceRoot = process.env.AIMUSE_VARIANT_AUTOMATION_POINT_GROUP_SCALE_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-automation-point-group-scale-')); await mkdir(root, { recursive: true });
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
    sourceFile = join(root, 'retained-input.bin'); await writeFile(sourceFile, Uint8Array.from([0,1,2,255]));selectedLaneId=laneId;selectedPointIds=[targetId,project.automationLanes[laneId].pointOrder[0]];settings={startTick:1000,timeScale:2,valueScale:0.5,valueCenter:0};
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
  const prepared = async () => {validateProjectIntegrity(main());return (await projects.createBranch(projectId, 'Automation group scale proposal', HUMAN_ACTOR)).variantId;};
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  async function request(id:string,chosenLane=selectedLaneId,pointIds=selectedPointIds,authored=settings):Promise<ScaleRequest>{
    const comparison=await compare(id),branch=(await projects.getBranch(id))!,lane=branch.automationLanes[chosenLane];
    return{action:'scale-automation-points',...frame(id),expectedComparison:comparison.comparisonCapture,expectedAutomationPointGroupScale:comparison.variantAutomationPointGroupScaleContext??comparison.variantAutomationPointGroupMoveContext??comparison.variantAutomationPointEditContext??{}as ScaleRequest['expectedAutomationPointGroupScale'],expectedLane:{...structuredClone(lane),points:Object.values(lane.points).map(row=>({...row}))},pointIds:[...pointIds],settings:{...authored}};
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantAutomationPointGroupScaleDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantAutomationPointGroupScaleDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantAutomationPointGroupScaleRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantAutomationPointGroupScaleRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }


  const retainedKeys=['name','lyrics','settings','tracks','trackOrder','devices','clips','takeLanes','compSegments','sends','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables']as const;
  function useLane(id:string){selectedLaneId=id;const lane=main().automationLanes[id];selectedPointIds=lane.pointOrder.length>1?[lane.pointOrder[1],lane.pointOrder[0]]:[...lane.pointOrder];}
  function rangeFor(project:AIMuseProject,lane:AutomationLane){
    if(lane.target.kind==='track')return lane.target.parameter==='gainDb'?{min:-60,max:12,unit:'dB'}:{min:-1,max:1,unit:'Pan'};
    const parameter=project.devices[lane.target.deviceId].parameters[lane.target.parameterId];return{min:parameter.min,max:parameter.max,unit:parameter.unit??''};
  }
  function actualScale(p:AIMuseProject,id=selectedLaneId,ids=selectedPointIds,authored=settings){
    return scaling.scaleAutomationPoints(scaling.captureAutomationScale(p.automationLanes[id],ids,rangeFor(p,p.automationLanes[id])),{startTick:String(authored.startTick),timeScale:String(authored.timeScale),valueScale:String(authored.valueScale),valueCenter:String(authored.valueCenter)});
  }
  function operationsFor(p:AIMuseProject,id=selectedLaneId,ids=selectedPointIds,authored=settings){
    const lane=p.automationLanes[id],target=lane.target,device=target.kind==='device'?p.devices[target.deviceId]:undefined;
    return actualScale(p,id,ids,authored).operations.map(operation=>{if(operation.kind!=='automation.point.upsert')throw new Error('Expected actual Main scaling upsert.');return{...operation,...(device?{expectedDeviceRevision:device.revision}:{})};});
  }
  function canonicalScale(before:AIMuseProject,id=selectedLaneId,ids=selectedPointIds,authored=settings){
    const operations=operationsFor(before,id,ids,authored);if(!operations.length)return structuredClone(before);
    const tx:ProjectTransaction={id:'expected_main_automation_group_scale',clientOperationId:'expected_main_automation_group_scale',projectId:before.id,actor:HUMAN_ACTOR,label:'Scale automation points',createdAt:nowIso(),checkpointPolicy:'none',operations};
    return applyProjectTransaction(before,tx,{authenticatedActor:HUMAN_ACTOR}).project;
  }
  function preserved(before:AIMuseProject,after:AIMuseProject,id=selectedLaneId,ids=selectedPointIds,authored=settings){
    const operations=operationsFor(before,id,ids,authored),changed=new Set(operations.map(operation=>operation.point.id)),expected=canonicalScale(before,id,ids,authored),original=before.automationLanes[id],saved=after.automationLanes[id];
    expect(after.automationLanes).toEqual(expected.automationLanes);expect(saved.revision).toBe(original.revision+operations.length);expect(saved.pointOrder).toEqual(expected.automationLanes[id].pointOrder);expect(Object.keys(saved.points)).toEqual(Object.keys(original.points));
    for(const[key,point]of Object.entries(original.points)){const next=saved.points[key];if(!changed.has(key))expect(next).toEqual(point);else{expect(next.revision).toBe(point.revision+1);expect(next.createdAt).toBe(point.createdAt);expect(next.createdBy).toBe(point.createdBy);expect(next.updatedBy).toBe(HUMAN_ACTOR.id);expect(next.curve).toBe(point.curve);expect(next.tension).toBe(point.tension);}}
    for(const key of retainedKeys)expect(after[key],key).toEqual(before[key]);return{original,saved,expected,operations};
  }
  function previewFor(q:ScaleRequest){return common.humanVariantAutomationPointGroupScalePreview(q.expectedAutomationPointGroupScale,q.expectedLane,q.pointIds,q.settings);}
  function expectPreviewOracle(q:ScaleRequest){
    const original={...structuredClone(q.expectedLane),points:Object.fromEntries(q.expectedLane.points.map(point=>[point.id,point]))}as AutomationLane,before={...main(),automationLanes:{...main().automationLanes,[original.id]:original}},preview=previewFor(q),actual=actualScale(before,original.id,q.pointIds,q.settings),operations=operationsFor(before,original.id,q.pointIds,q.settings),canonical=canonicalScale(before,original.id,q.pointIds,q.settings),byId=new Map(actual.points.map(point=>[point.id,point])),selected=new Set(q.pointIds);
    expect(preview.settings).toEqual(q.settings);expect(preview.range).toEqual(rangeFor(before,original));expect(preview.sourcePointIds).toEqual(q.pointIds);expect(preview.canonicalSourcePointIds).toEqual(original.pointOrder.filter(id=>selected.has(id)));expect(preview.proposedPoints).toEqual(q.pointIds.map(sourcePointId=>{const{tick,value,curve,tension}=byId.get(sourcePointId)!;return{sourcePointId,tick,value,curve,...(tension===undefined?{}:{tension})};}));expect(preview.canonicalPointUpdates).toEqual(operations.map(operation=>operation.point));expect(preview.canonicalUpdatedPointIds).toEqual(operations.map(operation=>operation.point.id));expect(preview.changedPointIds).toEqual(q.pointIds.filter(id=>operations.some(operation=>operation.point.id===id)));expect(preview.changedPointCount).toBe(operations.length);expect(preview.canonicalTouchedPointCount).toBe(operations.length);expect(preview.canonicalLaneRevisionIncrement).toBe(operations.length);expect(preview.resultPointOrder).toEqual(canonical.automationLanes[original.id].pointOrder);expect(preview.proposedStartTick).toBe(Math.min(...actual.points.map(point=>point.tick)));expect(preview.proposedEndTick).toBe(Math.max(...actual.points.map(point=>point.tick)));return preview;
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
  function produceCurrent(c:ReturnType<typeof captureCurrent>,h:Awaited<ReturnType<typeof local>>,authored=settings){return producerFunction()(c,h.project,h.variant,authored);}

  it("[655 baseline] admits strict8 full originals explicit IDs and separately authored strict4 settings",async()=>{
    const id=await prepared(),q=await request(id);expect(common.HumanVariantRequestSchema.safeParse(q).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(q)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedAutomationPointGroupScale','expectedLane','pointIds','settings'].sort());expect(Object.keys(q.settings).sort()).toEqual(['startTick','timeScale','valueScale','valueCenter'].sort());expect(q.pointIds).toEqual(selectedPointIds);
  });

  it("[655 baseline] captures detached originals and native range without stored scalar defaults",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h),before=structuredClone(c);expect(c.pointIds).toEqual(selectedPointIds);expect(c.range).toEqual(rangeFor((await projects.getBranch(id))!,main().automationLanes[selectedLaneId]));expect('settings'in c).toBe(false);const first=produceCurrent(c,h),second=produceCurrent(c,h,{...settings,startTick:2000});expect(first.settings.startTick).toBe(1000);expect(second.settings.startTick).toBe(2000);first.pointIds.reverse();first.expectedLane.points[0].createdBy='packet mutation';first.settings.valueScale=0;expect(c).toEqual(before);
  });

  it("[655 baseline] commits actual Main Core scaling with persistence cache Undo and Redo",async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=main(),q=await request(id),service=projects as unknown as {applyBranchUnlocked:(variantId:string,tx:ProjectTransaction,actor:unknown,observation:unknown)=>Promise<unknown>},applied=vi.spyOn(service,'applyBranchUnlocked'),writeCount=writes.mock.calls.length,journalCount=journal.appendTransaction.mock.calls.length;expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!,oracle=preserved(before,after);expectPreviewOracle(q);const tx=applied.mock.calls[0][1];expect(tx.actor).toEqual(HUMAN_ACTOR);expect(tx.operations).toEqual(oracle.operations);expect(tx.checkpointPolicy).toBe('none');expect(writes.mock.calls).toHaveLength(writeCount+1);expect(journal.appendTransaction.mock.calls).toHaveLength(journalCount+1);expect(JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()).automationLanes).toEqual(after.automationLanes);for(const key of retainedKeys.filter(key=>key!=='assets'))expect(main()[key],key).toEqual(beforeMain[key]);expect(main().automationLanes).toEqual(beforeMain.automationLanes);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);expect(await projects.undo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes).toEqual(before.automationLanes);expect(await projects.redo(projectId)).toMatchObject({status:'committed'});expect((await projects.getBranch(id))!.automationLanes).toEqual(after.automationLanes);
  });

  it("scales half time through actual Main and Core",async()=>{
    settings.timeScale=0.5;const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("scales fractional time through actual Main and Core",async()=>{
    settings.timeScale=1.5;const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("scales double time through actual Main and Core",async()=>{
    settings.timeScale=2;const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("scales zero value multiplier flattening through actual Main and Core",async()=>{
    settings.valueScale=0;const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("scales negative value multiplier inversion through actual Main and Core",async()=>{
    settings.valueScale=-1;settings.valueCenter=-24;const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("scales native upper-bound center through actual Main and Core",async()=>{
    settings.valueCenter=12;const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("scales signed zero start and multiplier through actual Main and Core",async()=>{
    settings={startTick:-0,timeScale:1,valueScale:-0,valueCenter:-0};const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("rounds half-tick relative offsets exactly like Main",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].points[selectedPointIds[1]].tick=121;});settings={startTick:1000,timeScale:0.5,valueScale:1,valueCenter:0};const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,preview=expectPreviewOracle(q);expect(preview.proposedEndTick).toBe(1120);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("ends the full scaled span exactly at MAX safe tick",async()=>{
    settings={startTick:Number.MAX_SAFE_INTEGER-240,timeScale:1,valueScale:1,valueCenter:0};const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,preview=expectPreviewOracle(q);expect(preview.proposedEndTick).toBe(Number.MAX_SAFE_INTEGER);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("keeps exact values under multiplier one despite native normalization roundoff",async()=>{
    settings.valueScale=1;const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,preview=expectPreviewOracle(q);expect(preview.proposedPoints.map(point=>point.value)).toEqual(q.pointIds.map(id=>q.expectedLane.points.find(point=>point.id===id)!.value));expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("scales one explicit source point without using a focused default",async()=>{
    selectedPointIds=[targetId];settings.timeScale=99;settings.valueScale=1;const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("uses complete device native range and captured MAX device guard",async()=>{
    useLane(deviceLaneId);changeStoredMain(p=>{p.devices[deviceId].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});const oracle=preserved(before,(await projects.getBranch(id))!);expect(oracle.operations.every(operation=>operation.expectedDeviceRevision===Number.MAX_SAFE_INTEGER)).toBe(true);
  });

  it("preserves values for a fixed native range even with an authored negative multiplier",async()=>{
    useLane(deviceLaneId);changeStoredMain(p=>{const parameter=p.devices[deviceId].parameters.gain;parameter.max=parameter.min;parameter.value=parameter.min;parameter.defaultValue=parameter.min;});settings.valueScale=-100;settings.valueCenter=-120;const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,preview=expectPreviewOracle(q);expect(preview.proposedPoints.map(point=>point.value)).toEqual(q.pointIds.map(id=>q.expectedLane.points.find(point=>point.id===id)!.value));expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("retains exact values for multiplier one over an extreme finite declared range",async()=>{
    useLane(deviceLaneId);changeStoredMain(p=>{const parameter=p.devices[deviceId].parameters.gain;parameter.min=-Number.MAX_VALUE;parameter.max=Number.MAX_VALUE;parameter.value=0;parameter.defaultValue=0;});settings.valueScale=1;const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("scales an explicit nested pan source with its native center",async()=>{
    const lane=Object.values(main().automationLanes).find(row=>row.trackId!==ownerId)!;useLane(lane.id);const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,preview=expectPreviewOracle(q);expect(preview.range).toEqual({min:-1,max:1,unit:'Pan'});expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("scales explicit master originals while retaining every owner descriptor",async()=>{
    changeStoredMain(p=>{const id='master_scale_lane',pointId='master_scale_point';p.automationLanes[id]={...entity(id),trackId:masterId,target:{kind:'track',parameter:'pan'},armed:false,visible:true,points:{[pointId]:{...entity(pointId),tick:0,value:0.125,curve:'linear'}},pointOrder:[pointId]};p.tracks[masterId].automationLaneIds.push(id);});useLane('master_scale_lane');const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("preserves curves absent tension and raw finite duplicate-tick peers",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId];lane.points[selectedPointIds[0]].curve='hold';delete lane.points[selectedPointIds[0]].tension;const peer=lane.points[lane.pointOrder[2]];peer.value=9876.123456789;const id='raw_unchanged_peer';lane.points[id]={...structuredClone(peer),id};lane.pointOrder.push(id);});const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("spends one safe lane step while an unchanged selected point remains MAX",async()=>{
    settings={startTick:120,timeScale:1,valueScale:0.5,valueCenter:-24};changeStoredMain(p=>{const lane=p.automationLanes[laneId];lane.revision=Number.MAX_SAFE_INTEGER-1;lane.points[targetId].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,preview=expectPreviewOracle(q);expect(preview.changedPointCount).toBe(1);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("refuses exhausted changed point revision before effects",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].points[targetId].revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),q=await request(id);expect(()=>previewFor(q)).toThrow();await refuse(q,id);
  });

  it("refuses exhausted complete lane budget before effects",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].revision=Number.MAX_SAFE_INTEGER-1;});const id=await prepared(),q=await request(id);expect(()=>previewFor(q)).toThrow();await refuse(q,id);
  });

  it("refuses selected nonnormalized value before effects",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].points[targetId].value=1.25;});const id=await prepared(),q=await request(id);expect(()=>previewFor(q)).toThrow();await refuse(q,id);
  });

  it("refuses selected duplicate ticks before effects",async()=>{
    changeStoredMain(p=>{p.automationLanes[laneId].points[targetId].tick=p.automationLanes[laneId].points[selectedPointIds[1]].tick;});const id=await prepared(),q=await request(id);expect(()=>previewFor(q)).toThrow();await refuse(q,id);
  });

  it("refuses rounded selected tick collapse atomically",async()=>{
    settings.timeScale=Number.MIN_VALUE;const id=await prepared(),q=await request(id);expect(()=>previewFor(q)).toThrow();await refuse(q,id);
  });

  it("refuses a later unselected tick collision atomically",async()=>{
    settings={startTick:480,timeScale:1,valueScale:1,valueCenter:0};const id=await prepared(),q=await request(id);expect(()=>previewFor(q)).toThrow();await refuse(q,id);
  });

  it("refuses unsafe full rounded end atomically",async()=>{
    settings.startTick=Number.MAX_SAFE_INTEGER;const id=await prepared(),q=await request(id);expect(()=>previewFor(q)).toThrow();await refuse(q,id);
  });

  it("refuses nonfinite scaled distance atomically",async()=>{
    settings.timeScale=Number.MAX_VALUE;const id=await prepared(),q=await request(id);expect(()=>previewFor(q)).toThrow();await refuse(q,id);
  });

  it("refuses native center above the range atomically",async()=>{
    settings.valueCenter=13;const id=await prepared(),q=await request(id);expect(()=>previewFor(q)).toThrow();await refuse(q,id);
  });

  it("refuses native center below the range atomically",async()=>{
    settings.valueCenter=-61;const id=await prepared(),q=await request(id);expect(()=>previewFor(q)).toThrow();await refuse(q,id);
  });

  it("refuses out-of-range transformed values without clamping atomically",async()=>{
    settings.valueScale=4;const id=await prepared(),q=await request(id);expect(()=>previewFor(q)).toThrow();await refuse(q,id);
  });

  it("refuses nonfinite transformed values atomically",async()=>{
    settings.valueScale=Number.MAX_VALUE;const id=await prepared(),q=await request(id);expect(()=>previewFor(q)).toThrow();await refuse(q,id);
  });

  it("keeps identity scaling out of history before unrelated stored-overlap validation",async()=>{
    settings={startTick:120,timeScale:1,valueScale:1,valueCenter:0};changeStoredMain(p=>{const lane=p.automationLanes[laneId];lane.points[lane.pointOrder[2]].tick=120;lane.pointOrder.reverse();lane.revision=Number.MAX_SAFE_INTEGER;for(const point of Object.values(lane.points))point.revision=Number.MAX_SAFE_INTEGER;});const id=await prepared(),q=await request(id),h=await local(id),c=captureCurrent(h),preview=expectPreviewOracle(q);expect(preview.changedPointCount).toBe(0);expect(preview.resultPointOrder).toEqual(q.expectedLane.pointOrder);expect(()=>produceCurrent(c,h)).toThrow();expect(actualScale((await projects.getBranch(id))!).operations).toEqual([]);await refuse(q,id);
  });

  it("withholds ineffective single-point settings even with arbitrary positive time multiplier",async()=>{
    selectedPointIds=[targetId];settings={startTick:360,timeScale:999,valueScale:-1e300,valueCenter:-24};const id=await prepared(),q=await request(id),h=await local(id),c=captureCurrent(h),preview=expectPreviewOracle(q);expect(preview.changedPointCount).toBe(0);expect(()=>produceCurrent(c,h)).toThrow();await refuse(q,id);
  });

  it("strictly requires all four authored scalars without defaults or coercion",async()=>{
    const id=await prepared(),q=await request(id),h=await local(id),c=captureCurrent(h);for(const key of['startTick','timeScale','valueScale','valueCenter']as const){for(const value of[undefined,null,'1',NaN,Infinity]){const authored={...settings,[key]:value};expect(common.HumanVariantRequestSchema.safeParse({...q,settings:authored}).success).toBe(false);expect(()=>producerFunction()(c,h.project,h.variant,authored as unknown as common.HumanVariantAutomationPointGroupScaleSettings)).toThrow();await refuse({...q,settings:authored},id);}}
  });

  it("strictly refuses nonpositive time and unsafe absolute starts",async()=>{
    const id=await prepared(),q=await request(id);for(const authored of[{...settings,timeScale:0},{...settings,timeScale:-1},{...settings,startTick:-1},{...settings,startTick:1.5},{...settings,startTick:Number.MAX_SAFE_INTEGER+1}]){expect(common.HumanVariantRequestSchema.safeParse({...q,settings:authored}).success).toBe(false);await refuse({...q,settings:authored},id);}
  });

  it("refuses omitted duplicate unknown or over512 source IDs without inferring focus",async()=>{
    const id=await prepared(),q=await request(id),h=await local(id);for(const ids of[undefined,[],[targetId,targetId],['unknown_point'],Array.from({length:513},(_,i)=>'point_'+i)]){expect(()=>captureFunction()(h.review,h.project,h.variant,selectedLaneId,ids as string[])).toThrow();await refuse({...q,pointIds:ids},id);}
  });

  it("refuses caller operations extra range and extra setting fields",async()=>{
    const id=await prepared(),q=await request(id);for(const bad of[{...q,operations:[]},{...q,range:{min:0,max:1}},{...q,settings:{...settings,seed:1}},{...q,leaseId:'caller_lease'}]){expect(common.HumanVariantRequestSchema.safeParse(bad).success).toBe(false);await refuse(bad,id);}
  });

  it("requires all three current observation frames before scaling",async()=>{
    const id=await prepared(),q=await request(id);for(const bad of[{...q,expectedComparison:{...q.expectedComparison,stateSha256:'f'.repeat(64)}},{...q,expectedProject:{...q.expectedProject,revision:q.expectedProject.revision+1}},{...q,expectedVariant:{...q.expectedVariant,createdAt:'2026-01-01T00:00:00.000Z'}}])await refuse(bad,id);
  });

  it("rejects detached capture range points lane context and name tampering",async()=>{
    const id=await prepared(),h=await local(id),c=captureCurrent(h);for(const change of[(x:typeof c)=>{x.range.min--;},(x:typeof c)=>{x.points.reverse();},(x:typeof c)=>{x.points[0].createdBy+=' altered';},(x:typeof c)=>{x.lane.visible=!x.lane.visible;},(x:typeof c)=>{x.context.devices[0].name+=' altered';},(x:typeof c)=>{x.projectName+=' altered';},(x:typeof c)=>{x.variantName+=' altered';}]){const altered=structuredClone(c);change(altered);expect(()=>produceCurrent(altered,h)).toThrow();}
  });

  it("requires its complete scaling observation without fallback",async()=>{
    const id=await prepared(),h=await local(id);delete h.review.comparison.variantAutomationPointGroupScaleContext;expect(()=>captureCurrent(h)).toThrow();
  });

  it("refuses missing or reversed captured device ranges before any mutation",async()=>{
    useLane(deviceLaneId);const id=await prepared(),h=await local(id),q=await request(id);for(const mode of['missing','reversed']){const bad=structuredClone(q),device=bad.expectedAutomationPointGroupScale.devices.find(row=>row.id===deviceId)!;if(mode==='missing')device.parameters=device.parameters.filter(row=>row.key!=='gain');else device.parameters.find(row=>row.key==='gain')!.parameter.min=25;const review=structuredClone(h.review);review.comparison.variantAutomationPointGroupScaleContext=bad.expectedAutomationPointGroupScale;expect(()=>captureFunction()(review,h.project,h.variant,selectedLaneId,selectedPointIds)).toThrow();await refuse(bad,id);}
  });

  it("keeps numeric caller canonical and saved point order distinct",async()=>{
    const keys=["2", "10", "1"];changeStoredMain(p=>{const lane=p.automationLanes[laneId],old=Object.values(lane.points);lane.points=Object.fromEntries(old.map((point,index)=>[keys[index],{...point,id:keys[index]}]));lane.pointOrder=[keys[1],keys[0],keys[2]];});selectedPointIds=[keys[0],keys[1]];const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("keeps metadata-shaped caller canonical and saved point order distinct",async()=>{
    const keys=["revision", "createdAt", "updatedBy"];changeStoredMain(p=>{const lane=p.automationLanes[laneId],old=Object.values(lane.points);lane.points=Object.fromEntries(old.map((point,index)=>[keys[index],{...point,id:keys[index]}]));lane.pointOrder=[keys[1],keys[0],keys[2]];});selectedPointIds=[keys[0],keys[1]];const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!;expectPreviewOracle(q);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });

  it("scales512 caller IDs with exact changed-point lane costs and preserved peers",async()=>{
    changeStoredMain(p=>{const lane=p.automationLanes[laneId],template=lane.points[targetId];lane.points=Object.fromEntries(Array.from({length:512},(_,i)=>{const id='scale_point_'+i;return[id,{...structuredClone(template),id,tick:i*120,value:0.5,curve:'bezier' as const}];}));lane.pointOrder=Object.keys(lane.points);});selectedPointIds=[...main().automationLanes[laneId].pointOrder].reverse();settings={startTick:100000,timeScale:0.5,valueScale:1,valueCenter:0};const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,preview=expectPreviewOracle(q);expect(preview.changedPointCount).toBe(512);expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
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
    const id=await prepared(),h=await local(id),c=captureCurrent(h),q=await request(id);drift(id,'Main');const current=main();expect(()=>producerFunction()(c,current,current.variants[id],settings)).toThrow();await refuse(q,id);
  });

  it("refuses queued point drift at group scale admission",async()=>{
    const id=await prepared(),q=await request(id),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes(),queue=(projects as unknown as {mutateProject<T>(key:string,task:()=>Promise<T>):Promise<T>}).mutateProject.bind(projects);let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;}),held=queue('branch:'+id,async()=>{await gate;drift(id,'point');});const pending=projects.manageHumanVariants(q);await Promise.resolve();release();await held;const driftedMain=main(),driftedBranch=await projects.getBranch(id);expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });


  it("preserves late snapshot point drift and retained attempted scale snapshot",async()=>{
    const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,beforeMain=main(),oldSnapshot=beforeMain.variants[id].snapshotAssetId,oldAssets=structuredClone(beforeMain.assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;let driftedMain:AIMuseProject|undefined,driftedBranch:AIMuseProject|undefined;const change=()=>{drift(id,'point');driftedMain=structuredClone(main());driftedBranch=structuredClone(privateBranch(id).current);};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(driftedMain).toBeDefined();expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(oldAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString())as AIMuseProject;preserved(before,candidate);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);
  });

  it("preserves late graph owner drift and retained attempted scale snapshot",async()=>{
    const id=await prepared(),q=await request(id),before=(await projects.getBranch(id))!,beforeMain=main(),oldSnapshot=beforeMain.variants[id].snapshotAssetId,oldAssets=structuredClone(beforeMain.assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;let driftedMain:AIMuseProject|undefined,driftedBranch:AIMuseProject|undefined;const change=()=>{drift(id,'owner');driftedMain=structuredClone(main());driftedBranch=structuredClone(privateBranch(id).current);};audio.prepareProject.mockImplementationOnce(async()=>{change();});expect(await projects.manageHumanVariants(q)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(driftedMain).toBeDefined();expect(main()).toEqual(driftedMain);expect(await projects.getBranch(id)).toEqual(driftedBranch);expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(oldAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString())as AIMuseProject;preserved(before,candidate);expect([...await readFile(sourceFile)]).toEqual([0,1,2,255]);
  });

  it("captures all123 owners while preserving every unrelated descriptor",async()=>{
    changeStoredMain(p=>{const n=123-Object.keys(p.tracks).length;for(let i=0;i<n;i++){const track=createTrack('audio','Recorded peer '+i,'#123456',HUMAN_ACTOR);track.routing.outputTrackId=masterId;p.tracks[track.id]=track;p.trackOrder.push(track.id);}});const id=await prepared(),h=await local(id),c=captureCurrent(h),before=(await projects.getBranch(id))!;expect(c.context.tracks).toHaveLength(123);expect(await projects.manageHumanVariants(produceCurrent(c,h))).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!);
  });
});
