import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedKeys } from '../fixtures/variant-request';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { AIMuseProjectSchema, createProject, entityBase, HUMAN_ACTOR, nowIso, createTrack, type AIMuseProject, type Send } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type SendGainRequest = Extract<common.HumanVariantRequest, { action: 'edit-send-gain' }>;
type Context = { sends: Send[] };
const originalAtomicWrite = persistence.atomicWriteFile;
const retainedKeys = ['name','lyrics','settings','tracks','trackOrder','devices','automationLanes','clips','takeLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant send gain proposals', () => {
  let root: string, serial = 0, projectId: string, targetId: string, peerId: string, sourceFile: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_SEND_GAIN_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T09:20:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-send-gain-')); await mkdir(root, { recursive: true });
    sourceFile = join(root, 'retained-synthetic-source.dat'); await writeFile(sourceFile, Uint8Array.from([0,1,2,255]));
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]);
    state = projects as unknown as typeof state; const project = createProject('song'); project.name = 'Main send project'; project.lyrics = 'Literal Main text <img src=x> &🙂\n';
    const source=project.tracks[project.trackOrder[0]],bus=createTrack('aux','Return <img src=x> &🙂','#abcdef',HUMAN_ACTOR);source.kind='audio';project.tracks[bus.id]=bus;project.trackOrder.push(bus.id);
    const target: Send={...entityBase('send',HUMAN_ACTOR),sourceTrackId:source.id,destinationTrackId:bus.id,gainDb:-6,preFader:false,enabled:true},peer:Send={...structuredClone(target),...entityBase('send',HUMAN_ACTOR),gainDb:-12.123456789,preFader:true,enabled:false};
    targetId=target.id;peerId=peer.id;project.sends={[targetId]:target,[peerId]:peer};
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
  const prepared = async () => (await projects.createBranch(projectId, 'Send gain proposal', HUMAN_ACTOR)).variantId;
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function originals(project: AIMuseProject): Context { return { sends: Object.values(project.sends).map(row => AIMuseProjectSchema.shape.sends.valueType.parse(structuredClone(row))) }; }
  async function request(id: string, gainDb = -3.123456789): Promise<SendGainRequest> {
    const comparison = await compare(id), context = originals((await projects.getBranch(id))!);
    return { action: 'edit-send-gain', ...frame(id), expectedComparison: comparison.comparisonCapture, expectedSendEdit: context, expectedSend: structuredClone(context.sends.find(row => row.id === targetId)!), gainDb };
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantSendGainEditDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantSendGainEditDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantSendGainEditRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantSendGainEditRequest; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(main()); change(project); state.projects.set(projectId, project); }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }

it('[572 baseline] admits only the complete captured send gain packet', async () => {
    const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);
    expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedSendEdit','expectedSend','gainDb'].sort());
    expect(value.expectedSendEdit).toEqual(originals((await projects.getBranch(id))!));expect(value.expectedSend.gainDb).toBe(-6);expect(value.gainDb).toBe(-3.123456789);
  });
  it('[572 baseline] captures detached complete sends and produces an explicit gain',async()=>{
    const id=await prepared(),h=await local(id),captured=captureFunction()(h.review,h.project,h.variant,targetId),before=structuredClone(captured),packet=producerFunction()(captured,h.project,h.variant,-3.123456789);
    expect(Object.keys(captured).sort()).toEqual(['review','context','send','projectName','variantName'].sort());expect(captured.context).toEqual(originals((await projects.getBranch(id))!));expect(captured.send).toEqual(captured.context.sends[0]);expect(packet).toEqual(await request(id));
    expect(packet.expectedSendEdit).not.toBe(captured.context);expect(packet.expectedSend).not.toBe(captured.send);expect(captured.review.observedProject).toBe(h.project);expect(captured.review.expectedProject).not.toBe(h.review.expectedProject);expect(captured.review.comparison.comparisonCapture).not.toBe(h.review.comparison.comparisonCapture);
    packet.expectedSendEdit.sends[0].enabled=false;packet.expectedSend.preFader=true;expect(captured).toEqual(before);expect(h.project.sends).toEqual(main().sends);
  });
  it('[572 baseline] changes only branch send gain with history reload and retained Main bytes',async()=>{
    const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),oldSnapshot=main().variants[id].snapshotAssetId;
    expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;
    for(const key of retainedKeys){expect(after[key],key).toEqual(before[key]);expect(main()[key],key).toEqual(beforeMain[key]);}
    expect(after.sends).toEqual({...before.sends,[targetId]:{...before.sends[targetId],gainDb:value.gainDb,revision:before.sends[targetId].revision+1,updatedAt:nowIso(),updatedBy:HUMAN_ACTOR.id}});
    expect(after.assets).toEqual(before.assets);expect(main().sends).toEqual(beforeMain.sends);for(const[key,asset]of Object.entries(beforeMain.assets))expect(main().assets[key]).toEqual(asset);
    const newSnapshot=main().variants[id].snapshotAssetId;expect(newSnapshot).not.toBe(oldSnapshot);expect(Object.keys(main().assets).filter(key=>!(key in beforeMain.assets))).toEqual([newSnapshot]);
    const bytes=await snapshotBytes();(projects as unknown as{branches:Map<string,unknown>}).branches.delete(id);expect((await projects.getBranch(id))!.sends).toEqual(after.sends);
    expect((await projects.undo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect((await projects.getBranch(id))!.sends).toEqual(before.sends);
    expect((await projects.redo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);expect((await projects.getBranch(id))!.sends).toEqual(after.sends);expect(await snapshotBytes()).toEqual(bytes);
  });
  it.each([{label:'minimum',gainDb:-120},{label:'near minimum',gainDb:-119.999999999},{label:'negative precision',gainDb:-48.123456789},{label:'negative zero',gainDb:-0},{label:'positive zero',gainDb:0},{label:'positive precision',gainDb:1.23456789},{label:'maximum',gainDb:24}])('preserves exact legal gain $label and every other send field',async({gainDb})=>{
    const id=await prepared(),h=await local(id),before=(await projects.getBranch(id))!,capture=captureFunction()(h.review,h.project,h.variant,targetId),value=producerFunction()(capture,h.project,h.variant,gainDb);expect(Object.is(value.gainDb,gainDb)).toBe(true);
    expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.sends[targetId]).toEqual({...before.sends[targetId],gainDb,revision:before.sends[targetId].revision+1,updatedAt:nowIso(),updatedBy:HUMAN_ACTOR.id});
  });
  for(const enabled of[false,true])for(const preFader of[false,true])it('retains enabled='+enabled+' preFader='+preFader+' without changing endpoints',async()=>{
    changeStoredMain(p=>{p.sends[targetId].enabled=enabled;p.sends[targetId].preFader=preFader;});const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id);
    expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.sends[targetId]).toEqual({...before.sends[targetId],gainDb:value.gainDb,revision:before.sends[targetId].revision+1,updatedAt:nowIso(),updatedBy:HUMAN_ACTOR.id});
  });
  it('retains all123 ordered complete originals and selects an unchanged final row',async()=>{
    changeStoredMain(p=>{for(let i=0;i<121;i++){const row={...structuredClone(p.sends[targetId]),...entityBase('send',HUMAN_ACTOR)};p.sends[row.id]=row;}});
    const id=await prepared(),h=await local(id),last=Object.keys(main().sends).at(-1)!,capture=captureFunction()(h.review,h.project,h.variant,last);
    expect(capture.context.sends).toHaveLength(123);expect(capture.context.sends.map(row=>row.id)).toEqual(Object.keys(main().sends));expect(capture.send.id).toBe(last);expect(h.review.comparison.routingChanges).toBeUndefined();expect(producerFunction()(capture,h.project,h.variant,-4).expectedSend.id).toBe(last);
  });
  it.each([{label:'below minimum',value:-120.00001},{label:'above maximum',value:24.00001},{label:'NaN',value:NaN},{label:'positive infinity',value:Infinity},{label:'negative infinity',value:-Infinity},{label:'numeric string',value:'-3'},{label:'empty string',value:''},{label:'null',value:null},{label:'undefined',value:undefined},{label:'false',value:false},{label:'object',value:{}},{label:'array',value:[]}])('refuses malformed authored gain $label before effects',async({value:gainDb})=>{
    const id=await prepared(),value=await request(id),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId);expect(()=>producerFunction()(capture,h.project,h.variant,gainDb as number)).toThrow();await refuse({...value,gainDb},id);
  });
  it('refuses unchanged gain and signed zero equality without effects',async()=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId);expect(()=>producerFunction()(capture,h.project,h.variant,-6)).toThrow(/Change/);await refuse(await request(id,-6),id);
    changeStoredMain(p=>{p.sends[targetId].gainDb=0;});const other=await prepared(),z=await local(other),zero=captureFunction()(z.review,z.project,z.variant,targetId);expect(()=>producerFunction()(zero,z.project,z.variant,-0)).toThrow(/Change/);await refuse(await request(other,-0),other);
  });
  it('rejects every undeclared request key before effects', async () => {
    const id = await prepared();
    const packet = withRejectedKeys(await request(id), {
      actor: 'forged', operations: [], changes: 'forged', sendId: 'forged', expectedGain: 'forged', routing: 'forged',
      render: 'forged', provider: 'forged',
    });
    await refuse(packet, id);
  });
  it.each(['id','createdAt','createdBy','revision','updatedAt','updatedBy','sourceTrackId','destinationTrackId','gainDb','enabled','preFader']as const)('refuses forged complete chosen send %s',async field=>{
    const id=await prepared(),value=await request(id),row=value.expectedSend;
    if(field==='id')row.id=peerId;else if(field==='createdAt')row.createdAt='2000-01-01T00:00:00.000Z';else if(field==='createdBy')row.createdBy='forged';else if(field==='revision')row.revision++;else if(field==='updatedAt')row.updatedAt='2000-01-01T00:00:00.000Z';else if(field==='updatedBy')row.updatedBy='forged';else if(field==='sourceTrackId')row.sourceTrackId+='forged';else if(field==='destinationTrackId')row.destinationTrackId+='forged';else if(field==='gainDb')row.gainDb++;else if(field==='enabled')row.enabled=!row.enabled;else row.preFader=!row.preFader;await refuse(value,id);
  });
  it.each(['missing','duplicate','extra','missing-field','bad-source','bad-destination','bad-gain','bad-enabled','bad-prefader']as const)('withholds malformed complete comparison originals %s',async mode=>{
    const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)},ctx=review.comparison.variantSendEditContext!,row=ctx.sends[0];
    if(mode==='missing')delete review.comparison.variantSendEditContext;else if(mode==='duplicate')ctx.sends.push(structuredClone(row));else if(mode==='extra')Object.assign(row,{operations:[]});else if(mode==='missing-field')delete(row as{enabled?:boolean}).enabled;else if(mode==='bad-source')Object.assign(row,{sourceTrackId:3});else if(mode==='bad-destination')Object.assign(row,{destinationTrackId:null});else if(mode==='bad-gain')row.gainDb=25;else if(mode==='bad-enabled')Object.assign(row,{enabled:1});else Object.assign(row,{preFader:'false'});
    expect(()=>captureFunction()(review,h.project,h.variant,targetId)).toThrow();expect(main()).toEqual(h.project);
  });
  it('admits an empty explicit context without inventing a target from Main',async()=>{
    const id=await prepared(),h=await local(id),review={...h.review,comparison:{...h.review.comparison,variantSendEditContext:{sends:[]}}};expect(model.variantSendGainEditDraftContext(review,h.project,h.variant)).toEqual({sends:[]});expect(()=>captureFunction()(review,h.project,h.variant,targetId)).toThrow();
  });
  it('builds detached own-map originals and withholds a mismatched map identity',async()=>{
    const fn=(common as unknown as Record<string,unknown>).buildHumanVariantSendEditContext;expect(typeof fn).toBe('function');const build=fn as typeof common.buildHumanVariantSendEditContext,p=structuredClone(main()),ctx=build(p)!;expect(ctx).toEqual(originals(p));ctx.sends[0].gainDb=22;expect(p.sends[targetId].gainDb).toBe(-6);p.sends[targetId].id='different-map-id';expect(build(p)).toBeUndefined();
    p.sends=Object.create({inherited:main().sends[targetId]})as AIMuseProject['sends'];expect(build(p)).toEqual({sends:[]});
  });
  it.each(['context','send','projectName','variantName','comparison','private-frame']as const)('refuses altered capture %s without mutating its original',async field=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),send:structuredClone(capture.send),review:{...capture.review,comparison:structuredClone(capture.review.comparison)}};
    if(field==='context')forged.context.sends[1].enabled=!forged.context.sends[1].enabled;else if(field==='send')forged.send.gainDb++;else if(field==='projectName')forged.projectName+='forged';else if(field==='variantName')forged.variantName+='forged';else if(field==='comparison')forged.review.comparison.variantSendEditContext!.sends[0].gainDb++;else Object.assign(forged.review.comparison.comparisonCapture,{operations:[]});expect(()=>producerFunction()(forged,h.project,h.variant,-4)).toThrow();expect(capture).toEqual(before);
  });
  it.each(['object','revision','creation','status','foreign-variant']as const)('refuses stale pure owner %s',async mode=>{
    const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,targetId),variant={...h.variant};if(mode==='revision')variant.revision++;else if(mode==='creation')variant.createdAt='2000-01-01T00:00:00.000Z';else if(mode==='status')variant.status='discarded';else if(mode==='foreign-variant')variant.id='foreign';expect(()=>producerFunction()(capture,mode==='object'?structuredClone(h.project):h.project,variant,-4)).toThrow();
  });
  function drift(id:string,which:'target'|'peer'){const cached=privateBranch(id),changed=structuredClone(cached.current);changed.sends[which==='target'?targetId:peerId].enabled=!changed.sends[which==='target'?targetId:peerId].enabled;cached.current=changed;}
  it.each(['target','peer','Main','hash','creation','discard','order','snapshot']as const)('refuses current comparison or originals drift %s',async mode=>{
    const id=await prepared(),value=await request(id);if(mode==='target'||mode==='peer')drift(id,mode);else if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' Main drift';});else if(mode==='hash')value.expectedComparison.stateSha256='a'.repeat(64);else if(mode==='creation')value.expectedVariant.createdAt='2000-01-01T00:00:00.000Z';else if(mode==='discard')await projects.manageHumanVariants({action:'discard',...frame(id)});else if(mode==='order'){const cached=privateBranch(id),changed=structuredClone(cached.current);changed.sends=Object.fromEntries(Object.entries(changed.sends).reverse());cached.current=changed;}else changeStoredMain(p=>{p.variants[id].snapshotAssetId='different_snapshot';});await refuse(value,id);
  });
  it('allows one simultaneous use of the captured send packet',async()=>{
    const id=await prepared(),value=await request(id),results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);expect((await projects.getBranch(id))!.sends[targetId].gainDb).toBe(value.gainDb);
  });
  it('selects an explicit unchanged peer without inferring a target from changed rows',async()=>{
    const id=await prepared(),h=await local(id),captured=captureFunction()(h.review,h.project,h.variant,peerId),value=producerFunction()(captured,h.project,h.variant,-9),before=(await projects.getBranch(id))!;expect(value.expectedSend).toEqual(before.sends[peerId]);expect(h.review.comparison.routingChanges).toBeUndefined();expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.sends[targetId]).toEqual(before.sends[targetId]);
  });
  for (const [stage, mode] of [['candidate', 'target'], ['graph', 'peer'], ['candidate', 'Main']] as const) it('refuses late '+stage+' '+mode+' drift and preserves the attempted candidate',async()=>{
    const id=await prepared(),value=await request(id),beforeBranch=(await projects.getBranch(id))!,beforeSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;
    const change=()=>{if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' late drift';});else{const cached=privateBranch(id);if(mode==='target')expect(cached.current.sends[targetId]).toEqual(beforeBranch.sends[targetId]);else expect(Object.isFrozen(cached.current.sends[peerId])).toBe(true);drift(id,mode);}};
    if(stage==='candidate')writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});else audio.prepareProject.mockImplementationOnce(async()=>{change();});
    expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});const expected=structuredClone(beforeBranch);if(mode!=='Main')expected.sends[mode==='target'?targetId:peerId].enabled=!expected.sends[mode==='target'?targetId:peerId].enabled;expect(await projects.getBranch(id)).toEqual(expected);
    expect(main().variants[id].snapshotAssetId).toBe(beforeSnapshot);expect(main().sends[targetId].gainDb).toBe(-6);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.prepareProject.mock.calls).toHaveLength(prepares+(stage==='graph'?1:0));expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+(stage==='graph'?1:0));const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString());expect(candidate.sends[targetId].gainDb).toBe(value.gainDb);
  });
});
