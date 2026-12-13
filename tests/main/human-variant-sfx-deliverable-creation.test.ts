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
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type CreationRequest = Extract<common.HumanVariantRequest, { action: 'add-sfx-deliverable' }>;
type Context = { deliverables: SfxDeliverable[] };
const retainedKeys = ['name','lyrics','settings','tracks','trackOrder','devices','automationLanes','clips','takeLanes','compSegments','sends','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant SFX deliverable creation proposals', () => {
  let root: string, serial = 0, projectId: string, targetId: string, peerId: string, sourceFile: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_SFX_DELIVERABLE_CREATION_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-11T09:10:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-sfx-creation-')); await mkdir(root, { recursive: true });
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
  const prepared = async () => (await projects.createBranch(projectId, 'SFX creation proposal', HUMAN_ACTOR)).variantId;
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function originals(project: AIMuseProject): Context { return { deliverables: Object.values(project.sfxDeliverables).map(row => AIMuseProjectSchema.shape.sfxDeliverables.valueType.parse(structuredClone(row))) }; }
  const authored = { name: 'Authored SFX name', startTick: 12, endTick: 960 };
  async function request(id: string, value = authored): Promise<CreationRequest> {
    const comparison = await compare(id), context = originals((await projects.getBranch(id))!);
    return { action: 'add-sfx-deliverable', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedSfxDeliverableEdit: context, value: { ...value } };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantSfxDeliverableCreationDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantSfxDeliverableCreationDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantSfxDeliverableCreationRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantSfxDeliverableCreationRequest; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(main()); change(project); state.projects.set(projectId, project); }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }

function defaults(count: number) { return { name: 'SFX '+(count+1), variantCount: 3, tags: [], seamlessLoop: false, tailMilliseconds: 200, variation: { seed: count+1, pitchRangeSemitones: 1, gainRangeDb: 1.5, timingRangeMilliseconds: 12 }, targetLufs: -16, namingTemplate: '{project}_{name}_{index}', exportFormat: 'wav' }; }
  function added(before:AIMuseProject,after:AIMuseProject) { const ids=Object.keys(after.sfxDeliverables).filter(id=>!Object.prototype.hasOwnProperty.call(before.sfxDeliverables,id));expect(ids).toHaveLength(1);return after.sfxDeliverables[ids[0]]; }
  it('[536 baseline] admits only the strict full captured SFX creation proposal',async()=>{
    const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedSfxDeliverableEdit','value'].sort());expect(value.expectedSfxDeliverableEdit).toEqual(originals((await projects.getBranch(id))!));
  });
  it('[536 baseline] captures detached full originals and creation defaults and produces a normalized explicit range and name',async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant),before=structuredClone(capture),packet=producerFunction()(capture,h.project,h.variant,{...authored,name:'  '+authored.name+'  '});
    expect(Object.keys(capture).sort()).toEqual(['review','context','defaults','projectName','variantName'].sort());expect(capture.context).toEqual(originals((await projects.getBranch(id))!));expect(capture.defaults).toEqual(defaults(2));expect(packet).toEqual(await request(id));expect(packet.expectedSfxDeliverableEdit).not.toBe(capture.context);
    expect(capture.review.observedProject).toBe(h.project);expect(capture.review.expectedProject).not.toBe(h.review.expectedProject);expect(capture.review.comparison.comparisonCapture).not.toBe(h.review.comparison.comparisonCapture);packet.expectedSfxDeliverableEdit.deliverables[0].tags.push('packet mutation');packet.value.name+=' packet mutation';expect(capture).toEqual(before);expect(h.project.sfxDeliverables).toEqual(main().sfxDeliverables);
  });
  it('adds one complete human entity with normal defaults and preserves Main and every original through history and reload',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),oldSnapshot=main().variants[id].snapshotAssetId;expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!,row=added(before,after);
    expect(row).toEqual({...defaults(2),...value.value,id:row.id,revision:0,createdAt:nowIso(),updatedAt:nowIso(),createdBy:HUMAN_ACTOR.id,updatedBy:HUMAN_ACTOR.id});expect(row.id).toMatch(/^sfx-deliverable_/);expect(Object.keys(after.sfxDeliverables)).toEqual([...Object.keys(before.sfxDeliverables),row.id]);for(const[id,original]of Object.entries(before.sfxDeliverables))expect(after.sfxDeliverables[id]).toEqual(original);
    for(const key of retainedKeys){expect(after[key],key).toEqual(before[key]);expect(main()[key],key).toEqual(beforeMain[key]);}expect(after.assets).toEqual(before.assets);expect(main().sfxDeliverables).toEqual(beforeMain.sfxDeliverables);for(const[key,asset]of Object.entries(beforeMain.assets))expect(main().assets[key]).toEqual(asset);const newSnapshot=main().variants[id].snapshotAssetId;expect(newSnapshot).not.toBe(oldSnapshot);expect(Object.keys(main().assets).filter(key=>!(key in beforeMain.assets))).toEqual([newSnapshot]);
    const bytes=await snapshotBytes();(projects as unknown as{branches:Map<string,unknown>}).branches.delete(id);expect((await projects.getBranch(id))!.sfxDeliverables).toEqual(after.sfxDeliverables);expect((await projects.undo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect((await projects.getBranch(id))!.sfxDeliverables).toEqual(before.sfxDeliverables);expect((await projects.redo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);expect((await projects.getBranch(id))!.sfxDeliverables).toEqual(after.sfxDeliverables);expect(await snapshotBytes()).toEqual(bytes);
  });
  it.each([0,1,123])('derives normal default seed and name from every captured original count %s',async count=>{
    changeStoredMain(p=>{const original=structuredClone(p.sfxDeliverables[targetId]);p.sfxDeliverables={};for(let i=0;i<count;i++){const row={...structuredClone(original),...entityBase('sfx',HUMAN_ACTOR)};p.sfxDeliverables[row.id]=row;}});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant);expect(capture.context.deliverables).toHaveLength(count);expect(capture.defaults).toEqual(defaults(count));expect(capture.context.deliverables.map(row=>row.id)).toEqual(Object.keys((await projects.getBranch(id))!.sfxDeliverables));const before=(await projects.getBranch(id))!,value=producerFunction()(capture,h.project,h.variant,{...authored,name:capture.defaults.name});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expect(added(before,(await projects.getBranch(id))!).variation).toEqual(defaults(count).variation);
  });
  it.each(['wav','flac','mp3']as const)('preserves full recorded %s peer preferences while adding the default WAV record',async format=>{
    changeStoredMain(p=>{p.sfxDeliverables[targetId].exportFormat=format;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expect(after.sfxDeliverables[targetId]).toEqual(before.sfxDeliverables[targetId]);expect(added(before,after).exportFormat).toBe('wav');
  });
  it('accepts safe endpoint limits and a normalized 500-character literal name',async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant),value=producerFunction()(capture,h.project,h.variant,{name:'  '+'🙂'.repeat(250)+'  ',startTick:Number.MAX_SAFE_INTEGER-1,endTick:Number.MAX_SAFE_INTEGER});expect(value.value.name).toHaveLength(500);expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const row=Object.values((await projects.getBranch(id))!.sfxDeliverables).at(-1)!;expect(row.startTick).toBe(Number.MAX_SAFE_INTEGER-1);expect(row.endTick).toBe(Number.MAX_SAFE_INTEGER);
  });
  it('allows a duplicate existing name as a distinct captured creation',async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id,{...authored,name:before.sfxDeliverables[peerId].name});expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expect(added(before,after).name).toBe(before.sfxDeliverables[peerId].name.trim());expect(after.sfxDeliverables[peerId]).toEqual(before.sfxDeliverables[peerId]);
  });
  it.each(['','   ','界'.repeat(501),null,undefined,17,false])('refuses invalid authored name %s before effects',async name=>{
    const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant),proposed={...authored,name:name as string};expect(()=>producerFunction()(capture,h.project,h.variant,proposed)).toThrow();await refuse({...value,value:proposed},id);
  });
  it.each([{startTick:-1,endTick:10},{startTick:.5,endTick:10},{startTick:0,endTick:0},{startTick:10,endTick:10},{startTick:11,endTick:10},{startTick:0,endTick:.5},{startTick:0,endTick:Number.MAX_SAFE_INTEGER+1},{startTick:NaN,endTick:10},{startTick:0,endTick:Infinity},{startTick:null,endTick:10},{startTick:0,endTick:'10'}].map((range,index)=>({range,index})))('refuses invalid proposed range $index before effects',async({range})=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant),value=await request(id),proposed={...authored,...range};expect(()=>producerFunction()(capture,h.project,h.variant,proposed as typeof authored)).toThrow();await refuse({...value,value:proposed},id);
  });
  it('rejects every undeclared request key before effects', async () => {
    const id = await prepared();
    const packet = withRejectedKeys(await request(id), {
      actor: 'forged', operations: [], changes: 'forged', deliverableId: 'forged', expectedDeliverable: 'forged',
      render: 'forged', export: 'forged',
    });
    await refuse(packet, id);
  });
  it.each(['id','revision','createdAt','createdBy','variantCount','tags','seamlessLoop','loopStartSample','tailMilliseconds','variation','targetLufs','namingTemplate','exportFormat'])('refuses extra authored creation field %s',async key=>{
    const id=await prepared(),value=await request(id);await refuse({...value,value:{...value.value,[key]:'forged'}},id);
  });
  it.each(['missing','duplicate','extra','missing-field','empty-name','bad-seed','bad-tick','bad-loop']as const)('withholds malformed complete capture %s without Main fallback',async mode=>{
    const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)},ctx=review.comparison.variantSfxDeliverableEditContext!,row=ctx.deliverables[0];if(mode==='missing')delete review.comparison.variantSfxDeliverableEditContext;else if(mode==='duplicate')ctx.deliverables.push(structuredClone(row));else if(mode==='extra')Object.assign(row,{operations:[]});else if(mode==='missing-field')delete(row as{tags?:string[]}).tags;else if(mode==='empty-name')row.name='';else if(mode==='bad-seed')row.variation.seed=.5;else if(mode==='bad-tick')row.startTick=-1;else row.loopStartSample=-1;expect(()=>captureFunction()(review,h.project,h.variant)).toThrow();expect(main()).toEqual(h.project);
  });
  it.each(['context','defaults','projectName','variantName','comparison','private-frame']as const)('refuses altered pure capture %s preserving the original',async field=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),defaults:structuredClone(capture.defaults),review:{...capture.review,comparison:structuredClone(capture.review.comparison)}};if(field==='context')forged.context.deliverables[1].tags.push('forged peer');else if(field==='defaults')forged.defaults.variation.seed++;else if(field==='projectName')forged.projectName+=' forged';else if(field==='variantName')forged.variantName+=' forged';else if(field==='comparison')forged.review.comparison.variantSfxDeliverableEditContext!.deliverables[0].name+=' forged';else Object.assign(forged.review.comparison.comparisonCapture,{operations:[]});expect(()=>producerFunction()(forged,h.project,h.variant,authored)).toThrow();expect(capture).toEqual(before);
  });
  it.each(['object','revision','creation','status','foreign-variant']as const)('refuses stale pure owner %s',async mode=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant),variant={...h.variant};if(mode==='revision')variant.revision++;else if(mode==='creation')variant.createdAt='2000-01-01T00:00:00.000Z';else if(mode==='status')variant.status='discarded';else if(mode==='foreign-variant')variant.id='foreign_variant';expect(()=>producerFunction()(capture,mode==='object'?structuredClone(h.project):h.project,variant,authored)).toThrow();
  });
  it.each(['target','peer','Main','hash','creation','discard']as const)('rejects current complete comparison drift %s',async mode=>{
    const id=await prepared(),value=await request(id);if(mode==='target')privateBranch(id).current.sfxDeliverables[targetId].variation.seed++;else if(mode==='peer')privateBranch(id).current.sfxDeliverables[peerId].tags.reverse();else if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' Main drift';});else if(mode==='hash')value.expectedComparison.stateSha256='a'.repeat(64);else if(mode==='creation')value.expectedVariant.createdAt='2000-01-01T00:00:00.000Z';else await projects.manageHumanVariants({action:'discard',...frame(id)});await refuse(value,id);
  });
  it.each(['target','peer','Main','new original']as const)('rechecks queued complete originals %s before effects',async mode=>{
    const id=await prepared(),value=await request(id),gate=projects as unknown as{mutateProject:<T>(key:string,action:()=>Promise<T>)=>Promise<T>};let release!:()=>void,entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),held=gate.mutateProject('branch:'+id,async()=>{entered();await new Promise<void>(resolve=>{release=resolve;});});await started;const pending=projects.manageHumanVariants(value);if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' queued drift';});else if(mode==='new original'){const p=privateBranch(id).current,row={...structuredClone(p.sfxDeliverables[targetId]),...entityBase('sfx',HUMAN_ACTOR)};p.sfxDeliverables[row.id]=row;}else privateBranch(id).current.sfxDeliverables[mode==='target'?targetId:peerId].variation.seed++;const before=(await projects.getBranch(id))!,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(await projects.getBranch(id)).toEqual(before);expect(writes.mock.calls).toHaveLength(count);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });
  it('admits only one simultaneous use of the same complete captured creation proposal',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);expect(Object.keys((await projects.getBranch(id))!.sfxDeliverables)).toHaveLength(Object.keys(before.sfxDeliverables).length+1);
  });
});
