import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedAuthority } from '../fixtures/variant-authority';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { validateProjectIntegrity, createProject, entityBase, HUMAN_ACTOR, createTrack, type AIMuseProject, type Send, type SidechainRoute } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type TrackCollapsedRequest = Extract<common.HumanVariantRequest, { action: 'edit-track-collapsed' }>;
const originalAtomicWrite = persistence.atomicWriteFile;
const retainedKeys = ['name','lyrics','settings','devices','automationLanes','clips','takeLanes','compSegments','sfxDeliverables','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','provenance'] as const;

describe('trusted captured variant saved track collapsed', () => {
  let root: string, serial = 0, projectId: string, peerId: string, sourceId: string, newSourceId: string, sourceFile: string, deviceId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_TRACK_COLLAPSED_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-14T09:20:00.000Z'));
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-track-collapsed-')); await mkdir(root, { recursive: true });
    sourceFile = join(root, 'retained-synthetic-source.dat'); await writeFile(sourceFile, Uint8Array.from([0,1,2,255]));
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]);
    state = projects as unknown as typeof state; const project = createProject('song'); project.name = 'Main send project'; project.lyrics = 'Literal Main text <img src=x> &🙂\n';
    const source=project.tracks[project.trackOrder[0]],bus=createTrack('aux','Return <img src=x> &🙂','#abcdef',HUMAN_ACTOR);source.kind='audio';project.tracks[bus.id]=bus;project.trackOrder.push(bus.id);
    const target: Send={...entityBase('send',HUMAN_ACTOR),sourceTrackId:source.id,destinationTrackId:bus.id,gainDb:-6,preFader:false,enabled:false},peer:Send={...structuredClone(target),...entityBase('send',HUMAN_ACTOR),gainDb:-12.123456789,preFader:true,enabled:false};
    const available=createTrack('aux','Unused return','#123456',HUMAN_ACTOR);project.tracks[available.id]=available;project.trackOrder.push(available.id);sourceId=source.id;newSourceId=available.id;
    project.sends={[target.id]:target,[peer.id]:peer};
    const device={...entityBase('device',HUMAN_ACTOR),trackId:bus.id,format:'builtin' as const,builtinKind:'compressor' as const,name:'Recorded key compressor <img src=x> &🙂',bypassed:false,degraded:false,latencySamples:0,parameters:{}};deviceId=device.id;project.devices[device.id]=device;bus.deviceIds=[device.id];
    const routePeer:SidechainRoute={...entityBase('sidechain',HUMAN_ACTOR),sourceTrackId:available.id,destinationDeviceId:device.id,busIndex:1,enabled:false};peerId=routePeer.id;project.sidechains={[routePeer.id]:routePeer};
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
  const prepared = async () => { validateProjectIntegrity(main()); return (await projects.createBranch(projectId, 'Saved track presentation proposal', HUMAN_ACTOR)).variantId; };
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  async function request(id:string,collapsed?:boolean):Promise<TrackCollapsedRequest> {
    const comparison=await compare(id),context=common.buildHumanVariantSendCreationContext((await projects.getBranch(id))!);
    if(!context)throw new Error('Expected complete branch routing originals in this fixture.');
    const track=context.tracks[sourceId];
    return {action:'edit-track-collapsed',...frame(id),expectedComparison:comparison.comparisonCapture,expectedTrackCollapsedEdit:context,expectedTrack:structuredClone(track),collapsed:collapsed??!track.collapsed};
  }
  async function local(id:string){const comparison=await compare(id),project=main(),variant=project.variants[id];return {project,variant,review:{observedProject:project,...frame(id),comparison}satisfies model.VariantReview};}
  function captureFunction(){const fn=model.captureVariantTrackCollapsedEditDraft;expect(typeof fn).toBe('function');return fn;}
  function producerFunction(){const fn=model.variantTrackCollapsedEditRequest;expect(typeof fn).toBe('function');return fn;}
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  function changeStoredMain(change: (project: AIMuseProject) => void) { const project = structuredClone(main()); change(project); state.projects.set(projectId, project); }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }





  function drift(id:string,mode:'track'|'collapsed'|'routing'|'peer'|'order'|'device'|'sends'){
    const cached=privateBranch(id),p=structuredClone(cached.current);
    if(mode==='track')p.tracks[sourceId].gainDb++;else if(mode==='collapsed')p.tracks[sourceId].collapsed=!p.tracks[sourceId].collapsed;else if(mode==='routing')p.tracks[sourceId].routing.monitor='off';else if(mode==='peer')p.tracks[newSourceId].gainDb++;else if(mode==='order')p.trackOrder.reverse();else if(mode==='device')p.devices[deviceId].bypassed=!p.devices[deviceId].bypassed;else Object.values(p.sends)[0].gainDb++;
    cached.current=p;
  }

  it("[597 baseline] admits only full routing track and strict collapsed Boolean packet",async()=>{
const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedTrackCollapsedEdit','expectedTrack','collapsed'].sort());
  });

  it("[597 baseline] captures detached original track routing and exact collapsed producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=structuredClone(capture),producer=producerFunction(),value=producer(capture,h.project,h.variant,!capture.track.collapsed);expect(value).toEqual(await request(id));expect(capture.track).toEqual(capture.context.tracks[sourceId]);expect(capture.review.observedProject).toBe(h.project);value.expectedTrackCollapsedEdit.tracks[newSourceId].gainDb++;value.expectedTrack.name+=' mutated';expect(capture).toEqual(before);
  });

  it("[597 baseline] changes only saved collapsed with HUMAN history persistence and Main retained",async()=>{
const id=await prepared(),before=(await projects.getBranch(id))!,beforeMain=structuredClone(main()),oldSnapshot=main().variants[id].snapshotAssetId,count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!,track=before.tracks[sourceId];expect(after.tracks).toEqual({...before.tracks,[sourceId]:{...track,collapsed:!track.collapsed,revision:track.revision+1,updatedAt:new Date().toISOString(),updatedBy:HUMAN_ACTOR.id}});for(const key of retainedKeys){expect(after[key],key).toEqual(before[key]);expect(main()[key],key).toEqual(beforeMain[key]);}expect(after.trackOrder).toEqual(before.trackOrder);expect(after.sends).toEqual(before.sends);expect(after.assets).toEqual(before.assets);expect(main().tracks).toEqual(beforeMain.tracks);expect(main().trackOrder).toEqual(beforeMain.trackOrder);expect(main().sends).toEqual(beforeMain.sends);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls+1);
const newSnapshot=main().variants[id].snapshotAssetId,bytes=await snapshotBytes();(projects as unknown as{branches:Map<string,unknown>}).branches.delete(id);expect((await projects.getBranch(id))!.tracks).toEqual(after.tracks);expect((await projects.undo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect((await projects.getBranch(id))!.tracks).toEqual(before.tracks);expect((await projects.redo(projectId,HUMAN_ACTOR)).status).toBe('committed');expect(main().variants[id].snapshotAssetId).toBe(newSnapshot);expect((await projects.getBranch(id))!.tracks).toEqual(after.tracks);expect(await snapshotBytes()).toEqual(bytes);
  });

  it("changes saved collapse state on a captured audio track",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind='audio';});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,!capture.track.collapsed))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.trackOrder).toEqual(before.trackOrder);expect((await projects.getBranch(id))!.tracks[sourceId].kind).toBe('audio');
  });

  it("changes saved collapse state on a captured instrument track",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind='instrument';});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,!capture.track.collapsed))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.trackOrder).toEqual(before.trackOrder);expect((await projects.getBranch(id))!.tracks[sourceId].kind).toBe('instrument');
  });

  it("changes saved collapse state on a captured midi track",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind='midi';});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,!capture.track.collapsed))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.trackOrder).toEqual(before.trackOrder);expect((await projects.getBranch(id))!.tracks[sourceId].kind).toBe('midi');
  });

  it("changes saved collapse state on a captured aux track",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind='aux';});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,!capture.track.collapsed))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.trackOrder).toEqual(before.trackOrder);expect((await projects.getBranch(id))!.tracks[sourceId].kind).toBe('aux');
  });

  it("changes saved collapse state on a captured folder track",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].kind='folder';});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,!capture.track.collapsed))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.trackOrder).toEqual(before.trackOrder);expect((await projects.getBranch(id))!.tracks[sourceId].kind).toBe('folder');
  });

  it("changes saved collapse state on a captured master track",async()=>{
changeStoredMain(p=>{sourceId=Object.values(p.tracks).find(row=>row.kind==='master')!.id;});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,!capture.track.collapsed))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.trackOrder).toEqual(before.trackOrder);expect((await projects.getBranch(id))!.tracks[sourceId].kind).toBe('master');
  });

  it("changes recorded collapsed=false to the opposite strict Boolean",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].collapsed=false;});const id=await prepared();expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.tracks[sourceId].collapsed).toBe(true);
  });

  it("changes recorded collapsed=true to the opposite strict Boolean",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].collapsed=true;});const id=await prepared();expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});expect((await projects.getBranch(id))!.tracks[sourceId].collapsed).toBe(false);
  });

  it('rejects every caller-only authority key before effects', async () => {
    const id = await prepared();
    const extras = {
      actor: 'forged', operations: 'forged', trackId: 'forged',
      track: 'forged', armed: 'forged', frozen: 'forged',
      kind: 'forged', routing: 'forged', childTrackIds: 'forged',
      parentId: 'forged', outputTrackId: 'forged', projectId: 'forged',
      expectedRevision: 'forged', provider: 'forged',
    };
    const packet = withRejectedAuthority(await request(id), extras);
    await refuse(packet, id);
  });














  it("refuses invalid collapsed string with actual schema and producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),value=await request(id),invalid='true';expect(common.HumanVariantRequestSchema.safeParse({...value,collapsed:invalid}).success).toBe(false);expect(()=>producer(capture,h.project,h.variant,invalid as never)).toThrow();await refuse({...value,collapsed:invalid},id);
  });

  it("refuses invalid collapsed number with actual schema and producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),value=await request(id),invalid=1;expect(common.HumanVariantRequestSchema.safeParse({...value,collapsed:invalid}).success).toBe(false);expect(()=>producer(capture,h.project,h.variant,invalid as never)).toThrow();await refuse({...value,collapsed:invalid},id);
  });

  it("refuses invalid collapsed null with actual schema and producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),value=await request(id),invalid=null;expect(common.HumanVariantRequestSchema.safeParse({...value,collapsed:invalid}).success).toBe(false);expect(()=>producer(capture,h.project,h.variant,invalid as never)).toThrow();await refuse({...value,collapsed:invalid},id);
  });

  it("refuses invalid collapsed undefined with actual schema and producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),value=await request(id),invalid=undefined;expect(common.HumanVariantRequestSchema.safeParse({...value,collapsed:invalid}).success).toBe(false);expect(()=>producer(capture,h.project,h.variant,invalid as never)).toThrow();await refuse({...value,collapsed:invalid},id);
  });

  it("refuses invalid collapsed array with actual schema and producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),value=await request(id),invalid:unknown=[];expect(common.HumanVariantRequestSchema.safeParse({...value,collapsed:invalid}).success).toBe(false);expect(()=>producer(capture,h.project,h.variant,invalid as never)).toThrow();await refuse({...value,collapsed:invalid},id);
  });

  it("refuses invalid collapsed object with actual schema and producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),value=await request(id),invalid={};expect(common.HumanVariantRequestSchema.safeParse({...value,collapsed:invalid}).success).toBe(false);expect(()=>producer(capture,h.project,h.variant,invalid as never)).toThrow();await refuse({...value,collapsed:invalid},id);
  });

  it("refuses invalid collapsed NaN with actual schema and producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),value=await request(id),invalid=Number.NaN;expect(common.HumanVariantRequestSchema.safeParse({...value,collapsed:invalid}).success).toBe(false);expect(()=>producer(capture,h.project,h.variant,invalid as never)).toThrow();await refuse({...value,collapsed:invalid},id);
  });

  it("refuses unchanged collapsed Boolean without effects",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction();expect(()=>producer(capture,h.project,h.variant,capture.track.collapsed)).toThrow(/Change/);await refuse(await request(id,capture.track.collapsed),id);
  });

  it("refuses additional track original authority",async()=>{
const id=await prepared(),value=await request(id);Object.assign(value.expectedTrack,{actor:'forged'});await refuse(value,id);
  });

  it("refuses additional context original authority",async()=>{
const id=await prepared(),value=await request(id);Object.assign(value.expectedTrackCollapsedEdit,{actor:'forged'});await refuse(value,id);
  });

  it("withholds collapsed capture missing-context",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)};delete review.comparison.variantSendCreationContext;const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,sourceId)).toThrow();
  });

  it("withholds collapsed capture counts-only",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)};Object.assign(review.comparison,{variantSendCreationContext:{trackCount:4}});const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,sourceId)).toThrow();
  });

  it("withholds collapsed capture extra-context",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)};Object.assign(review.comparison.variantSendCreationContext!,{actor:'forged'});const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,sourceId)).toThrow();
  });

  it("withholds collapsed capture missing-track",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)};delete review.comparison.variantSendCreationContext!.tracks[sourceId];const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,sourceId)).toThrow();
  });

  it("withholds collapsed capture malformed-track",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)};Object.assign(review.comparison.variantSendCreationContext!.tracks[sourceId],{collapsed:'false'});const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,sourceId)).toThrow();
  });

  it("withholds collapsed capture bad-capture",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)};Object.assign(review.comparison.comparisonCapture,{version:2});const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,sourceId)).toThrow();
  });

  it("withholds collapsed capture Main-fallback",async()=>{
const id=await prepared(),h=await local(id),review={...h.review,comparison:structuredClone(h.review.comparison)};review.comparison.variantSendCreationContext!.tracks[sourceId].id='different_dictionary_identity';const capture=captureFunction();expect(()=>capture(review,h.project,h.variant,sourceId)).toThrow();
  });

  it("refuses altered collapsed capture context with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),track:structuredClone(capture.track),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();forged.context.sidechains[peerId].busIndex++;expect(()=>producer(forged,h.project,h.variant,!capture.track.collapsed)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses altered collapsed capture track with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),track:structuredClone(capture.track),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();forged.track.collapsed=!forged.track.collapsed;expect(()=>producer(forged,h.project,h.variant,!capture.track.collapsed)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses altered collapsed capture projectName with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),track:structuredClone(capture.track),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();forged.projectName+=' forged';expect(()=>producer(forged,h.project,h.variant,!capture.track.collapsed)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses altered collapsed capture variantName with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),track:structuredClone(capture.track),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();forged.variantName+=' forged';expect(()=>producer(forged,h.project,h.variant,!capture.track.collapsed)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses altered collapsed capture private-frame with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),track:structuredClone(capture.track),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();Object.assign(forged.review.comparison.comparisonCapture,{operations:[]});expect(()=>producer(forged,h.project,h.variant,!capture.track.collapsed)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses altered collapsed capture owner-frame with actual producer",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=structuredClone(capture),forged={...capture,context:structuredClone(capture.context),track:structuredClone(capture.track),review:{...capture.review,expectedProject:{...capture.review.expectedProject},comparison:structuredClone(capture.review.comparison)}},producer=producerFunction();Object.assign(forged.review.expectedProject,{actor:'forged'});expect(()=>producer(forged,h.project,h.variant,!capture.track.collapsed)).toThrow();expect(capture).toEqual(before);
  });

  it("refuses stale collapsed owner object",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),variant={...h.variant};expect(()=>producer(capture,structuredClone(h.project),variant,!capture.track.collapsed)).toThrow(/Compare/);
  });

  it("refuses stale collapsed owner revision",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),variant={...h.variant};variant.revision++;expect(()=>producer(capture,h.project,variant,!capture.track.collapsed)).toThrow(/Compare/);
  });

  it("refuses stale collapsed owner creation",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),variant={...h.variant};variant.createdAt='2000-01-01T00:00:00.000Z';expect(()=>producer(capture,h.project,variant,!capture.track.collapsed)).toThrow(/Compare/);
  });

  it("refuses stale collapsed owner status",async()=>{
const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),producer=producerFunction(),variant={...h.variant};variant.status='discarded';expect(()=>producer(capture,h.project,variant,!capture.track.collapsed)).toThrow(/Compare/);
  });

  it("refuses current collapsed drift track before effects",async()=>{
const id=await prepared(),value=await request(id);drift(id,'track');await refuse(value,id);
  });

  it("refuses current collapsed drift collapsed before effects",async()=>{
const id=await prepared(),value=await request(id);drift(id,'collapsed');await refuse(value,id);
  });

  it("refuses current collapsed drift routing before effects",async()=>{
const id=await prepared(),value=await request(id);drift(id,'routing');await refuse(value,id);
  });

  it("refuses current collapsed drift peer before effects",async()=>{
const id=await prepared(),value=await request(id);drift(id,'peer');await refuse(value,id);
  });

  it("refuses current collapsed drift order before effects",async()=>{
const id=await prepared(),value=await request(id);drift(id,'order');await refuse(value,id);
  });

  it("refuses current collapsed drift device before effects",async()=>{
const id=await prepared(),value=await request(id);drift(id,'device');await refuse(value,id);
  });

  it("refuses current collapsed drift sends before effects",async()=>{
const id=await prepared(),value=await request(id);drift(id,'sends');await refuse(value,id);
  });

  it("refuses current collapsed drift Main before effects",async()=>{
const id=await prepared(),value=await request(id);changeStoredMain(p=>{p.lyrics+=' drift';});await refuse(value,id);
  });

  it("refuses current collapsed drift hash before effects",async()=>{
const id=await prepared(),value=await request(id);value.expectedComparison.stateSha256='a'.repeat(64);await refuse(value,id);
  });

  it("refuses current collapsed drift discard before effects",async()=>{
const id=await prepared(),value=await request(id);await projects.manageHumanVariants({action:'discard',...frame(id)});await refuse(value,id);
  });




  it("preserves late collapsed candidate track drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,'track');};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId].collapsed).toBe(before.tracks[sourceId].collapsed);expect(after.tracks[sourceId].gainDb).toBe(before.tracks[sourceId].gainDb+1);expect(after.tracks[newSourceId].gainDb).toBe(before.tracks[newSourceId].gainDb+0);expect(after.sends).toEqual(before.sends);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),track=before.tracks[sourceId];expect(candidate.tracks).toEqual({...before.tracks,[sourceId]:{...track,collapsed:!track.collapsed,revision:track.revision+1,updatedAt:new Date().toISOString(),updatedBy:HUMAN_ACTOR.id}});expect(candidate.sidechains).toEqual(before.sidechains);
  });

  it("preserves late collapsed candidate peer drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,'peer');};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId].collapsed).toBe(before.tracks[sourceId].collapsed);expect(after.tracks[sourceId].gainDb).toBe(before.tracks[sourceId].gainDb+0);expect(after.tracks[newSourceId].gainDb).toBe(before.tracks[newSourceId].gainDb+1);expect(after.sends).toEqual(before.sends);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),track=before.tracks[sourceId];expect(candidate.tracks).toEqual({...before.tracks,[sourceId]:{...track,collapsed:!track.collapsed,revision:track.revision+1,updatedAt:new Date().toISOString(),updatedBy:HUMAN_ACTOR.id}});expect(candidate.sidechains).toEqual(before.sidechains);
  });

  it("preserves late collapsed candidate Main drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};writes.mockImplementationOnce(async(...args)=>{await originalAtomicWrite(...args);change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+0);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId].collapsed).toBe(before.tracks[sourceId].collapsed);expect(after.tracks[sourceId].gainDb).toBe(before.tracks[sourceId].gainDb+0);expect(after.tracks[newSourceId].gainDb).toBe(before.tracks[newSourceId].gainDb+0);expect(after.sends).toEqual(before.sends);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),track=before.tracks[sourceId];expect(candidate.tracks).toEqual({...before.tracks,[sourceId]:{...track,collapsed:!track.collapsed,revision:track.revision+1,updatedAt:new Date().toISOString(),updatedBy:HUMAN_ACTOR.id}});expect(candidate.sidechains).toEqual(before.sidechains);
  });

  it("preserves late collapsed graph track drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,'track');};audio.prepareProject.mockImplementationOnce(async()=>{change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId].collapsed).toBe(before.tracks[sourceId].collapsed);expect(after.tracks[sourceId].gainDb).toBe(before.tracks[sourceId].gainDb+1);expect(after.tracks[newSourceId].gainDb).toBe(before.tracks[newSourceId].gainDb+0);expect(after.sends).toEqual(before.sends);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),track=before.tracks[sourceId];expect(candidate.tracks).toEqual({...before.tracks,[sourceId]:{...track,collapsed:!track.collapsed,revision:track.revision+1,updatedAt:new Date().toISOString(),updatedBy:HUMAN_ACTOR.id}});expect(candidate.sidechains).toEqual(before.sidechains);
  });

  it("preserves late collapsed graph peer drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{drift(id,'peer');};audio.prepareProject.mockImplementationOnce(async()=>{change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId].collapsed).toBe(before.tracks[sourceId].collapsed);expect(after.tracks[sourceId].gainDb).toBe(before.tracks[sourceId].gainDb+0);expect(after.tracks[newSourceId].gainDb).toBe(before.tracks[newSourceId].gainDb+1);expect(after.sends).toEqual(before.sends);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),track=before.tracks[sourceId];expect(candidate.tracks).toEqual({...before.tracks,[sourceId]:{...track,collapsed:!track.collapsed,revision:track.revision+1,updatedAt:new Date().toISOString(),updatedBy:HUMAN_ACTOR.id}});expect(candidate.sidechains).toEqual(before.sidechains);
  });

  it("preserves late collapsed graph Main drift and attempted snapshot",async()=>{
const id=await prepared(),value=await request(id),before=(await projects.getBranch(id))!,oldSnapshot=main().variants[id].snapshotAssetId,beforeAssets=structuredClone(main().assets),count=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,commits=audio.commitPreparedProject.mock.calls.length,aborts=audio.abortPreparedProject.mock.calls.length;const change=()=>{changeStoredMain(p=>{p.lyrics+=' late';});};audio.prepareProject.mockImplementationOnce(async()=>{change();});
expect(await projects.manageHumanVariants(value)).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(main().variants[id].snapshotAssetId).toBe(oldSnapshot);expect(main().assets).toEqual(beforeAssets);expect(writes.mock.calls).toHaveLength(count+1);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(audio.commitPreparedProject.mock.calls).toHaveLength(commits);expect(audio.abortPreparedProject.mock.calls).toHaveLength(aborts+1);const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId].collapsed).toBe(before.tracks[sourceId].collapsed);expect(after.tracks[sourceId].gainDb).toBe(before.tracks[sourceId].gainDb+0);expect(after.tracks[newSourceId].gainDb).toBe(before.tracks[newSourceId].gainDb+0);expect(after.sends).toEqual(before.sends);const candidate=JSON.parse((await readFile(writes.mock.calls.at(-1)![0])).toString()),track=before.tracks[sourceId];expect(candidate.tracks).toEqual({...before.tracks,[sourceId]:{...track,collapsed:!track.collapsed,revision:track.revision+1,updatedAt:new Date().toISOString(),updatedBy:HUMAN_ACTOR.id}});expect(candidate.sidechains).toEqual(before.sidechains);
  });

  it("allows only one simultaneous captured collapsed edit commit",async()=>{
const id=await prepared(),value=await request(id),results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);expect((await projects.getBranch(id))!.tracks[sourceId].revision).toBe(value.expectedTrack.revision+1);
  });

  it("captures all123 complete track originals and retains every peer",async()=>{
changeStoredMain(p=>{for(let i=0;i<119;i++){const row=createTrack('audio','Recorded peer '+i,'#123456',HUMAN_ACTOR);p.tracks[row.id]=row;p.trackOrder.push(row.id);}});const id=await prepared(),h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId),before=(await projects.getBranch(id))!;expect(Object.keys(capture.context.tracks)).toHaveLength(123);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,!capture.track.collapsed))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;for(const[key,row]of Object.entries(before.tracks))if(key!==sourceId)expect(after.tracks[key]).toEqual(row);expect(after.trackOrder).toEqual(before.trackOrder);
  });

  it("uses captured branch collapse value when Main differs",async()=>{
const id=await prepared();changeStoredMain(p=>{p.tracks[sourceId].collapsed=true;});const h=await local(id),capture=captureFunction()(h.review,h.project,h.variant,sourceId);expect(capture.track.collapsed).toBe(false);expect(await projects.manageHumanVariants(producerFunction()(capture,h.project,h.variant,true))).toMatchObject({kind:'edit',result:{status:'committed'}});expect(main().tracks).toEqual(h.project.tracks);
  });

  it("collapses a complete folder while preserving child membership and root order",async()=>{
changeStoredMain(p=>{const folder=createTrack('folder','Recorded folder','#000000',HUMAN_ACTOR);folder.childTrackIds=[sourceId,newSourceId];p.tracks[sourceId].parentId=folder.id;p.tracks[newSourceId].parentId=folder.id;p.tracks[folder.id]=folder;p.trackOrder=p.trackOrder.filter(id=>id!==sourceId&&id!==newSourceId);p.trackOrder.push(folder.id);sourceId=folder.id;});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[sourceId].childTrackIds).toEqual(before.tracks[sourceId].childTrackIds);for(const child of before.tracks[sourceId].childTrackIds)expect(after.tracks[child]).toEqual(before.tracks[child]);
  });

  it("changes a nested saved track without moving or reordering it",async()=>{
changeStoredMain(p=>{const folder=createTrack('folder','Recorded group','#000000',HUMAN_ACTOR);folder.childTrackIds=[sourceId,newSourceId];p.tracks[sourceId].parentId=folder.id;p.tracks[newSourceId].parentId=folder.id;p.tracks[folder.id]=folder;p.trackOrder=p.trackOrder.filter(id=>id!==sourceId&&id!==newSourceId);p.trackOrder.push(folder.id);});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!,parent=before.tracks[sourceId].parentId!;expect(after.trackOrder).toEqual(before.trackOrder);expect(after.tracks[parent]).toEqual(before.tracks[parent]);expect(after.tracks[sourceId].parentId).toBe(parent);
  });

  it("preserves armed frozen monitor input and MIDI reference values while collapsing",async()=>{
changeStoredMain(p=>{p.tracks[sourceId].armed=true;p.tracks[sourceId].frozen=true;p.tracks[sourceId].routing={...p.tracks[sourceId].routing,inputDeviceId:'Recorded input <img src=x> &🙂',inputChannels:[0,7,0],midiInputDeviceId:'Recorded MIDI input',midiOutputDeviceId:'Recorded MIDI output',monitor:'on'};});const id=await prepared(),before=(await projects.getBranch(id))!;expect(await projects.manageHumanVariants(await request(id))).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;expect(after.tracks[sourceId]).toMatchObject({armed:true,frozen:true,routing:before.tracks[sourceId].routing});expect(after.devices).toEqual(before.devices);expect(after.sidechains).toEqual(before.sidechains);
  });

  it("requires whole recorded track revision before collapsed editing",async()=>{
const id=await prepared(),value=await request(id);value.expectedTrack.revision++;await refuse(value,id);
  });

  it("refuses a forged dictionary identity while keeping all original tracks",async()=>{
const id=await prepared(),value=await request(id);value.expectedTrack.id='missing_original_track';await refuse(value,id);
  });

});
