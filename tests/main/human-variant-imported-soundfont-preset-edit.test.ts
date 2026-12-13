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

type SoundFontPresetEditRequest = Extract<HumanVariantRequest, { action: 'edit-imported-soundfont-preset' }>;
describe('captured variant imported SoundFont preset selection with complete originals', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, ownerId: string, laneId: string, deviceLaneId: string, deviceId: string, targetId: string, devicePointId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  let libraryId: string, peerLibraryId: string;
  const defaultBank = 11, defaultProgram = 0;
  const importedPresets = [{bank:0,program:0,name:'Recorded imported piano <img src=x>'},{bank:11,program:0,name:'Recorded bank eleven strings &🙂'},{bank:0,program:127,name:'Recorded endpoint'},{bank:120,program:0,name:'Recorded bank120 kit'},{bank:128,program:0,name:'Recorded percussion'},{bank:128,program:127,name:'Recorded last percussion'}];
  const libraryOriginal = (assetId=libraryId) => AIMuseProjectSchema.shape.assets.valueType.parse(structuredClone(main().assets[assetId]));
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-10T12:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_IMPORTED_SOUNDFONT_PRESET_EDIT_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-imported-soundfont-preset-edit-')); await mkdir(root, { recursive: true });
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }),
      prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]); state = projects as unknown as typeof state;
    const project = createProject('song'); project.name = 'Main originals stay'; project.lyrics = 'Literal lyrics &🙂 stay.\n';
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!, owner = Object.values(project.tracks).find(track => track.kind === 'instrument')!;
    masterId = master.id; ownerId = owner.id; master.name = ' Master <img src=x> &🙂 \n'; owner.name = ' Owner original &🙂 \n';
    const folder = createTrack('folder', 'Nested folder', ''), child = createTrack('audio', 'Nested audio', '');
    child.parentId = folder.id; child.routing.outputTrackId = master.id; folder.childTrackIds = [child.id]; project.tracks[folder.id] = folder; project.tracks[child.id] = child; project.trackOrder.push(folder.id);
    libraryId=createId('asset');peerLibraryId=createId('asset');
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
  async function request(id:string,targetDeviceId=deviceId,bank=defaultBank,program=defaultProgram):Promise<SoundFontPresetEditRequest>{
    const comparison=await compare(id),deviceContext=comparison.variantDeviceBypassEditContext!,device=deviceContext.devices.find(d=>d.id===targetDeviceId)!,branch=(await projects.getBranch(id))!;
    const ids=[...new Set(deviceContext.devices.flatMap(d=>d.format==='builtin'&&d.builtinKind==='soundfont'&&d.soundfont?.source==='asset'?[d.soundfont.assetId!]:[]))],libraries=ids.map(assetId=>AIMuseProjectSchema.shape.assets.valueType.parse(structuredClone(branch.assets[assetId]))),library=libraries.find(a=>a.id===device.soundfont?.assetId);
    return{action:'edit-imported-soundfont-preset',...frame(id),expectedComparison:comparison.comparisonCapture,expectedImportedSoundFontPresetEdit:{deviceContext:structuredClone(deviceContext),libraries:structuredClone(libraries)}as SoundFontPresetEditRequest['expectedImportedSoundFontPresetEdit'],expectedDevice:structuredClone(device),preset:structuredClone(library?.soundfontPresets?.find(p=>p.bank===bank&&p.program===program)??{bank,program,name:'Unavailable captured imported preset'})};
  }
  async function local(id: string) { const comparison = await compare(id), project = main(), variant = project.variants[id]; return { project, variant, review: { observedProject: project, ...frame(id), comparison } satisfies model.VariantReview }; }
  function captureFunction() { const fn = (model as unknown as Record<string, unknown>).captureVariantImportedSoundFontPresetEditDraft; expect(typeof fn).toBe('function'); return fn as typeof model.captureVariantImportedSoundFontPresetEditDraft; }
  function producerFunction() { const fn = (model as unknown as Record<string, unknown>).variantImportedSoundFontPresetEditRequest; expect(typeof fn).toBe('function'); return fn as typeof model.variantImportedSoundFontPresetEditRequest; }
  async function snapshotBytes() { const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])]; return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))); }
  async function refuse(value: unknown, id: string) {
    const before = structuredClone(main()), branch = await projects.getBranch(id), count = writes.mock.calls.length, calls = journal.appendTransaction.mock.calls.length, prepares = audio.prepareProject.mock.calls.length, bytes = await snapshotBytes();
    expect(await projects.manageHumanVariants(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict' } }); expect(main()).toEqual(before); expect(await projects.getBranch(id)).toEqual(branch);
    expect(writes.mock.calls).toHaveLength(count); expect(journal.appendTransaction.mock.calls).toHaveLength(calls); expect(audio.prepareProject.mock.calls).toHaveLength(prepares); expect(await snapshotBytes()).toEqual(bytes);
  }



  function preserved(before: AIMuseProject, after: AIMuseProject, targetDeviceId: string, preset: SoundFontPresetEditRequest['preset']) {
    for (const key of ['name','lyrics','settings','tracks','trackOrder','automationLanes','clips','takeLanes','compSegments','sends','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables']as const)expect(after[key],key).toEqual(before[key]);
    const original=before.devices[targetDeviceId],device=after.devices[targetDeviceId];expect(device).toEqual({...original,soundfont:{...original.soundfont!,bank:preset.bank,program:preset.program},presetName:preset.name,revision:original.revision+1,updatedAt:nowIso(),updatedBy:HUMAN_ACTOR.id});expect(after.devices).toEqual({...before.devices,[targetDeviceId]:device});
  }


  it('[500 baseline] admits only strict captured imported catalog originals',async()=>{
    const id=await prepared(),value=await request(id);expect(common.HumanVariantRequestSchema.safeParse(value).success).toBe(true);expect(Object.keys(common.HumanVariantRequestSchema.parse(value)).sort()).toEqual(['action','expectedProject','expectedVariant','expectedComparison','expectedImportedSoundFontPresetEdit','expectedDevice','preset'].sort());expect(value.expectedImportedSoundFontPresetEdit.libraries).toEqual([libraryOriginal(),libraryOriginal(peerLibraryId)]);expect(value.expectedImportedSoundFontPresetEdit.libraries.map(a=>a.id)).toEqual([libraryId,peerLibraryId]);
  });
  it('[500 baseline] detaches full asset metadata and each complete referenced imported catalog',async()=>{
    const id=await prepared(),{project,variant,review}=await local(id),captured=captureFunction()(review,project,variant,deviceId),before=structuredClone(captured),first=producerFunction()(captured,project,variant,defaultBank,defaultProgram),second=producerFunction()(captured,project,variant,defaultBank,defaultProgram);
    expect(Object.keys(captured).sort()).toEqual(['review','context','device','library','projectName','variantName'].sort());expect(captured.context.deviceContext).toEqual(review.comparison.variantDeviceBypassEditContext);expect(captured.context).toEqual(review.comparison.variantImportedSoundFontPresetEditContext);expect(captured.library).toEqual(libraryOriginal());expect(captured.context.libraries).toEqual([libraryOriginal(),libraryOriginal(peerLibraryId)]);expect(captured.library.soundfontPresets).toEqual(importedPresets);expect(first).toEqual(await request(id));expect(first).not.toBe(second);expect(first.preset).not.toBe(second.preset);expect(first.expectedDevice).not.toBe(second.expectedDevice);expect(first.expectedImportedSoundFontPresetEdit).not.toBe(second.expectedImportedSoundFontPresetEdit);
    first.expectedImportedSoundFontPresetEdit.libraries[0].name='Caller copy';first.expectedImportedSoundFontPresetEdit.libraries[0].soundfontPresets[0].name='Caller catalog copy';first.expectedDevice.vendor='Caller device copy';first.preset.name='Caller choice copy';expect(captured).toEqual(before);expect(second.expectedImportedSoundFontPresetEdit).toEqual(before.context);review.comparison.variantImportedSoundFontPresetEditContext!.libraries[0].soundfontPresets[0].name='Caller review copy';expect(captured).toEqual(before);expect(libraryOriginal().soundfontPresets).toEqual(importedPresets);
  });
  it('selects one original preset through a HUMAN device update with complete-state Undo Redo',async()=>{
    const id=await prepared(),beforeMain=structuredClone(main()),before=(await projects.getBranch(id))!,bytes=await snapshotBytes(),packet=await request(id);
    const dispatcher=projects as unknown as{applyBranchUnlocked:(variantId:string,transaction:ProjectTransaction,actor:typeof HUMAN_ACTOR,observation:SoundFontPresetEditRequest)=>Promise<unknown>},applied=vi.spyOn(dispatcher,'applyBranchUnlocked');
    vi.advanceTimersByTime(1000);expect(await projects.manageHumanVariants(packet)).toMatchObject({kind:'edit',result:{status:'committed'}});const after=(await projects.getBranch(id))!;preserved(before,after,deviceId,packet.preset);
    expect(applied).toHaveBeenCalledTimes(1);const[appliedId,transaction,actor,observation]=applied.mock.calls[0];expect(appliedId).toBe(id);expect(actor).toEqual(HUMAN_ACTOR);expect(transaction.actor).toEqual(HUMAN_ACTOR);expect(transaction.clientOperationId).toMatch(/^human-variant-imported-soundfont-preset-edit_/);expect(observation).toEqual(packet);
    expect(transaction.operations).toEqual([{kind:'device.update',deviceId,changes:{soundfont:{...before.devices[deviceId].soundfont!,bank:packet.preset.bank,program:packet.preset.program},presetName:packet.preset.name},expectedRevision:before.devices[deviceId].revision,expectedDeviceCreatedAt:before.devices[deviceId].createdAt}]);
    for(const field of['tracks','devices','automationLanes','lyrics','settings']as const)expect(main()[field]).toEqual(beforeMain[field]);for(const[path,sha]of Object.entries(bytes))expect((await snapshotBytes())[path]).toBe(sha);
    const recorded=(p:AIMuseProject)=>Object.fromEntries((['format','schemaVersion','id','name','kind','createdAt','createdBy','lyrics','settings','tracks','trackOrder','devices','automationLanes','clips','takeLanes','compSegments','sends','sidechains','tempoEvents','tempoOrder','timeSignatureEvents','timeSignatureOrder','markers','markerOrder','sections','sectionOrder','assets','provenance','sfxDeliverables']as const).map(key=>[key,p[key]]));
    await projects.undo(projectId);expect(recorded((await projects.getBranch(id))!)).toEqual(recorded(before));await projects.redo(projectId);expect(recorded((await projects.getBranch(id))!)).toEqual(recorded(after));for(const[path,sha]of Object.entries(bytes))expect((await snapshotBytes())[path]).toBe(sha);
  });
  it.each([[0,0],[0,127],[120,0],[128,0],[128,127]])('selects available bank %i program %i with its exact catalog name',async(bank,program)=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,packet=await request(id,deviceId,bank,program);expect(await projects.manageHumanVariants(packet)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,deviceId,packet.preset);
  });
  it.each(['audio','aux','master']as const)('selects one captured preset on %s owner without moving the device',async kind=>{
    const targetDeviceId=createId('device');changeStoredMain(p=>{let owner=kind==='master'?p.tracks[masterId]:Object.values(p.tracks).find(t=>t.kind==='audio'&&t.parentId)!;if(kind==='aux'){owner=createTrack('aux','Recorded aux owner','');owner.routing.outputTrackId=masterId;p.tracks[owner.id]=owner;p.trackOrder.push(owner.id);}p.devices[targetDeviceId]={...structuredClone(p.devices[deviceId]),id:targetDeviceId,trackId:owner.id};owner.deviceIds.push(targetDeviceId);});
    const id=await prepared(),before=(await projects.getBranch(id))!,packet=await request(id,targetDeviceId);expect(await projects.manageHumanVariants(packet)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,targetDeviceId,packet.preset);
  });
  it('retains an unavailable recorded preset until an explicit available selection',async()=>{
    changeStoredMain(p=>{p.devices[deviceId].soundfont!.bank=128;p.devices[deviceId].soundfont!.program=126;});const id=await prepared(),{project,variant,review}=await local(id),captured=captureFunction()(review,project,variant,deviceId);expect(captured.device.soundfont).toEqual({source:'asset',assetId:libraryId,bank:128,program:126});const before=(await projects.getBranch(id))!,packet=producerFunction()(captured,project,variant,defaultBank,defaultProgram);expect(await projects.manageHumanVariants(packet)).toMatchObject({kind:'edit',result:{status:'committed'}});preserved(before,(await projects.getBranch(id))!,deviceId,packet.preset);
  });
  it('refuses a fully unchanged preset and preserves capture and every byte',async()=>{
    changeStoredMain(p=>{p.devices[deviceId].presetName=libraryOriginal().soundfontPresets!.find(x=>x.bank===0&&x.program===0)!.name;});const id=await prepared(),{project,variant,review}=await local(id),captured=captureFunction()(review,project,variant,deviceId),before=structuredClone(captured);expect(()=>producerFunction()(captured,project,variant,0,0)).toThrow();expect(captured).toEqual(before);await refuse(await request(id,deviceId,0,0),id);
  });


  it.each(['library name','library digest','library path','library creator','library revision','catalog name','catalog order','missing preset','library order']as const)('refuses forged %s before any update',async mode=>{
    const id=await prepared(),value=await request(id),library=value.expectedImportedSoundFontPresetEdit.libraries[0];if(mode==='library name')library.name+=' forged';else if(mode==='library digest')library.sha256='a'.repeat(64);else if(mode==='library path')library.externalPath+=' forged';else if(mode==='library creator')library.createdBy+=' forged';else if(mode==='library revision')library.revision++;else if(mode==='catalog name')library.soundfontPresets[0].name+=' forged';else if(mode==='catalog order')library.soundfontPresets.reverse();else if(mode==='missing preset')library.soundfontPresets.pop();else value.expectedImportedSoundFontPresetEdit.libraries.reverse();await refuse(value,id);
  });
  it('refuses a caller preset name for an existing imported pair',async()=>{
    const id=await prepared(),value=await request(id);value.preset.name='Forged imported preset';await refuse(value,id);
  });
  it('refuses a preset name from a different captured imported library',async()=>{
    const id=await prepared(),value=await request(id);value.preset=structuredClone(value.expectedImportedSoundFontPresetEdit.libraries[1].soundfontPresets.find(p=>p.bank===defaultBank&&p.program===defaultProgram)!);await refuse(value,id);
  });
  it('refuses an unavailable valid imported pair without substitution',async()=>{
    const id=await prepared(),{project,variant,review}=await local(id),captured=captureFunction()(review,project,variant,deviceId);expect(()=>producerFunction()(captured,project,variant,128,126)).toThrow();await refuse(await request(id,deviceId,128,126),id);
  });
  it.each([[-1,0],[129,0],[0,-1],[0,128],[.5,0],[0,.5]])('refuses invalid imported bank %j program %j',async(bank,program)=>{
    const id=await prepared(),{project,variant,review}=await local(id),captured=captureFunction()(review,project,variant,deviceId);expect(()=>producerFunction()(captured,project,variant,bank,program)).toThrow();await refuse(await request(id,deviceId,bank,program),id);
  });
  it('rejects every undeclared request key before effects', async () => {
    const id = await prepared();
    const packet = withRejectedKeys(await request(id), {
      actor: 'Caller authority', operations: [{kind:'project.rename',name:'Caller raw edit'}],
      soundfont: 'Caller authority', presetName: 'Caller authority',
    });
    await refuse(packet, id);
  });
  it.each(['context','device','library','project name','variant name']as const)('producer refuses changed captured imported %s',async mode=>{
    const id=await prepared(),{project,variant,review}=await local(id),captured=captureFunction()(review,project,variant,deviceId),before=structuredClone(review);if(mode==='context')captured.context.libraries[0].soundfontPresets[0].name+=' drift';else if(mode==='device')captured.device.vendor+=' drift';else if(mode==='library')captured.library.externalPath+=' drift';else if(mode==='project name')captured.projectName+=' drift';else captured.variantName+=' drift';expect(()=>producerFunction()(captured,project,variant,defaultBank,defaultProgram)).toThrow();expect(review).toEqual(before);
  });
  it.each(['bundled','wrong kind','plugin']as const)('refuses a recorded %s target without library switching',async mode=>{
    changeStoredMain(p=>{const d=p.devices[deviceId];if(mode==='bundled')d.soundfont={source:BUNDLED_SOUNDFONT.id,bank:0,program:0};else if(mode==='wrong kind'){d.builtinKind='utility';delete d.soundfont;}else{d.format='vst3';delete d.builtinKind;delete d.soundfont;d.pluginId='Recorded plugin';}});const id=await prepared(),{project,variant,review}=await local(id);expect(()=>captureFunction()(review,project,variant,deviceId)).toThrow();await refuse(await request(id),id);
  });
  it.each(['missing library','wrong asset kind','missing catalog','duplicate pair']as const)('comparison refuses %s without manufacturing imported originals',async mode=>{
    const id=await prepared(),packet=await request(id),branch=privateBranch(id).current,library=branch.assets[libraryId];if(mode==='missing library')delete branch.assets[libraryId];else if(mode==='wrong asset kind'){library.kind='plugin-state';delete library.soundfontPresets;}else if(mode==='missing catalog')delete library.soundfontPresets;else library.soundfontPresets!.push(structuredClone(library.soundfontPresets![0]));const{project,variant,review}=await local(id);expect(review.comparison.variantImportedSoundFontPresetEditContext).toBeUndefined();expect(()=>captureFunction()(review,project,variant,deviceId)).toThrow();await refuse(packet,id);
  });

  it.each(['library name','digest','path','byte size','actor','revision','catalog name','catalog order','peer library']as const)('refuses same-frame imported %s drift before preparation',async mode=>{
    const id=await prepared(),value=await request(id),branch=privateBranch(id).current,library=branch.assets[libraryId];if(mode==='library name')library.name+=' drift';else if(mode==='digest')library.sha256='b'.repeat(64);else if(mode==='path')library.externalPath+=' drift';else if(mode==='byte size')library.byteLength++;else if(mode==='actor')library.updatedBy+=' drift';else if(mode==='revision')library.revision++;else if(mode==='catalog name')library.soundfontPresets![1].name+=' drift';else if(mode==='catalog order')library.soundfontPresets!.reverse();else branch.assets[peerLibraryId].name+=' drift';await refuse(value,id);
  });

  it.each(['preset settings','saved preset name','parameter','owner order','peer device','Main','linked state metadata']as const)('refuses same-frame %s drift before preparation',async mode=>{
    const id=await prepared(),value=await request(id),branch=privateBranch(id),device=branch.current.devices[deviceId];if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' drift';});else if(mode==='preset settings')device.soundfont!.bank=1;else if(mode==='saved preset name')device.presetName+=' drift';else if(mode==='parameter')device.parameters.gain.name+=' drift';else if(mode==='owner order')branch.current.tracks[ownerId].deviceIds.reverse();else if(mode==='peer device')Object.values(branch.current.devices).find(d=>d.id!==deviceId)!.name+=' drift';else branch.current.assets[device.stateAssetId!].sha256='a'.repeat(64);await refuse(value,id);
  });
  it.each(['device','Main','library']as const)('rechecks queued %s state before dispatch',async mode=>{
    const id=await prepared(),value=await request(id),gate=projects as unknown as{mutateProject:<T>(key:string,action:()=>Promise<T>)=>Promise<T>};let release!:()=>void,entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),held=gate.mutateProject('branch:'+id,async()=>{entered();await new Promise<void>(resolve=>{release=resolve;});});await started;
    const pending=projects.manageHumanVariants(value);if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' queued drift';});else if(mode==='library')privateBranch(id).current.assets[libraryId].soundfontPresets![1].name+=' queued drift';else privateBranch(id).current.devices[deviceId].presetName+=' queued drift';const before=await projects.getBranch(id),calls=journal.appendTransaction.mock.calls.length,count=writes.mock.calls.length,prepares=audio.prepareProject.mock.calls.length,bytes=await snapshotBytes();release();await held;expect(await pending).toMatchObject({kind:'edit',result:{status:'conflict'}});expect(await projects.getBranch(id)).toEqual(before);expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(writes.mock.calls).toHaveLength(count);expect(audio.prepareProject.mock.calls).toHaveLength(prepares);expect(await snapshotBytes()).toEqual(bytes);
  });
  it.each(['device','Main','library']as const)('aborts prepared candidate after late %s drift',async mode=>{
    const id=await prepared(),value=await request(id),writesBefore=writes.mock.calls.length,calls=journal.appendTransaction.mock.calls.length,beforeMain=structuredClone(main()),beforeBranch=(await projects.getBranch(id))!,bytesBefore=await snapshotBytes();let expectedBranch=beforeBranch;
    audio.prepareProject.mockImplementationOnce(async()=>{if(mode==='Main')changeStoredMain(p=>{p.lyrics+=' late drift';});else{const entry=privateBranch(id),next=structuredClone(entry.current);if(mode==='library')next.assets[libraryId].sha256='b'.repeat(64);else next.devices[deviceId].presetName+=' late drift';entry.current=next;expectedBranch=structuredClone(next);}});
    expect(await projects.manageHumanVariants(value)).toMatchObject({
      kind: 'edit', result: { status: 'conflict', message: expect.stringContaining('before editing the imported SoundFont preset.') },
    });
    expect(journal.appendTransaction.mock.calls).toHaveLength(calls);expect(writes.mock.calls).toHaveLength(writesBefore+1);expect(audio.abortPreparedProject).toHaveBeenCalledTimes(1);expect(writes.mock.calls[writesBefore][0]).toContain(join(root,'checkpoints'));const bytesAfter=await snapshotBytes();for(const[path,sha]of Object.entries(bytesBefore))expect(bytesAfter[path]).toBe(sha);
    expect(main().variants).toEqual(beforeMain.variants);expect(main().assets).toEqual(beforeMain.assets);expect(main().tracks).toEqual(beforeMain.tracks);expect(main().devices).toEqual(beforeMain.devices);const after=(await projects.getBranch(id))!;for(const field of['devices','assets','tracks','automationLanes','clips','lyrics']as const)expect(after[field]).toEqual(expectedBranch[field]);expect(after.devices[deviceId].soundfont).toEqual(beforeBranch.devices[deviceId].soundfont);
  });
  it('serializes duplicate captured presets so exactly one update commits',async()=>{
    const id=await prepared(),before=(await projects.getBranch(id))!,value=await request(id),results=await Promise.all([projects.manageHumanVariants(value),projects.manageHumanVariants(structuredClone(value))]);expect(results.map(r=>r.kind==='edit'?r.result.status:r.kind).sort()).toEqual(['committed','conflict']);preserved(before,(await projects.getBranch(id))!,deviceId,value.preset);
  });
});
