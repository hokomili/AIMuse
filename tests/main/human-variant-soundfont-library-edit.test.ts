import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { withRejectedKeys } from '../fixtures/variant-request';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createId, createProject, createTrack, HUMAN_ACTOR, AIMuseProjectSchema, nowIso, type AIMuseProject, type ProjectTransaction } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import { BUNDLED_SOUNDFONT } from '../../src/common/soundfont-library';
import type { HumanVariantRequest, HumanVariantComparison } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

type SoundFontLibraryEditRequest = Extract<HumanVariantRequest, { action: 'edit-soundfont-library' }>;
describe('captured variant SoundFont library selection with complete originals', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, ownerId: string, laneId: string, deviceLaneId: string, deviceId: string, targetId: string, devicePointId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  let libraryId: string, peerLibraryId: string, unreferencedLibraryId: string;
  const bundledOriginal = () => ({id:BUNDLED_SOUNDFONT.id,name:BUNDLED_SOUNDFONT.name,filename:BUNDLED_SOUNDFONT.filename,sha256:BUNDLED_SOUNDFONT.sha256,byteLength:BUNDLED_SOUNDFONT.byteLength,presets:structuredClone(BUNDLED_SOUNDFONT.presets)});
  const importedPresets = [{bank:0,program:0,name:'Recorded imported piano <img src=x>'},{bank:11,program:0,name:'Recorded bank eleven strings &🙂'},{bank:0,program:127,name:'Recorded endpoint'},{bank:120,program:0,name:'Recorded bank120 kit'},{bank:128,program:0,name:'Recorded percussion'},{bank:128,program:127,name:'Recorded last percussion'}];
  const libraryOriginal = (assetId=libraryId) => AIMuseProjectSchema.shape.assets.valueType.parse(structuredClone(main().assets[assetId]));
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-10T12:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_SOUNDFONT_LIBRARY_EDIT_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-soundfont-library-edit-')); await mkdir(root, { recursive: true });
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }),
      prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]); state = projects as unknown as typeof state;
    const project = createProject('song'); project.name = 'Main originals stay'; project.lyrics = 'Literal lyrics &🙂 stay.\n';
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!, owner = Object.values(project.tracks).find(track => track.kind === 'instrument')!;
    masterId = master.id; ownerId = owner.id; master.name = ' Master <img src=x> &🙂 \n'; owner.name = ' Owner original &🙂 \n';
    const folder = createTrack('folder', 'Nested folder', ''), child = createTrack('audio', 'Nested audio', '');
    child.parentId = folder.id; child.routing.outputTrackId = master.id; folder.childTrackIds = [child.id]; project.tracks[folder.id] = folder; project.tracks[child.id] = child; project.trackOrder.push(folder.id);
    libraryId=createId('asset');peerLibraryId=createId('asset');unreferencedLibraryId=createId('asset');
    deviceId = createId('device'); project.devices[deviceId] = { ...entity(deviceId), trackId: owner.id, format: 'builtin', builtinKind: 'soundfont', soundfont: { source:'asset',assetId:libraryId,bank:0,program:0 }, name: 'Stored target <img src=x> &🙂', bypassed: false, degraded: false, latencySamples: 0,
      parameters: { gain: { id: 'gain', name: 'Recorded gain &🙂', value: -2, defaultValue: 0, min: -120, max: 24, unit: 'dB', automatable: true },
        revision: { id: 'revision', name: 'Recorded dictionary key', value: 2, defaultValue: 1, min: 0, max: 4, automatable: true } } }; owner.deviceIds.push(deviceId);
    const peerDeviceId = createId('device'); project.devices[peerDeviceId] = { ...structuredClone(project.devices[deviceId]), id: peerDeviceId, name: 'Retained peer device' }; owner.deviceIds.unshift(peerDeviceId); project.devices[peerDeviceId].soundfont!.assetId=peerLibraryId;
    targetId = createId('point'); const firstId = createId('point'), lastId = createId('point');
    const original = { ...entity(targetId), revision: 2, createdBy: 'original-point-creator', updatedBy: 'original-point-editor', tick: 360, value: -2.123456789012345, curve: 'bezier' as const, tension: 0.25 };
    laneId = createId('lane'); project.automationLanes[laneId] = { ...entity(laneId), revision: 4, trackId: owner.id, target: { kind: 'track', parameter: 'gainDb' }, armed: true, visible: false,
      points: { [firstId]: { ...original, id: firstId, tick: 120, createdBy: 'peer-before', revision: 1 }, [targetId]: original, [lastId]: { ...original, id: lastId, tick: 720, createdBy: 'peer-after', revision: 3 } }, pointOrder: [firstId, targetId, lastId] };
    deviceLaneId = createId('lane'); devicePointId = createId('point'); project.automationLanes[deviceLaneId] = { ...entity(deviceLaneId), trackId: owner.id, target: { kind: 'device', deviceId, parameterId: 'gain' }, armed: false, visible: true, bypassed: false,
      points: { [devicePointId]: { ...original, id: devicePointId } }, pointOrder: [devicePointId] };
    owner.automationLaneIds = [deviceLaneId, laneId];
    const nestedLaneId = createId('lane'), nestedPointId = createId('point'); project.automationLanes[nestedLaneId] = { ...entity(nestedLaneId), trackId: child.id, target: { kind: 'track', parameter: 'pan' }, armed: false, visible: true,
      points: { [nestedPointId]: { ...entity(nestedPointId), tick: 0, value: 0.1234567890123456, curve: 'hold' } }, pointOrder: [nestedPointId] }; child.automationLaneIds = [nestedLaneId];
    sourceFile = join(root, 'retained-input.bin'); await writeFile(sourceFile, Buffer.from('Retained input bytes remain exact.'));
    const stateBytes = await readFile(sourceFile), stateAssetId = createId('asset'); project.assets[stateAssetId] = { ...entity(stateAssetId), kind: 'plugin-state', name: 'Recorded state bytes', mimeType: 'application/octet-stream', sha256: createHash('sha256').update(stateBytes).digest('hex'), byteLength: stateBytes.length, storage: 'linked', externalPath: sourceFile };
    const sourceMeta=project.assets[stateAssetId];project.assets[libraryId]={...sourceMeta,id:libraryId,kind:'soundfont',name:'Full recorded imported library <img src=x> &🙂',mimeType:'audio/sf2',source:'import',soundfontPresets:structuredClone(importedPresets)};
    project.assets[peerLibraryId]={...sourceMeta,id:peerLibraryId,kind:'soundfont',name:'Retained peer SoundFont library',mimeType:'audio/sf2',source:'import',soundfontPresets:importedPresets.map(p=>({...p,name:'Peer '+p.name}))};
    project.assets[unreferencedLibraryId]={...sourceMeta,id:unreferencedLibraryId,kind:'soundfont',name:'Unreferenced recorded library &🙂',mimeType:'audio/sf2',source:'import',soundfontPresets:importedPresets.map(p=>({...p,name:'Unused '+p.name}))};
    project.devices[deviceId].stateAssetId = stateAssetId; project.devices[deviceId].presetName = 'Literal saved preset <img src=x>'; project.devices[deviceId].vendor = 'Recorded vendor'; project.devices[deviceId].latencySamples = 32;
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
  const prepared = async () => (await projects.createBranch(projectId, 'Recorded device proposal', HUMAN_ACTOR)).variantId;
  async function compare(id: string): Promise<HumanVariantComparison> { const response = await projects.manageHumanVariants({ action: 'compare', ...frame(id) }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected comparison.'); return response.comparison; }
  function privateBranch(id: string) { return (projects as unknown as { branches: Map<string, { current: AIMuseProject; base: AIMuseProject }> }).branches.get(id)!; }
  async function request(id:string,targetDeviceId=deviceId,kind:'bundled'|'imported'='imported',selectedLibraryId=peerLibraryId):Promise<SoundFontLibraryEditRequest>{
    const comparison=await compare(id),deviceContext=comparison.variantDeviceBypassEditContext!,device=deviceContext.devices.find(d=>d.id===targetDeviceId)!,branch=(await projects.getBranch(id))!;
    const importedLibraries=Object.values(branch.assets).filter(asset=>asset.kind==='soundfont'&&asset.soundfontPresets?.length).map(asset=>AIMuseProjectSchema.shape.assets.valueType.parse(structuredClone(asset)));
    const context={deviceContext:structuredClone(deviceContext),bundledLibrary:bundledOriginal(),importedLibraries}as SoundFontLibraryEditRequest['expectedSoundFontLibraryEdit'];
    const selection=kind==='bundled'?{kind,library:bundledOriginal()}:{kind,library:structuredClone(importedLibraries.find(asset=>asset.id===selectedLibraryId)??{...libraryOriginal(),id:selectedLibraryId})};
    return{action:'edit-soundfont-library',...frame(id),expectedComparison:comparison.comparisonCapture,expectedSoundFontLibraryEdit:context,expectedDevice:structuredClone(device),librarySelection:selection as SoundFontLibraryEditRequest['librarySelection']};
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantSoundFontLibraryEditDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantSoundFontLibraryEditDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantSoundFontLibraryEditRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantSoundFontLibraryEditRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }




  function expectedChanges(value:SoundFontLibraryEditRequest){
    const selection=value.librarySelection,presets=selection.kind==='bundled'?selection.library.presets:selection.library.soundfontPresets,preset=presets.find(p=>p.bank===0&&p.program===0)??presets[0];
    return{soundfont:selection.kind==='bundled'?{source:BUNDLED_SOUNDFONT.id,bank:preset.bank,program:preset.program}:{...value.expectedDevice.soundfont!,source:'asset' as const,assetId:selection.library.id,bank:preset.bank,program:preset.program},presetName:preset.name};
  }
  function preserved(before:AIMuseProject,after:AIMuseProject,targetDeviceId:string,value:SoundFontLibraryEditRequest){
    for(const key of['name','lyrics','settings','tracks','trackOrder','automationLanes','clips','takeLanes','compSegments','sends','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables']as const)expect(after[key],key).toEqual(before[key]);
    const original=before.devices[targetDeviceId],device=after.devices[targetDeviceId];expect(device).toEqual({...original,...expectedChanges(value),revision:original.revision+1,updatedAt:nowIso(),updatedBy:HUMAN_ACTOR.id});expect(after.devices).toEqual({...before.devices,[targetDeviceId]:device});
  }

  it('[502 baseline] admits only strict captured existing library originals',async()=>{
    const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedSoundFontLibraryEdit','expectedDevice','librarySelection'].sort());
    expect(value.expectedSoundFontLibraryEdit.bundledLibrary).toEqual(bundledOriginal());expect(value.expectedSoundFontLibraryEdit.importedLibraries).toEqual([libraryOriginal(),libraryOriginal(peerLibraryId),libraryOriginal(unreferencedLibraryId)]);expect(value.librarySelection).toEqual({kind:'imported',library:libraryOriginal(peerLibraryId)});
  });
  it('[502 baseline] detaches all offered catalogs and creates fresh exact library packets',async()=>{
    const id=await prepared(),{project,variant,review}=await local(id),captured=captureFunction()(review,project,variant,deviceId),before=structuredClone(captured),first=producerFunction()(captured,project,variant,'imported',peerLibraryId),second=producerFunction()(captured,project,variant,'imported',peerLibraryId);
    expect(Object.keys(captured).sort()).toEqual(['review','context','device','projectName','variantName'].sort());expect(captured.context.deviceContext).toEqual(review.comparison.variantDeviceBypassEditContext);expect(captured.context).toEqual(review.comparison.variantSoundFontLibraryEditContext);expect(captured.context.bundledLibrary).toEqual(bundledOriginal());expect(captured.context.importedLibraries).toEqual([libraryOriginal(),libraryOriginal(peerLibraryId),libraryOriginal(unreferencedLibraryId)]);expect(first).toEqual(await request(id));expect(first).not.toBe(second);expect(first.librarySelection).not.toBe(second.librarySelection);expect(first.expectedSoundFontLibraryEdit).not.toBe(second.expectedSoundFontLibraryEdit);
    first.expectedSoundFontLibraryEdit.importedLibraries[2].soundfontPresets[0].name='Caller unused library copy';first.expectedSoundFontLibraryEdit.bundledLibrary.presets[0].name='Caller bundled copy';first.librarySelection.library.name='Caller selected library copy';first.expectedDevice.vendor='Caller device copy';expect(captured).toEqual(before);expect(second.expectedSoundFontLibraryEdit).toEqual(before.context);review.comparison.variantSoundFontLibraryEditContext!.importedLibraries[1].soundfontPresets[0].name='Caller review copy';expect(captured).toEqual(before);expect(libraryOriginal().soundfontPresets).toEqual(importedPresets);
  });
  it('selects a recorded library through a HUMAN update with complete-state Undo Redo',async()=>{
    const id=await prepared(),beforeMain=structuredClone(main()),before=(await projects.getBranch(id))!,bytes=await snapshotBytes(),packet=await request(id);
    const dispatcher=projects as unknown as{applyBranchUnlocked:(variantId:string,transaction:ProjectTransaction,actor:typeof HUMAN_ACTOR,observation:SoundFontLibraryEditRequest)=>Promise<unknown>},applied=vi.spyOn(dispatcher,'applyBranchUnlocked');
    vi.advanceTimersByTime(1000);expect(await projects.manageHumanVariants(packet)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after,deviceId,packet);expect(after.devices[deviceId].soundfont).toEqual({source:'asset',assetId:peerLibraryId,bank:0,program:0});
    expect(applied).toHaveBeenCalledTimes(1);const[appliedId,transaction,actor,observation]=applied.mock.calls[0];expect(appliedId).toBe(id);expect(actor).toEqual(HUMAN_ACTOR);expect(transaction.actor).toEqual(HUMAN_ACTOR);expect(transaction.clientOperationId).toMatch(/^human-variant-soundfont-library-edit_/);expect(observation).toEqual(packet);
    expect(transaction.operations).toEqual([{kind:'device.update',deviceId,changes:expectedChanges(packet),expectedRevision:before.devices[deviceId].revision,expectedDeviceCreatedAt:before.devices[deviceId].createdAt}]);
    for(const field of['tracks','devices','automationLanes','lyrics','settings']as const)expect(main()[field]).toEqual(beforeMain[field]);for(const[assetId,asset]of Object.entries(beforeMain.assets))expect(main().assets[assetId]).toEqual(asset);
    const checkpointId=main().variants[id].snapshotAssetId!,checkpoint=main().assets[checkpointId],checkpointBytes=await readFile(checkpoint.externalPath!);expect(Object.keys(main().assets).filter(assetId=>!Object.hasOwn(beforeMain.assets,assetId))).toEqual([checkpointId]);expect(checkpoint.externalPath).toContain(join(root,'checkpoints'));expect(checkpoint).toEqual({...entity(checkpointId),kind:'checkpoint',name:'Recorded device proposal r'+after.revision+'.json',mimeType:'application/vnd.aimuse.branch+json',sha256:createHash('sha256').update(checkpointBytes).digest('hex'),byteLength:checkpointBytes.length,storage:'managed-cache',externalPath:checkpoint.externalPath,source:'system'});for(const[path,sha]of Object.entries(bytes))expect((await snapshotBytes())[path]).toBe(sha);
    const recorded=(p:AIMuseProject)=>Object.fromEntries((['format','schemaVersion','id','name','kind','createdAt','createdBy','lyrics','settings','tracks','trackOrder','devices','automationLanes','clips','takeLanes','compSegments','sends','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables']as const).map(key=>[key,p[key]]));
    await projects.undo(projectId);expect(recorded((await projects.getBranch(id))!)).toEqual(recorded(before));await projects.redo(projectId);expect(recorded((await projects.getBranch(id))!)).toEqual(recorded(after));for(const[path,sha]of Object.entries(bytes))expect((await snapshotBytes())[path]).toBe(sha);
  });
  it('prefers original zero zero even when it is last in the selected catalog',async()=>{
    changeStoredMain(p=>{p.assets[peerLibraryId].soundfontPresets!.reverse();});const id=await prepared(),before=(await projects.getBranch(id))!,packet=await request(id);expect(await projects.manageHumanVariants(packet)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after,deviceId,packet);expect(after.devices[deviceId].soundfont).toEqual({source:'asset',assetId:peerLibraryId,bank:0,program:0});expect(after.devices[deviceId].presetName).toBe('Peer '+importedPresets[0].name);
  });
  it('uses the original first catalog entry when zero zero is absent',async()=>{
    changeStoredMain(p=>{p.assets[peerLibraryId].soundfontPresets=p.assets[peerLibraryId].soundfontPresets!.filter(v=>v.bank!==0||v.program!==0).reverse();});const id=await prepared(),before=(await projects.getBranch(id))!,packet=await request(id);expect(await projects.manageHumanVariants(packet)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after,deviceId,packet);expect(after.devices[deviceId].soundfont).toEqual({source:'asset',assetId:peerLibraryId,bank:128,program:127});expect(after.devices[deviceId].presetName).toBe('Peer '+importedPresets[5].name);
  });
  it('selects an unreferenced recorded library without manufacturing catalog defaults',async()=>{
    changeStoredMain(p=>{p.assets[unreferencedLibraryId].soundfontPresets=[{bank:120,program:127,name:'Only original unused entry &🙂'}];});const id=await prepared(),before=(await projects.getBranch(id))!,{project,variant,review}=await local(id),captured=captureFunction()(review,project,variant,deviceId),packet=producerFunction()(captured,project,variant,'imported',unreferencedLibraryId);expect(await projects.manageHumanVariants(packet)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after,deviceId,packet);expect(after.devices[deviceId].soundfont).toEqual({source:'asset',assetId:unreferencedLibraryId,bank:120,program:127});expect(after.devices[deviceId].presetName).toBe('Only original unused entry &🙂');
  });
  it.each(['bundled to imported','imported to bundled','same imported reset','same bundled reset']as const)('matches normal library behavior for %s',async mode=>{
    changeStoredMain(p=>{if(mode.startsWith('bundled')||mode==='same bundled reset')p.devices[deviceId].soundfont={source:BUNDLED_SOUNDFONT.id,bank:11,program:0};else p.devices[deviceId].soundfont!.bank=11;});
    const id=await prepared(),before=(await projects.getBranch(id))!,kind=mode.includes('to bundled')||mode==='same bundled reset'?'bundled':'imported',selectedId=mode==='same imported reset'?libraryId:kind==='bundled'?BUNDLED_SOUNDFONT.id:peerLibraryId,{project,variant,review}=await local(id),captured=captureFunction()(review,project,variant,deviceId),packet=producerFunction()(captured,project,variant,kind,selectedId);
    expect(await projects.manageHumanVariants(packet)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after,deviceId,packet);expect(after.devices[deviceId].soundfont!.bank).toBe(0);expect(after.devices[deviceId].soundfont!.program).toBe(0);if(kind==='bundled'){expect(after.devices[deviceId].soundfont).toEqual({source:BUNDLED_SOUNDFONT.id,bank:0,program:0});expect(Object.hasOwn(after.devices[deviceId].soundfont!,'assetId')).toBe(false);}else expect(after.devices[deviceId].soundfont!.assetId).toBe(selectedId);
  });
  it.each(['bundled','imported']as const)('disambiguates %s choice when an imported asset shares the bundled id',async kind=>{
    changeStoredMain(p=>{p.assets[BUNDLED_SOUNDFONT.id]={...structuredClone(p.assets[unreferencedLibraryId]),id:BUNDLED_SOUNDFONT.id,name:'Imported id collision',soundfontPresets:[{bank:128,program:127,name:'Collision original &🙂'}]};});
    const id=await prepared(),before=(await projects.getBranch(id))!,{project,variant,review}=await local(id),captured=captureFunction()(review,project,variant,deviceId),packet=producerFunction()(captured,project,variant,kind,BUNDLED_SOUNDFONT.id);expect(packet.librarySelection.kind).toBe(kind);expect(await projects.manageHumanVariants(packet)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after,deviceId,packet);expect(after.devices[deviceId].soundfont!.source).toBe(kind==='bundled'?BUNDLED_SOUNDFONT.id:'asset');expect(after.devices[deviceId].soundfont!.bank).toBe(kind==='bundled'?0:128);
  });
  it.each(['audio','aux','master']as const)('selects a captured library on %s owner without moving the device',async kind=>{
    const targetDeviceId=createId('device');changeStoredMain(p=>{let owner=kind==='master'?p.tracks[masterId]:Object.values(p.tracks).find(t=>t.kind==='audio'&&t.parentId)!;if(kind==='aux'){owner=createTrack('aux','Recorded aux owner','');owner.routing.outputTrackId=masterId;p.tracks[owner.id]=owner;p.trackOrder.push(owner.id);}p.devices[targetDeviceId]={...structuredClone(p.devices[deviceId]),id:targetDeviceId,trackId:owner.id};owner.deviceIds.push(targetDeviceId);});
    const id=await prepared(),before=(await projects.getBranch(id))!,packet=await request(id,targetDeviceId);expect(await projects.manageHumanVariants(packet)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,targetDeviceId,packet);
  });
  it('retains an unavailable saved pair until an explicit library selection',async()=>{
    changeStoredMain(p=>{p.devices[deviceId].soundfont!.bank=128;p.devices[deviceId].soundfont!.program=126;});const id=await prepared(),{project,variant,review}=await local(id),captured=captureFunction()(review,project,variant,deviceId);expect(captured.device.soundfont).toEqual({source:'asset',assetId:libraryId,bank:128,program:126});const before=(await projects.getBranch(id))!,packet=producerFunction()(captured,project,variant,'imported',peerLibraryId);expect(await projects.manageHumanVariants(packet)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,deviceId,packet);
  });
  it.each(['bundled','imported']as const)('refuses a complete unchanged %s library and default preset',async kind=>{
    changeStoredMain(p=>{p.devices[deviceId].soundfont=kind==='bundled'?{source:BUNDLED_SOUNDFONT.id,bank:0,program:0}:{source:'asset',assetId:libraryId,bank:0,program:0};p.devices[deviceId].presetName=kind==='bundled'?BUNDLED_SOUNDFONT.presets.find(preset=>preset.bank===0&&preset.program===0)!.name:importedPresets[0].name;});
    const id=await prepared(),{project,variant,review}=await local(id),captured=captureFunction()(review,project,variant,deviceId),before=structuredClone(captured),selectedId=kind==='bundled'?BUNDLED_SOUNDFONT.id:libraryId;expect(()=>producerFunction()(captured,project,variant,kind,selectedId)).toThrow();expect(captured).toEqual(before);await refuse(await request(id,deviceId,kind,selectedId),id);
  });

  it.each(['imported name','imported digest','imported path','imported creator','imported revision','catalog name','catalog order','missing entry','library order','missing unused library','bundled name','bundled digest','bundled catalog']as const)('refuses forged captured %s before any update',async mode=>{
    const id=await prepared(),value=await request(id),context=value.expectedSoundFontLibraryEdit,library=context.importedLibraries[0];if(mode==='imported name')library.name+=' forged';else if(mode==='imported digest')library.sha256='a'.repeat(64);else if(mode==='imported path')library.externalPath+=' forged';else if(mode==='imported creator')library.createdBy+=' forged';else if(mode==='imported revision')library.revision++;else if(mode==='catalog name')library.soundfontPresets[0].name+=' forged';else if(mode==='catalog order')library.soundfontPresets.reverse();else if(mode==='missing entry')library.soundfontPresets.pop();else if(mode==='library order')context.importedLibraries.reverse();else if(mode==='missing unused library')context.importedLibraries.pop();else if(mode==='bundled name')context.bundledLibrary.name+=' forged';else if(mode==='bundled digest')context.bundledLibrary.sha256='a'.repeat(64);else context.bundledLibrary.presets[0].name+=' forged';await refuse(value,id);
  });
  it.each(['name','digest','catalog order','foreign id','kind']as const)('refuses forged selected library %s',async mode=>{
    const id=await prepared(),value=await request(id);if(value.librarySelection.kind!=='imported')throw new Error('Expected imported choice.');
    if(mode==='name')value.librarySelection.library.name+=' forged';else if(mode==='digest')value.librarySelection.library.sha256='b'.repeat(64);else if(mode==='catalog order')value.librarySelection.library.soundfontPresets.reverse();else if(mode==='foreign id')value.librarySelection.library.id=createId('asset');else{await refuse({...value,librarySelection:{kind:'bundled',library:value.librarySelection.library}},id);return;}await refuse(value,id);
  });
  it('rejects every undeclared request key before effects', async () => {
    const id = await prepared();
    const packet = withRejectedKeys(await request(id), {
      actor: 'Caller authority', operations: [{kind:'project.rename',name:'Caller raw edit'}],
      soundfont: 'Caller authority', presetName: 'Caller authority', preset: 'Caller authority',
    });
    await refuse(packet, id);
  });
  it.each(['context','device','project name','variant name','review catalog']as const)('producer refuses changed captured %s',async mode=>{
    const id=await prepared(),{project,variant,review}=await local(id),captured=captureFunction()(review,project,variant,deviceId),before=structuredClone(review);
    if(mode==='context')captured.context.importedLibraries[2].soundfontPresets[0].name+=' drift';else if(mode==='device')captured.device.vendor+=' drift';else if(mode==='project name')captured.projectName+=' drift';else if(mode==='variant name')captured.variantName+=' drift';else captured.review.comparison.variantSoundFontLibraryEditContext!.importedLibraries[1].soundfontPresets[0].name+=' drift';expect(()=>producerFunction()(captured,project,variant,'imported',peerLibraryId)).toThrow();expect(review).toEqual(before);
  });
  it.each(['wrong kind','plugin','unconfigured']as const)('withholds a recorded %s target',async mode=>{
    changeStoredMain(p=>{const d=p.devices[deviceId];if(mode==='wrong kind'){d.builtinKind='utility';delete d.soundfont;}else if(mode==='plugin'){d.format='vst3';delete d.builtinKind;delete d.soundfont;d.pluginId='Recorded plugin';}});
    const id=await prepared(),packet=await request(id);if(mode==='unconfigured')delete privateBranch(id).current.devices[deviceId].soundfont;const{project,variant,review}=await local(id);expect(()=>captureFunction()(review,project,variant,deviceId)).toThrow();await refuse(packet,id);
  });
  it.each(['missing current library','wrong current kind','missing current catalog','duplicate offered pair','wrong offered id']as const)('withholds %s instead of manufacturing library originals',async mode=>{
    const id=await prepared(),packet=await request(id),branch=privateBranch(id).current,library=branch.assets[libraryId];
    if(mode==='missing current library')delete branch.assets[libraryId];else if(mode==='wrong current kind'){library.kind='plugin-state';delete library.soundfontPresets;}else if(mode==='missing current catalog')delete library.soundfontPresets;else if(mode==='duplicate offered pair')branch.assets[unreferencedLibraryId].soundfontPresets!.push(structuredClone(importedPresets[0]));else branch.assets[unreferencedLibraryId].id=createId('asset');
    const{project,variant,review}=await local(id);expect(review.comparison.variantSoundFontLibraryEditContext).toBeUndefined();expect(()=>captureFunction()(review,project,variant,deviceId)).toThrow();await refuse(packet,id);
  });
  it('omits empty and unindexed unreferenced imported assets from choices',async()=>{
    changeStoredMain(p=>{delete p.assets[unreferencedLibraryId].soundfontPresets;const emptyId=createId('asset');p.assets[emptyId]={...structuredClone(p.assets[unreferencedLibraryId]),id:emptyId,name:'Unindexed recorded library'};});
    // Empty catalogs are only introduced in the recorded in-memory branch after a valid checkpoint.
    const id=await prepared(),branch=privateBranch(id).current;branch.assets[unreferencedLibraryId].soundfontPresets=[];const{project,variant,review}=await local(id),captured=captureFunction()(review,project,variant,deviceId);expect(captured.context.importedLibraries.map(a=>a.id)).toEqual([libraryId,peerLibraryId]);expect(()=>producerFunction()(captured,project,variant,'imported',unreferencedLibraryId)).toThrow();await refuse(await request(id,deviceId,'imported',unreferencedLibraryId),id);
  });
  it.each(['unknown imported','wrong bundled id','invalid kind']as const)('producer refuses %s selection without substitution',async mode=>{
    const id=await prepared(),{project,variant,review}=await local(id),captured=captureFunction()(review,project,variant,deviceId);
    expect(()=>producerFunction()(captured,project,variant,mode==='wrong bundled id'?'bundled':mode==='invalid kind'?'foreign' as 'imported':'imported',mode==='wrong bundled id'?peerLibraryId:createId('asset'))).toThrow();
  });
  it.each(['selected name','digest','path','byte length','actor','revision','catalog name','catalog order','unused library','asset order']as const)('refuses same-frame library %s drift before preparation',async mode=>{
    const id=await prepared(),value=await request(id),branch=privateBranch(id).current,library=branch.assets[peerLibraryId];
    if(mode==='selected name')library.name+=' drift';else if(mode==='digest')library.sha256='b'.repeat(64);else if(mode==='path')library.externalPath+=' drift';else if(mode==='byte length')library.byteLength++;else if(mode==='actor')library.updatedBy+=' drift';else if(mode==='revision')library.revision++;else if(mode==='catalog name')library.soundfontPresets![1].name+=' drift';else if(mode==='catalog order')library.soundfontPresets!.reverse();else if(mode==='unused library')branch.assets[unreferencedLibraryId].name+=' drift';else branch.assets=Object.fromEntries(Object.entries(branch.assets).reverse());await refuse(value,id);
  });
  it.each(['settings','saved name','parameter','owner order','peer device','Main','linked state']as const)('refuses same-frame %s drift before preparation',async mode=>{
    const id=await prepared(),value=await request(id),branch=privateBranch(id),device=branch.current.devices[deviceId];if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' drift';});else if(mode==='settings')device.soundfont!.bank=1;else if(mode==='saved name')device.presetName+=' drift';else if(mode==='parameter')device.parameters.gain.name+=' drift';else if(mode==='owner order')branch.current.tracks[ownerId].deviceIds.reverse();else if(mode==='peer device')Object.values(branch.current.devices).find(d=>d.id!==deviceId)!.name+=' drift';else branch.current.assets[device.stateAssetId!].sha256='a'.repeat(64);await refuse(value,id);
  });
  it.each(['device','Main','library','unused library']as const)('rechecks queued %s state before dispatch',async mode=>{
    const id=await prepared(),value=await request(id),gate=projects as unknown as{mutateProject:<T>(key:string,action:()=>Promise<T>)=>Promise<T>};let release!:()=>void,entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),held=gate.mutateProject('branch:'+id,async()=>{entered();await new Promise<void>(resolve=>{release=resolve;});});await started;
    const pending=projects.manageHumanVariants(value);if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' queued drift';});else if(mode==='library'||mode==='unused library')privateBranch(id).current.assets[mode==='library'?peerLibraryId:unreferencedLibraryId].soundfontPresets![1].name+=' queued drift';else privateBranch(id).current.devices[deviceId].presetName+=' queued drift';const before=await projects.getBranch(id),calls=journal.appendTransaction.mock.calls.length,count=writes.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(await projects.getBranch(id)).toEqual(before);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(writes.mock.calls).toHaveLength(count);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });
  it.each(['device','Main','library','unused library']as const)('aborts prepared candidate after late %s drift',async mode=>{
    const id=await prepared(),value=await request(id),writesBefore=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,beforeMain=structuredClone(main()),beforeBranch=(await projects.getBranch(id))!,bytesBefore=await snapshotBytes();let expectedBranch=beforeBranch;
    audio.prepareProject.mockImplementationOnce(async()=>{if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' late drift';});else{const entry=privateBranch(id),next=structuredClone(entry.current);if(mode==='library'||mode==='unused library')next.assets[mode==='library'?peerLibraryId:unreferencedLibraryId].sha256='b'.repeat(64);else next.devices[deviceId].presetName+=' late drift';entry.current=next;expectedBranch=structuredClone(next);}});
    expect(await projects.manageHumanVariants(value)).toMatchObject({
      kind: 'edit', result: { status: 'conflict', message: expect.stringContaining('before editing the SoundFont library.') },
    });
    expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(writes.mock.calls).toHaveLength(writesBefore+1);expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);expect(writes.mock.calls[writesBefore][0]).toContain(join(root,'checkpoints'));const bytesAfter=await snapshotBytes();for(const[path,sha]of Object.entries(bytesBefore))expect(bytesAfter[path]).toBe(sha);
    expect(main().variants).toEqual(beforeMain.variants);expect(main().assets).toEqual(beforeMain.assets);expect(main().tracks).toEqual(beforeMain.tracks);expect(main().devices).toEqual(beforeMain.devices);const after=(await projects.getBranch(id))!;for(const field of['devices','assets','tracks','automationLanes','clips','lyrics']as const)expect(after[field]).toEqual(expectedBranch[field]);expect(after.devices[deviceId].soundfont).toEqual(beforeBranch.devices[deviceId].soundfont);
  });
  it('serializes duplicate captured libraries so exactly one update commits',async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);preserved(before,(await projects.getBranch(id))!,deviceId,value);
  });
});
