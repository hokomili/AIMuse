import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedKeys } from '../fixtures/variant-request';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AIMuseProjectSchema, createProject, entityBase, HUMAN_ACTOR, type AIMuseProject, type SfxDeliverable } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type RemovalRequest = Extract<common.HumanVariantRequest, { action: 'delete-sfx-deliverable' }>;
type Context = { deliverables: SfxDeliverable[] };
const retainedKeys = ['name','lyrics','settings','tracks','trackOrder','devices','automationLanes','clips','takeLanes','compSegments','sends','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant SFX deliverable removal proposals', () => {
  let root: string, serial = 0, projectId: string, targetId: string, peerId: string, sourceFile: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_SFX_DELIVERABLE_REMOVAL_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-11T09:10:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-sfx-removal-')); await mkdir(root, { recursive: true });
    sourceFile = join(root, 'retained-synthetic-source.dat'); await writeFile(sourceFile, Uint8Array.from([0,1,2,255]));
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]);
    state = projects as unknown as typeof state; const project = createProject('sfx'); project.name = 'Main SFX project'; project.lyrics = 'Literal Main text <img src=x> &🙂\n';
    const original: SfxDeliverable = { ...entityBase('sfx', HUMAN_ACTOR), name: ' Original <img src=x> &🙂\n', startTick: 0, endTick: 960, variantCount: 3, tags: ['literal <img src=x>', '🙂', 'repeat', 'repeat'], seamlessLoop: false,
      loopStartSample: 1, loopEndSample: 123, tailMilliseconds: 1234, variation: { seed: -17, pitchRangeSemitones: 0.1234567890123456, gainRangeDb: 1.234567890123456, timingRangeMilliseconds: 234.5678901234567 }, targetLufs: -18.123456789012344, namingTemplate: '{name}_<img src=x>_{index}&🙂', exportFormat: 'wav' };
    const target = AIMuseProjectSchema.shape.sfxDeliverables.valueType.parse(original), peer = AIMuseProjectSchema.shape.sfxDeliverables.valueType.parse({ ...structuredClone(target), ...entityBase('sfx', HUMAN_ACTOR), startTick: 1920, endTick: 2880, tailMilliseconds: 0 });
    targetId = target.id; peerId = peer.id; project.sfxDeliverables = { [targetId]: target, [peerId]: peer };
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
  const prepared = async () => (await projects.createBranch(projectId, 'SFX removal proposal', HUMAN_ACTOR)).variantId;
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function originals(project: AIMuseProject): Context { return { deliverables: Object.values(project.sfxDeliverables).map(row => AIMuseProjectSchema.shape.sfxDeliverables.valueType.parse(structuredClone(row))) }; }
  async function request(id: string, deliverableId = targetId): Promise<RemovalRequest> {
    const comparison = await compare(id), context = originals((await projects.getBranch(id))!);
    return { action: 'delete-sfx-deliverable', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedSfxDeliverableEdit: context, expectedDeliverable: structuredClone(context.deliverables.find(row => row.id === deliverableId)!) };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantSfxDeliverableRemovalDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantSfxDeliverableRemovalDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantSfxDeliverableRemovalRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantSfxDeliverableRemovalRequest; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(main()); change(project); state.projects.set(projectId, project); }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }


  it('[538 baseline] admits only the strict complete captured SFX deletion request',async()=>{
    const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedSfxDeliverableEdit','expectedDeliverable'].sort());expect(value.expectedSfxDeliverableEdit).toEqual(originals((await projects.getBranch(id))!));expect(value.expectedDeliverable.id).toBe(targetId);
  });
  it('[538 baseline] captures detached complete originals and produces deletion without authoring fields',async()=>{
    const id=await prepared(),h=await local(id),captured=captureFunction()(h.review,h.project,h.variant,targetId),before=structuredClone(captured),packet=producerFunction()(captured,h.project,h.variant);expect(Object.keys(captured).sort()).toEqual(['review','context','deliverable','projectName','variantName'].sort());expect(captured.context).toEqual(originals((await projects.getBranch(id))!));expect(captured.deliverable).toEqual(captured.context.deliverables[0]);expect(packet).toEqual(await request(id));expect(packet.expectedSfxDeliverableEdit).not.toBe(captured.context);expect(packet.expectedDeliverable).not.toBe(captured.deliverable);expect(captured.review.observedProject).toBe(h.project);expect(captured.review.expectedProject).not.toBe(h.review.expectedProject);expect(captured.review.comparison.comparisonCapture).not.toBe(h.review.comparison.comparisonCapture);packet.expectedSfxDeliverableEdit.deliverables[0].tags.push('packet mutation');packet.expectedDeliverable.variation.seed++;expect(captured).toEqual(before);expect(h.project.sfxDeliverables).toEqual(main().sfxDeliverables);
  });
  it('deletes only the complete selected branch record through a human revision-guarded operation and reversible snapshots',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),oldSnapshot=main().variants[id].snapshotAssetId,executor=vi.spyOn(projects as unknown as{applyBranchUnlocked:(...args:unknown[])=>Promise<unknown>},'applyBranchUnlocked');expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!,expected=structuredClone(before.sfxDeliverables);delete expected[targetId];expect(after.sfxDeliverables).toEqual(expected);expect(Object.keys(after.sfxDeliverables)).toEqual([peerId]);expect(executor).toHaveBeenCalledTimes(1);expect(executor.mock.calls[0]).toEqual([id,expect.objectContaining({id:expect.stringMatching(/^tx_/),clientOperationId:expect.stringMatching(/^human-variant-sfx-deliverable-removal_/),actor:HUMAN_ACTOR,checkpointPolicy:'none',operations:[{kind:'sfx-deliverable.delete',deliverableId:targetId,expectedRevision:before.sfxDeliverables[targetId].revision}]}),HUMAN_ACTOR,value]);for(const key of retainedKeys){expect(after[key],key).toEqual(before[key]);expect(main()[key],key).toEqual(beforeMain[key]);}expect(after.assets).toEqual(before.assets);expect(main().sfxDeliverables).toEqual(beforeMain.sfxDeliverables);for(const[key,asset]of Object.entries(beforeMain.assets))expect(main().assets[key]).toEqual(asset);const newSnapshot=main().variants[id].snapshotAssetId;expect(newSnapshot).not.toBe(oldSnapshot);expect(Object.keys(main().assets).filter(key=>!(key in beforeMain.assets))).toEqual([newSnapshot]);const bytes=await snapshotBytes();(projects as unknown as{branches:Map<string,unknown>}).branches.delete(id);expect((await projects.getBranch(id))!.sfxDeliverables).toEqual(expected);expect((await projects.undo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect((await projects.getBranch(id))!.sfxDeliverables).toEqual(before.sfxDeliverables);expect((await projects.redo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);expect((await projects.getBranch(id))!.sfxDeliverables).toEqual(expected);expect(await snapshotBytes()).toEqual(bytes);
  });
  it.each(['wav','flac','mp3']as const)('deletes the selected recorded %s preference while preserving all peer originals',async format=>{
    changeStoredMain(p=>{p.sfxDeliverables[targetId].exportFormat=format;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(value.expectedDeliverable.exportFormat).toBe(format);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.sfxDeliverables[targetId]).toBeUndefined();expect((await projects.getBranch(id))!.sfxDeliverables[peerId]).toEqual(before.sfxDeliverables[peerId]);
  });
  it.each([false,true])('deletes a complete selected record with Seamless loop %s',async seamlessLoop=>{
    changeStoredMain(p=>{p.sfxDeliverables[targetId].seamlessLoop=seamlessLoop;});const id=await prepared(),value=await request(id);expect(value.expectedDeliverable.seamlessLoop).toBe(seamlessLoop);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.sfxDeliverables[targetId]).toBeUndefined();
  });
  it('deletes the last singleton record leaving an explicit empty captured context',async()=>{
    changeStoredMain(p=>{delete p.sfxDeliverables[peerId];});const id=await prepared(),value=await request(id);expect(value.expectedSfxDeliverableEdit.deliverables).toHaveLength(1);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const h=await local(id);expect(model.variantSfxDeliverableRemovalDraftContext(h.review,h.project,h.variant)).toEqual({deliverables:[]});expect(()=>captureFunction()(h.review,h.project,h.variant,targetId)).toThrow();expect((await projects.getBranch(id))!.sfxDeliverables).toEqual({});
  });
  it('keeps every offered original beyond comparison pages and deletes a deliberately selected last peer',async()=>{
    changeStoredMain(p=>{for(let i=0;i<121;i++){const row={...structuredClone(p.sfxDeliverables[targetId]),...entityBase('sfx',HUMAN_ACTOR)};p.sfxDeliverables[row.id]=row;}});const id=await prepared(),h=await local(id),last=Object.keys(main().sfxDeliverables).at(-1)!,capture=captureFunction()(h.review,h.project,h.variant,last);expect(capture.context.deliverables).toHaveLength(123);expect(capture.context.deliverables.map(row=>row.id)).toEqual(Object.keys(main().sfxDeliverables));expect(capture.deliverable.id).toBe(last);expect(h.review.comparison.sfxChanges).toBeUndefined();const value=producerFunction()(capture,h.project,h.variant);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expect(Object.keys(after.sfxDeliverables)).toEqual(capture.context.deliverables.map(row=>row.id).filter(rowId=>rowId!==last));for(const row of capture.context.deliverables)if(row.id!==last)expect(after.sfxDeliverables[row.id]).toEqual(row);
  });
  it('preserves literal maximum name template and duplicate empty tags in the captured whole deleted record',async()=>{
    changeStoredMain(p=>{p.sfxDeliverables[targetId].name='界'.repeat(500);p.sfxDeliverables[targetId].namingTemplate='<img src=x>'+ '🙂'.repeat(244)+'x';p.sfxDeliverables[targetId].tags=['','Duplicate','Duplicate','Literal <script> &🙂'];});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),value=producerFunction()(capture,h.project,h.variant);expect(capture.deliverable.name).toHaveLength(500);expect(value.expectedDeliverable).toEqual(capture.deliverable);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.sfxDeliverables[targetId]).toBeUndefined();
  });
  it('admits the existing full-capacity ordered context for deletion without creation defaults',async()=>{
    const id=await prepared(),value=await request(id),deliverables=Array.from({length:100000},(_,index)=>({...value.expectedDeliverable,id:'capacity_'+index})),raw={...value,expectedSfxDeliverableEdit:{deliverables},expectedDeliverable:deliverables[0]};expect(common.HumanVariantRequestSchema.safeParse(raw).success).toBe(true);expect(common.buildHumanVariantSfxDeliverableCreationDefaults(raw.expectedSfxDeliverableEdit)).toBeUndefined();
  });
  it('rejects every undeclared request key before effects', async () => {
    const id = await prepared();
    const packet = withRejectedKeys(await request(id), {
      actor: 'forged', operations: [], changes: 'forged', deliverableId: 'forged', expectedName: 'forged',
      name: 'forged', value: 'forged', render: 'forged', export: 'forged', confirm: 'forged', force: 'forged',
      transaction: 'forged', clientOperationId: 'forged', metadata: 'forged',
    });
    await refuse(packet, id);
  });
  it.each(['name','id','createdAt','revision','tags','variation','tail','loop','format']as const)('refuses a forged selected whole record %s',async field=>{
    const id=await prepared(),value=await request(id),row=value.expectedDeliverable;if(field==='name')row.name+=' forged';else if(field==='id')row.id=peerId;else if(field==='createdAt')row.createdAt='2000-01-01T00:00:00.000Z';else if(field==='revision')row.revision++;else if(field==='tags')row.tags.reverse();else if(field==='variation')row.variation.seed++;else if(field==='tail')row.tailMilliseconds++;else if(field==='loop')row.loopStartSample=0;else row.exportFormat='mp3';await refuse(value,id);
  });
  it.each(['missing','duplicate','extra','missing-field','empty-name','bad-seed','bad-tick','bad-loop']as const)('withholds malformed complete capture %s without Main fallback',async mode=>{
    const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)},ctx=review.comparison.variantSfxDeliverableEditContext!,row=ctx.deliverables[0];if(mode==='missing')delete review.comparison.variantSfxDeliverableEditContext;else if(mode==='duplicate')ctx.deliverables.push(structuredClone(row));else if(mode==='extra')Object.assign(row,{operations:[]});else if(mode==='missing-field')delete(row as{tags?:string[]}).tags;else if(mode==='empty-name')row.name='';else if(mode==='bad-seed')row.variation.seed=.5;else if(mode==='bad-tick')row.startTick=-1;else row.loopStartSample=-1;expect(()=>captureFunction()(review,h.project,h.variant,targetId)).toThrow();expect(main()).toEqual(h.project);
  });
  it('admits explicit empty context without inventing a deletion target from Main or changes',async()=>{
    const id=await prepared(),h=await local(id),review={...h.review,comparison:{...h.review.comparison,variantSfxDeliverableEditContext:{deliverables:[]}}};expect(model.variantSfxDeliverableRemovalDraftContext(review,h.project,h.variant)).toEqual({deliverables:[]});expect(()=>captureFunction()(review,h.project,h.variant,targetId)).toThrow();expect(Object.keys(h.project.sfxDeliverables)).toContain(targetId);
  });
  it.each(['context','deliverable','projectName','variantName','comparison','private-frame']as const)('refuses an altered detached capture %s',async field=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),deliverable:structuredClone(capture.deliverable),review:{...capture.review,comparison:structuredClone(capture.review.comparison)}};if(field==='context')forged.context.deliverables[1].tags.push('forged peer');else if(field==='deliverable')forged.deliverable.variation.seed++;else if(field==='projectName')forged.projectName+=' forged';else if(field==='variantName')forged.variantName+=' forged';else if(field==='comparison')forged.review.comparison.variantSfxDeliverableEditContext!.deliverables[0].name+=' forged';else Object.assign(forged.review.comparison.comparisonCapture,{operations:[]});expect(()=>producerFunction()(forged,h.project,h.variant)).toThrow();expect(capture).toEqual(before);
  });
  it.each(['object','revision','creation','status','foreign-variant']as const)('refuses a stale pure owner %s',async mode=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),variant={...h.variant};if(mode==='revision')variant.revision++;else if(mode==='creation')variant.createdAt='2000-01-01T00:00:00.000Z';else if(mode==='status')variant.status='discarded';else if(mode==='foreign-variant')variant.id='foreign_variant';expect(()=>producerFunction()(capture,mode==='object'?structuredClone(h.project):h.project,variant)).toThrow();
  });
  it.each(['target','peer','Main','hash','creation','discard','missing target','order']as const)('rejects current complete comparison drift %s before effects',async mode=>{
    const id=await prepared(),value=await request(id);if(mode==='target')privateBranch(id).current.sfxDeliverables[targetId].variation.seed++;else if(mode==='peer')privateBranch(id).current.sfxDeliverables[peerId].tags.reverse();else if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' Main drift';});else if(mode==='hash')value.expectedComparison.stateSha256='a'.repeat(64);else if(mode==='creation')value.expectedVariant.createdAt='2000-01-01T00:00:00.000Z';else if(mode==='discard')await projects.manageHumanVariants({action:'discard',...frame(id)});else if(mode==='missing target')delete privateBranch(id).current.sfxDeliverables[targetId];else privateBranch(id).current.sfxDeliverables=Object.fromEntries(Object.entries(privateBranch(id).current.sfxDeliverables).reverse());await refuse(value,id);
  });
  it.each(['target','peer','Main','missing target']as const)('rechecks queued complete originals %s before effects',async mode=>{
    const id=await prepared(),value=await request(id),gate=projects as unknown as{mutateProject:<T>(key:string,action:()=>Promise<T>)=>Promise<T>};let release!:()=>void,entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),held=gate.mutateProject('branch:'+id,async()=>{entered();await new Promise<void>(resolve=>{release=resolve;});});await started;const pending=projects.manageHumanVariants(value);if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' queued drift';});else if(mode==='missing target')delete privateBranch(id).current.sfxDeliverables[targetId];else privateBranch(id).current.sfxDeliverables[mode==='target'?targetId:peerId].variation.seed++;const before=(await projects.getBranch(id))!,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(await projects.getBranch(id)).toEqual(before);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });
  it('admits only one simultaneous use of the same whole deletion capture',async()=>{
    const id=await prepared(),value=await request(id),results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);expect((await projects.getBranch(id))!.sfxDeliverables[targetId]).toBeUndefined();
  });
});
