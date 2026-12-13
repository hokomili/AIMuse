import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedKeys } from '../fixtures/variant-request';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AIMuseProjectSchema, createProject, entityBase, HUMAN_ACTOR, nowIso, type AIMuseProject, type SfxDeliverable } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import { ticksToSamples } from '../../packages/core/src/time';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type CustomLoopRangeRequest = Extract<common.HumanVariantRequest, { action: 'edit-sfx-deliverable-custom-loop-range' }>;
type Context = { deliverables: SfxDeliverable[]; frameRanges: {deliverableId:string;initializationFrameCount:number|null}[] };
const retainedKeys = ['name','lyrics','settings','tracks','trackOrder','devices','automationLanes','clips','takeLanes','compSegments','sends','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant SFX deliverable Custom loop range proposals', () => {
  let root: string, serial = 0, projectId: string, targetId: string, peerId: string, sourceFile: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_SFX_DELIVERABLE_CUSTOM_LOOP_RANGE_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-11T09:10:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-sfx-custom-loop-range-')); await mkdir(root, { recursive: true });
    sourceFile = join(root, 'retained-synthetic-source.dat'); await writeFile(sourceFile, Uint8Array.from([0,1,2,255]));
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]);
    state = projects as unknown as typeof state; const project = createProject('sfx'); project.settings.sampleRate=48000;project.settings.ppq=960;for(const event of Object.values(project.tempoEvents))event.bpm=120; project.name = 'Main SFX project'; project.lyrics = 'Literal Main text <img src=x> &🙂\n';
    const original: SfxDeliverable = { ...entityBase('sfx', HUMAN_ACTOR), name: ' Original <img src=x> &🙂\n', startTick: 0, endTick: 960, variantCount: 3, tags: ['literal <img src=x>', '🙂', 'repeat', 'repeat'], seamlessLoop: false,
      loopStartSample: 1, loopEndSample: 123, tailMilliseconds: 1234, variation: { seed: -17, pitchRangeSemitones: 0.1234567890123456, gainRangeDb: 1.234567890123456, timingRangeMilliseconds: 234.5678901234567 }, targetLufs: -18.123456789012344, namingTemplate: '{name}_<img src=x>_{index}&🙂', exportFormat: 'wav' };
    const target = AIMuseProjectSchema.shape.sfxDeliverables.valueType.parse(original), peer = AIMuseProjectSchema.shape.sfxDeliverables.valueType.parse({ ...structuredClone(target), ...entityBase('sfx', HUMAN_ACTOR), startTick: 1920, endTick: 2880, tailMilliseconds: 0 });
    targetId = target.id; peerId = peer.id; project.sfxDeliverables = { [targetId]: target, [peerId]: peer }; for(const row of Object.values(project.sfxDeliverables)){delete row.loopStartSample;delete row.loopEndSample;}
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
  const prepared = async () => (await projects.createBranch(projectId, 'SFX Custom loop range proposal', HUMAN_ACTOR)).variantId;
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function originals(project: AIMuseProject): Context {
    const deliverables=Object.values(project.sfxDeliverables).map(row=>AIMuseProjectSchema.shape.sfxDeliverables.valueType.parse(structuredClone(row)));
    return{deliverables,frameRanges:deliverables.map(row=>{const frames=ticksToSamples(project,row.endTick)-ticksToSamples(project,row.startTick);return{deliverableId:row.id,initializationFrameCount:Number.isSafeInteger(frames)&&frames>0?frames:null};})};
  }
  function setCustomLoop(project:AIMuseProject,id:string,enabled:boolean){const row=project.sfxDeliverables[id];if(enabled){row.loopStartSample=1;row.loopEndSample=123;}else{delete row.loopStartSample;delete row.loopEndSample;}}
  function loopChanges(project:AIMuseProject,id:string,enabled:boolean){return enabled?{loopStartSample:0,loopEndSample:originals(project).frameRanges.find(row=>row.deliverableId===id)!.initializationFrameCount!}:{loopStartSample:undefined,loopEndSample:undefined};}
  async function request(id: string, customLoopRange = true): Promise<CustomLoopRangeRequest> {
    const comparison = await compare(id), context = originals((await projects.getBranch(id))!);
    return { action: 'edit-sfx-deliverable-custom-loop-range', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedSfxDeliverableLoopRangeEdit: context, expectedDeliverable: structuredClone(context.deliverables.find(row => row.id === targetId)!), customLoopRange };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantSfxDeliverableCustomLoopRangeEditDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantSfxDeliverableCustomLoopRangeEditDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantSfxDeliverableCustomLoopRangeEditRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantSfxDeliverableCustomLoopRangeEditRequest; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(main()); change(project); state.projects.set(projectId, project); }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string, message?: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({
      kind: 'edit', result: { status: 'conflict', ...(message ? { message: expect.stringContaining(message) } : {}) },
    }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }

  it('[534 baseline] admits only the strict full captured SFX Custom loop range proposal', async () => {
    const id = await prepared(), value = await request(id); expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedSfxDeliverableLoopRangeEdit','expectedDeliverable','customLoopRange'].sort());
    expect(value.expectedSfxDeliverableLoopRangeEdit).toEqual(originals((await projects.getBranch(id))!));
  });
  it('[534 baseline] captures and detaches full literal deliverable originals and produces a strict boolean Custom loop range', async () => {
    const id = await prepared(), h = await local(id), captured = captureFunction()(h.review,h.project,h.variant,targetId), before = structuredClone(captured), packet = producerFunction()(captured,h.project,h.variant,true);
    expect(Object.keys(captured).sort()).toEqual(['review','context','deliverable','projectName','variantName'].sort()); expect(captured.context).toEqual(originals((await projects.getBranch(id))!)); expect(captured.deliverable).toEqual(captured.context.deliverables[0]);
    expect(packet).toEqual(await request(id)); expect(packet.expectedSfxDeliverableLoopRangeEdit).not.toBe(captured.context); expect(packet.expectedDeliverable).not.toBe(captured.deliverable);
    expect(captured.review.observedProject).toBe(h.project); expect(captured.review.expectedProject).not.toBe(h.review.expectedProject); expect(captured.review.comparison.comparisonCapture).not.toBe(h.review.comparison.comparisonCapture);
    packet.expectedSfxDeliverableLoopRangeEdit.deliverables[0].tags.push('packet mutation'); packet.expectedDeliverable.variation.seed++; expect(captured).toEqual(before); expect(h.project.sfxDeliverables).toEqual(main().sfxDeliverables);
  });
  it('changes only the complete chosen branch deliverable and preserves Main music and original assets through history and reload', async () => {
    const id = await prepared(), value = await request(id), before = (await projects.getBranch(id))!, beforeMain = structuredClone(main()), oldSnapshot = main().variants[id].snapshotAssetId;
    expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}}); const after = (await projects.getBranch(id))!;
    for (const key of retainedKeys) { expect(after[key],key).toEqual(before[key]); expect(main()[key],key).toEqual(beforeMain[key]); }
    expect(after.sfxDeliverables).toEqual({...before.sfxDeliverables,[targetId]:{...before.sfxDeliverables[targetId],...loopChanges(before,targetId,value.customLoopRange),revision:before.sfxDeliverables[targetId].revision+1,updatedAt:nowIso(),updatedBy:HUMAN_ACTOR.id}});
    expect(after.assets).toEqual(before.assets); expect(main().sfxDeliverables).toEqual(beforeMain.sfxDeliverables); for (const [key,asset] of Object.entries(beforeMain.assets)) expect(main().assets[key]).toEqual(asset);
    const newSnapshot = main().variants[id].snapshotAssetId; expect(newSnapshot).not.toBe(oldSnapshot); expect(Object.keys(main().assets).filter(key => !(key in beforeMain.assets))).toEqual([newSnapshot]);
    const bytes = await snapshotBytes(); (projects as unknown as {branches:Map<string,unknown>}).branches.delete(id); expect((await projects.getBranch(id))!.sfxDeliverables).toEqual(after.sfxDeliverables);
    expect((await projects.undo(projectId,HUMAN_ACTOR)).status).toBe('committed'); expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot); expect((await projects.getBranch(id))!.sfxDeliverables).toEqual(before.sfxDeliverables);
    expect((await projects.redo(projectId,HUMAN_ACTOR)).status).toBe('committed'); expect(main().variants[id].snapshotAssetId).toBe(newSnapshot); expect((await projects.getBranch(id))!.sfxDeliverables).toEqual(after.sfxDeliverables); expect(await snapshotBytes()).toEqual(bytes);
  });
  it.each(['wav','flac','mp3'] as const)('updates Custom loop range for recorded %s output preferences without rendering or replacing their full metadata', async format => {
    changeStoredMain(p=>{p.sfxDeliverables[targetId].exportFormat=format;}); const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(before.sfxDeliverables[targetId].exportFormat).toBe(format);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.sfxDeliverables[targetId]).toEqual({...before.sfxDeliverables[targetId],...loopChanges(before,targetId,value.customLoopRange),revision:before.sfxDeliverables[targetId].revision+1,updatedAt:nowIso(),updatedBy:HUMAN_ACTOR.id});
  });
  it('retains every offered original and duplicate literal name beyond comparison pages', async () => {
    changeStoredMain(p=>{for(let i=0;i<121;i++){const row={...structuredClone(p.sfxDeliverables[targetId]),...entityBase('sfx',HUMAN_ACTOR)};p.sfxDeliverables[row.id]=row;}});const id=await prepared(),h=await local(id),last=Object.keys(main().sfxDeliverables).at(-1)!,capture=captureFunction()(h.review,h.project,h.variant,last);expect(capture.context.deliverables).toHaveLength(123);expect(capture.context.deliverables.map(row=>row.id)).toEqual(Object.keys(main().sfxDeliverables));expect(capture.deliverable.id).toBe(last);expect(h.review.comparison.sfxChanges).toBeUndefined();expect(producerFunction()(capture,h.project,h.variant,true).expectedDeliverable.id).toBe(last);
  });
  it('preserves exact maximum literal names and admits a strict boolean Custom loop range proposal', async () => {
    changeStoredMain(p=>{p.sfxDeliverables[targetId].name='界'.repeat(500);});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),value=producerFunction()(capture,h.project,h.variant,true);expect(capture.deliverable.name).toHaveLength(500);expect(value.customLoopRange).toBe(true);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});
  });
  it.each([0,1,-1,1.5,NaN,Infinity,-Infinity,'true','false',null,undefined,{},[]].map(input=>({input,label:typeof input+':'+(typeof input==='object'?JSON.stringify(input):String(input))})))('refuses invalid authored Custom loop range $label before any effects', async ({input}) => {
    const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId);expect(()=>producerFunction()(capture,h.project,h.variant,input as unknown as boolean)).toThrow();await refuse({...value,customLoopRange:input},id);
  });
  it.each([true,false])('refuses unchanged Custom loop range %s without preparing journaling or writing', async customLoopRange => {
    changeStoredMain(p=>{setCustomLoop(p,targetId,customLoopRange);});const id=await prepared(),value=await request(id,customLoopRange),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(()=>producerFunction()(capture,h.project,h.variant,value.customLoopRange)).toThrow(/Change/);await refuse(value,id);
  });
  it('rejects every undeclared request key before effects', async () => {
    const id = await prepared();
    const packet = withRejectedKeys(await request(id), {
      actor: 'forged', operations: [], changes: 'forged', deliverableId: 'forged', expectedCustomLoopRange: 'forged',
      render: 'forged', export: 'forged',
    });
    await refuse(packet, id);
  });
  it.each(['name','id','createdAt','revision','tags','variation','tail','loop','loop-flag','count','format'] as const)('refuses forged full selected deliverable %s', async field => {
    const id=await prepared(),value=await request(id),row=value.expectedDeliverable;if(field==='name')row.name+=' forged';else if(field==='id')row.id=peerId;else if(field==='createdAt')row.createdAt='2000-01-01T00:00:00.000Z';else if(field==='revision')row.revision++;else if(field==='tags')row.tags.reverse();else if(field==='variation')row.variation.seed++;else if(field==='tail')row.tailMilliseconds++;else if(field==='loop')row.loopStartSample=0;else if(field==='loop-flag')row.seamlessLoop=!row.seamlessLoop;else if(field==='count')row.variantCount++;else row.exportFormat='mp3';await refuse(value,id);
  });
  it.each(['missing','duplicate','extra','missing-field','empty-name','bad-seed','bad-tick','bad-count','bad-loop-flag','bad-loop'] as const)('withholds malformed complete capture %s without Main fallback', async mode => {
    const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)},ctx=review.comparison.variantSfxDeliverableLoopRangeEditContext!,row=ctx.deliverables[0];
    if(mode==='missing')delete review.comparison.variantSfxDeliverableLoopRangeEditContext;else if(mode==='duplicate')ctx.deliverables.push(structuredClone(row));else if(mode==='extra')Object.assign(row,{operations:[]});else if(mode==='missing-field')delete(row as {tags?:string[]}).tags;else if(mode==='empty-name')row.name='';else if(mode==='bad-seed')row.variation.seed=0.5;else if(mode==='bad-tick')row.startTick=-1;else if(mode==='bad-loop-flag')Object.assign(row,{seamlessLoop:'false'});else if(mode==='bad-count')row.variantCount=0;else row.loopStartSample=-1;
    expect(()=>captureFunction()(review,h.project,h.variant,targetId)).toThrow();expect(main()).toEqual(h.project);
  });
  it('admits an explicit empty capture without inventing targets from Main or read-only changes', async () => {
    const id=await prepared(),h=await local(id),review={...h.review,comparison:{...h.review.comparison,variantSfxDeliverableLoopRangeEditContext:{deliverables:[],frameRanges:[]}}};expect(model.variantSfxDeliverableCustomLoopRangeEditDraftContext(review,h.project,h.variant)).toEqual({deliverables:[],frameRanges:[]});expect(()=>captureFunction()(review,h.project,h.variant,targetId)).toThrow();
  });
  it.each(['context','deliverable','projectName','variantName','comparison','private-frame'] as const)('refuses altered pure capture %s preserving the original', async field => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),deliverable:structuredClone(capture.deliverable),review:{...capture.review,comparison:structuredClone(capture.review.comparison)}};
    if(field==='context')forged.context.deliverables[1].tags.push('forged peer');else if(field==='deliverable')forged.deliverable.variation.seed++;else if(field==='projectName')forged.projectName+=' forged';else if(field==='variantName')forged.variantName+=' forged';else if(field==='comparison')forged.review.comparison.variantSfxDeliverableLoopRangeEditContext!.deliverables[0].name+=' forged';else Object.assign(forged.review.comparison.comparisonCapture,{operations:[]});
    expect(()=>producerFunction()(forged,h.project,h.variant,true)).toThrow();expect(capture).toEqual(before);
  });
  it.each(['object','revision','creation','status','foreign-variant'] as const)('refuses stale pure owner %s', async mode => {
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),variant={...h.variant};
    if(mode==='revision')variant.revision++;else if(mode==='creation')variant.createdAt='2000-01-01T00:00:00.000Z';else if(mode==='status')variant.status='discarded';else if(mode==='foreign-variant')variant.id='foreign_variant';
    expect(()=>producerFunction()(capture,mode==='object'?structuredClone(h.project):h.project,variant,true)).toThrow();
  });
  it.each(['target','peer','Main','hash','creation','discard'] as const)('rejects current complete comparison drift %s', async mode => {
    const id=await prepared(),value=await request(id);if(mode==='target')privateBranch(id).current.sfxDeliverables[targetId].variation.seed++;else if(mode==='peer')privateBranch(id).current.sfxDeliverables[peerId].tags.reverse();else if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' Main drift';});else if(mode==='hash')value.expectedComparison.stateSha256='a'.repeat(64);else if(mode==='creation')value.expectedVariant.createdAt='2000-01-01T00:00:00.000Z';else await projects.manageHumanVariants({action:'discard',...frame(id)});
    await refuse(value, id, mode === 'hash' ? 'before editing the SFX custom loop range.' : undefined);
  });
  it.each(['target','peer','Main'] as const)('rechecks queued complete originals %s before effects', async mode => {
    const id=await prepared(),value=await request(id),gate=projects as unknown as{mutateProject:<T>(key:string,action:()=>Promise<T>)=>Promise<T>};let release!:()=>void,entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),held=gate.mutateProject('branch:'+id,async()=>{entered();await new Promise<void>(resolve=>{release=resolve;});});await started;
    const pending=projects.manageHumanVariants(value);if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' queued drift';});else privateBranch(id).current.sfxDeliverables[mode==='target'?targetId:peerId].variation.seed++;const before=(await projects.getBranch(id))!,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(await projects.getBranch(id)).toEqual(before);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });
  it('admits only one simultaneous use of the same complete captured proposal', async () => {const id=await prepared(),value=await request(id),results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);expect((await projects.getBranch(id))!.sfxDeliverables[targetId].loopStartSample!==undefined).toBe(value.customLoopRange);});
  it.each([true,false])('accepts boolean Custom loop range %s preserving every unrelated original field', async customLoopRange => {
    changeStoredMain(p=>{setCustomLoop(p,targetId,!customLoopRange);});const id=await prepared(),h=await local(id),captured=captureFunction()(h.review,h.project,h.variant,targetId),value=producerFunction()(captured,h.project,h.variant,customLoopRange),before=(await projects.getBranch(id))!;
    expect(value.customLoopRange).toBe(customLoopRange);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});
    expect((await projects.getBranch(id))!.sfxDeliverables[targetId]).toEqual({...before.sfxDeliverables[targetId],...loopChanges(before,targetId,customLoopRange),revision:before.sfxDeliverables[targetId].revision+1,updatedAt:nowIso(),updatedBy:HUMAN_ACTOR.id});
  });
  it('selects the explicit peer Custom loop range without guessing from Main or changed-only rows',async()=>{
    const id=await prepared(),h=await local(id),captured=captureFunction()(h.review,h.project,h.variant,peerId),value=producerFunction()(captured,h.project,h.variant,true),before=(await projects.getBranch(id))!;
    expect(value.expectedDeliverable).toEqual(before.sfxDeliverables[peerId]);expect(h.review.comparison.sfxChanges).toBeUndefined();expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expect(after.sfxDeliverables[targetId]).toEqual(before.sfxDeliverables[targetId]);expect(after.sfxDeliverables[peerId]).toEqual({...before.sfxDeliverables[peerId],...loopChanges(before,peerId,true),revision:before.sfxDeliverables[peerId].revision+1,updatedAt:nowIso(),updatedBy:HUMAN_ACTOR.id});
  });


  it.each(['current','queued']as const)('rejects a changed Custom loop range flag in %s originals before effects',async mode=>{
    const id=await prepared(),value=await request(id);if(mode==='current'){setCustomLoop(privateBranch(id).current,targetId,true);await refuse(value,id);return;}
    const gate=projects as unknown as{mutateProject:<T>(key:string,action:()=>Promise<T>)=>Promise<T>};let release!:()=>void,entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),held=gate.mutateProject('branch:'+id,async()=>{entered();await new Promise<void>(resolve=>{release=resolve;});});await started;const pending=projects.manageHumanVariants(value);setCustomLoop(privateBranch(id).current,targetId,true);
    const before=(await projects.getBranch(id))!,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!.sfxDeliverables).toEqual(before.sfxDeliverables);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });


  it.each([true,false])('keeps independent Seamless loop %s through initialization and removal',async seamlessLoop=>{
    changeStoredMain(p=>{p.sfxDeliverables[targetId].seamlessLoop=seamlessLoop;});const id=await prepared(),before=(await projects.getBranch(id))!,initial=await request(id,true);
    expect(initial.expectedSfxDeliverableLoopRangeEdit.frameRanges[0].initializationFrameCount).toBe(24000);
    expect(await projects.manageHumanVariants(initial)).toMatchObject({kind:'edit',result:{status:'committed'}});const custom=(await projects.getBranch(id))!;
    expect(custom.sfxDeliverables[targetId]).toEqual({...before.sfxDeliverables[targetId],loopStartSample:0,loopEndSample:24000,revision:before.sfxDeliverables[targetId].revision+1,updatedAt:nowIso(),updatedBy:HUMAN_ACTOR.id});expect(custom.sfxDeliverables[targetId].seamlessLoop).toBe(seamlessLoop);
    const removed=await request(id,false);expect(await projects.manageHumanVariants(removed)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;
    expect(after.sfxDeliverables[targetId]).toEqual({...custom.sfxDeliverables[targetId],loopStartSample:undefined,loopEndSample:undefined,revision:custom.sfxDeliverables[targetId].revision+1,updatedAt:nowIso(),updatedBy:HUMAN_ACTOR.id});expect(after.sfxDeliverables[targetId].seamlessLoop).toBe(seamlessLoop);expect(after.sfxDeliverables[peerId]).toEqual(before.sfxDeliverables[peerId]);
    const h=await local(id),capture=model.captureVariantSfxDeliverableTailEditDraft(h.review,h.project,h.variant,targetId);
    if(seamlessLoop){expect(()=>model.variantSfxDeliverableTailEditRequest(capture,h.project,h.variant,7)).toThrow(/seamless-loop/);}else{
      const tail=model.variantSfxDeliverableTailEditRequest(capture,h.project,h.variant,7);expect(await projects.manageHumanVariants(tail)).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.sfxDeliverables[targetId].tailMilliseconds).toBe(7);
    }
  });
  it.each([{sampleRate:44100,expected:22050},{sampleRate:48000,expected:24000}])('uses compared branch sample rate $sampleRate for $expected initialization frames',async({sampleRate,expected})=>{
    const id=await prepared();privateBranch(id).current.settings.sampleRate=sampleRate as AIMuseProject['settings']['sampleRate'];const value=await request(id,true),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId);
    expect(capture.context.frameRanges[0].initializationFrameCount).toBe(expected);expect(value.expectedSfxDeliverableLoopRangeEdit.frameRanges[0].initializationFrameCount).toBe(expected);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.sfxDeliverables[targetId].loopEndSample).toBe(expected);expect(main().settings.sampleRate).toBe(48000);
  });
  it.each([{bpm:60,expected:48000},{bpm:240,expected:12000}])('uses actual observed tempo $bpm for $expected initialization frames',async({bpm,expected})=>{
    const id=await prepared(),branch=privateBranch(id).current;branch.tempoEvents[branch.tempoOrder[0]].bpm=bpm;const value=await request(id,true);expect(value.expectedSfxDeliverableLoopRangeEdit.frameRanges[0].initializationFrameCount).toBe(expected);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.sfxDeliverables[targetId].loopEndSample).toBe(expected);
  });
  it('matches normal separate endpoint rounding across a nonzero linear tempo range',async()=>{
    const id=await prepared(),branch=privateBranch(id).current,first={...entityBase('tempo',HUMAN_ACTOR),tick:0,bpm:120,curve:'linear' as const},second={...entityBase('tempo',HUMAN_ACTOR),tick:960,bpm:240,curve:'step' as const};
    branch.tempoEvents={[first.id]:first,[second.id]:second};branch.tempoOrder=[first.id,second.id];branch.sfxDeliverables[targetId].startTick=240;branch.sfxDeliverables[targetId].endTick=960;
    const expected=Math.round(24000*Math.log(2))-Math.round(24000*Math.log(1.25));expect(expected).toBe(11281);expect(Math.round(24000*Math.log(1.6))).toBe(11280);
    const value=await request(id,true);expect(value.expectedSfxDeliverableLoopRangeEdit.frameRanges[0].initializationFrameCount).toBe(expected);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.sfxDeliverables[targetId]).toMatchObject({startTick:240,endTick:960,loopStartSample:0,loopEndSample:11281});
  });
  it.each([true,false])('gates unsafe initialization but permits existing custom range removal %s',async customLoopRange=>{
    changeStoredMain(p=>{p.sfxDeliverables[targetId].endTick=Number.MAX_SAFE_INTEGER;setCustomLoop(p,targetId,!customLoopRange);});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),value=await request(id,customLoopRange);
    expect(capture.context.frameRanges[0].initializationFrameCount).toBeNull();expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    if(customLoopRange){expect(()=>producerFunction()(capture,h.project,h.variant,true)).toThrow(/positive safe observed frame range/);await refuse(value,id);return;}
    const before=(await projects.getBranch(id))!;expect(producerFunction()(capture,h.project,h.variant,false)).toEqual(value);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.sfxDeliverables[targetId]).toEqual({...before.sfxDeliverables[targetId],loopStartSample:undefined,loopEndSample:undefined,revision:before.sfxDeliverables[targetId].revision+1,updatedAt:nowIso(),updatedBy:HUMAN_ACTOR.id});
  });
  it.each(['only-start','only-end','equal','reversed']as const)('refuses unavailable custom interval '+ '%s without inventing a state',async mode=>{
    const id=await prepared(),row=privateBranch(id).current.sfxDeliverables[targetId];row.loopStartSample=1;row.loopEndSample=123;if(mode==='only-start')delete row.loopEndSample;else if(mode==='only-end')delete row.loopStartSample;else if(mode==='equal')row.loopEndSample=1;else row.loopEndSample=0;
    const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),value=await request(id,false);expect(()=>producerFunction()(capture,h.project,h.variant,false)).toThrow(/absent or complete safe/);await refuse(value,id);
  });
  it.each(['missing ranges','missing range','extra range','reordered range','wrong identity','zero count','negative count','fractional count','unsafe count','extra field']as const)('withholds malformed complete frame context %s',async mode=>{
    const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)},ctx=review.comparison.variantSfxDeliverableLoopRangeEditContext!;
    if(mode==='missing ranges')delete(ctx as {frameRanges?:unknown}).frameRanges;else if(mode==='missing range')ctx.frameRanges.shift();else if(mode==='extra range')ctx.frameRanges.push(structuredClone(ctx.frameRanges[0]));else if(mode==='reordered range')ctx.frameRanges.reverse();else if(mode==='wrong identity')ctx.frameRanges[0].deliverableId='foreign';else if(mode==='zero count')ctx.frameRanges[0].initializationFrameCount=0;else if(mode==='negative count')ctx.frameRanges[0].initializationFrameCount=-1;else if(mode==='fractional count')ctx.frameRanges[0].initializationFrameCount=.5;else if(mode==='unsafe count')ctx.frameRanges[0].initializationFrameCount=Number.MAX_SAFE_INTEGER+1;else Object.assign(ctx.frameRanges[0],{render:true});
    expect(()=>captureFunction()(review,h.project,h.variant,targetId)).toThrow();expect(main()).toEqual(h.project);
  });
  it('refuses forged observed frame counts before any effects',async()=>{
    const id=await prepared(),value=await request(id,true);value.expectedSfxDeliverableLoopRangeEdit.frameRanges[0].initializationFrameCount!++;expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);await refuse(value,id);
    const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context)};forged.context.frameRanges[0].initializationFrameCount!++;expect(()=>producerFunction()(forged,h.project,h.variant,true)).toThrow();expect(capture).toEqual(before);
  });
  it.each(['current','queued']as const)('rechecks observed tempo-derived frame context in %s ownership',async mode=>{
    const id=await prepared(),value=await request(id,true),change=()=>{const branch=privateBranch(id).current;branch.tempoEvents[branch.tempoOrder[0]].bpm++;};if(mode==='current'){change();await refuse(value,id);return;}
    const gate=projects as unknown as{mutateProject:<T>(key:string,action:()=>Promise<T>)=>Promise<T>};let release!:()=>void,entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),held=gate.mutateProject('branch:'+id,async()=>{entered();await new Promise<void>(resolve=>{release=resolve;});});await started;const pending=projects.manageHumanVariants(value);change();
    const before=(await projects.getBranch(id))!,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect((await projects.getBranch(id))!).toEqual(before);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });
  it('does not reinitialize existing custom points after a musical range change',async()=>{
    changeStoredMain(p=>{setCustomLoop(p,targetId,true);p.sfxDeliverables[targetId].endTick=1920;});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId);expect(capture.context.frameRanges[0].initializationFrameCount).toBe(48000);expect(capture.deliverable).toMatchObject({loopStartSample:1,loopEndSample:123});expect(()=>producerFunction()(capture,h.project,h.variant,true)).toThrow(/Change/);await refuse(await request(id,true),id);
    expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,false))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.sfxDeliverables[targetId].endTick).toBe(1920);
  });
});
