import { recordVariantSubjects } from '../fixtures/variant-subjects';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createId, createProject, createTrack, HUMAN_ACTOR, nowIso, type AIMuseProject } from '@aimuse/core';
import * as common from '../../src/common/human-variants';
import type { HumanVariantComparison, HumanVariantSamplerSourceContext } from '../../src/common/human-variants';
import { ProjectService } from '../../src/main/project-service';
import * as persistence from '../../src/main/persistence';
import * as model from '../../src/renderer/variant-dialog-model';

describe('complete captured branch Sampler WAV source descriptors', () => {
  let root: string, evidenceRoot: string | undefined, serial = 0, projectId: string, sourceFile: string, masterId: string, laneId: string, deviceLaneId: string, deviceId: string, targetId: string, devicePointId: string, routeId: string, peerRouteId: string;
  let projects: ProjectService;
  let state: { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string };
  let audio: { start: ReturnType<typeof vi.fn>; prepareProject: ReturnType<typeof vi.fn>; commitPreparedProject: ReturnType<typeof vi.fn>; abortPreparedProject: ReturnType<typeof vi.fn> };
  let journal: { appendTransaction: ReturnType<typeof vi.fn>; appendSnapshot: ReturnType<typeof vi.fn> };
  let writes: MockInstance<typeof persistence.atomicWriteFile>;
  const labels: { index: number; title: string; root: string }[] = [];
  const entity = (id: string) => ({ id, revision: 0, createdAt: nowIso(), updatedAt: nowIso(), createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-11T01:00:00.000Z'));
    evidenceRoot = process.env.AIMUSE_VARIANT_SAMPLER_SOURCE_CONTEXT_EVIDENCE_DIR;
    root = evidenceRoot ? join(evidenceRoot, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-variant-sampler-source-context-')); await mkdir(root, { recursive: true });
    const engine = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }),
      prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); audio = engine;
    journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) };
    projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(root, 'checkpoints'), audio: engine, journal, trace: { append: vi.fn(async () => undefined) } } as unknown as ConstructorParameters<typeof ProjectService>[0]); state = projects as unknown as typeof state;
    const project = createProject('song'); project.name = 'Main originals stay'; project.lyrics = 'Literal lyrics &🙂 stay.\n';
    const master = Object.values(project.tracks).find(track => track.kind === 'master')!, owner = Object.values(project.tracks).find(track => track.kind === 'instrument')!;
    masterId = master.id; master.name = ' Master <img src=x> &🙂 \n'; owner.name = ' Owner original &🙂 \n';
    const folder = createTrack('folder', 'Nested folder', ''), child = createTrack('audio', 'Nested audio', '');
    child.parentId = folder.id; child.routing.outputTrackId = master.id; folder.childTrackIds = [child.id]; project.tracks[folder.id] = folder; project.tracks[child.id] = child; project.trackOrder.push(folder.id);
    deviceId = createId('device'); project.devices[deviceId] = { ...entity(deviceId), trackId: owner.id, format: 'builtin', builtinKind: 'utility', name: 'Stored target <img src=x> &🙂', bypassed: false, degraded: false, latencySamples: 0,
      parameters: { gain: { id: 'gain', name: 'Recorded gain &🙂', value: -2, defaultValue: 0, min: -120, max: 24, unit: 'dB', automatable: true },
        revision: { id: 'revision', name: 'Recorded dictionary key', value: 2, defaultValue: 1, min: 0, max: 4, automatable: true } } }; owner.deviceIds.push(deviceId);
    const peerDeviceId = createId('device'); project.devices[peerDeviceId] = { ...structuredClone(project.devices[deviceId]), id: peerDeviceId, name: 'Retained peer device' }; owner.deviceIds.unshift(peerDeviceId);
    targetId = createId('point'); const firstId = createId('point'), lastId = createId('point');
    const original = { ...entity(targetId), revision: 2, createdBy: 'original-point-creator', updatedBy: 'original-point-editor', tick: 360, value: -2.123456789012345, curve: 'bezier' as const, tension: 0.25 };
    laneId = createId('lane'); project.automationLanes[laneId] = { ...entity(laneId), revision: 4, trackId: owner.id, target: { kind: 'track', parameter: 'gainDb' }, armed: true, visible: false,
      points: { [firstId]: { ...original, id: firstId, tick: 120, createdBy: 'peer-before', revision: 1 }, [targetId]: original, [lastId]: { ...original, id: lastId, tick: 720, createdBy: 'peer-after', revision: 3 } }, pointOrder: [firstId, targetId, lastId] };
    deviceLaneId = createId('lane'); devicePointId = createId('point'); project.automationLanes[deviceLaneId] = { ...entity(deviceLaneId), trackId: owner.id, target: { kind: 'device', deviceId, parameterId: 'gain' }, armed: false, visible: true, bypassed: false,
      points: { [devicePointId]: { ...original, id: devicePointId } }, pointOrder: [devicePointId] };
    owner.automationLaneIds = [deviceLaneId, laneId];
    const nestedLaneId = createId('lane'), nestedPointId = createId('point'); project.automationLanes[nestedLaneId] = { ...entity(nestedLaneId), trackId: child.id, target: { kind: 'track', parameter: 'pan' }, armed: false, visible: true,
      points: { [nestedPointId]: { ...entity(nestedPointId), tick: 0, value: 0.1234567890123456, curve: 'hold' } }, pointOrder: [nestedPointId] }; child.automationLaneIds = [nestedLaneId];
    routeId = createId('sidechain'); peerRouteId = createId('sidechain');
    project.sidechains[routeId] = { ...entity(routeId), revision: 3, createdBy: 'recorded-route-creator', updatedBy: 'recorded-route-editor', sourceTrackId: child.id, destinationDeviceId: deviceId, busIndex: 1, enabled: false };
    project.sidechains[peerRouteId] = { ...entity(peerRouteId), sourceTrackId: master.id, destinationDeviceId: peerDeviceId, busIndex: 0, enabled: true };
    sourceFile = join(root, 'retained-input.bin'); await writeFile(sourceFile, Buffer.from('Retained input bytes remain exact.'));
    const stateBytes = await readFile(sourceFile), stateAssetId = createId('asset'); project.assets[stateAssetId] = { ...entity(stateAssetId), kind: 'plugin-state', name: 'Recorded state bytes', mimeType: 'application/octet-stream', sha256: createHash('sha256').update(stateBytes).digest('hex'), byteLength: stateBytes.length, storage: 'linked', externalPath: sourceFile };
    project.devices[deviceId].stateAssetId = stateAssetId; project.devices[deviceId].presetName = 'Literal saved preset <img src=x>'; project.devices[deviceId].vendor = 'Recorded vendor'; project.devices[deviceId].latencySamples = 32;
    const baseAssetId = createId('asset'), zoneAssetId = createId('asset');
    for (const [id, name] of [[baseAssetId, 'Recorded base sample reference'], [zoneAssetId, 'Recorded zone sample reference']]) project.assets[id] = { ...project.assets[stateAssetId], id, kind: 'audio', name, mimeType: 'audio/wav', sampleRate: 48000, channels: 2, durationSamples: 4096 };
    project.devices[deviceId].builtinKind = 'sampler';
    project.devices[deviceId].sampler = { assetId: baseAssetId, rootNote: 61, sourceStartSample: 13, sourceDurationSamples: 2048, loopEnabled: true, reverse: true, loopCrossfadeSamples: 9,
      keyZones: [{ assetId: zoneAssetId, name: 'Literal <img src=x> zone', rootNote: 60, lowerKey: 50, upperKey: 70, lowerVelocity: .2, upperVelocity: .8, gainDb: .5, tuneSemitones: .5,
        envelope: { attackSeconds: .01, releaseSeconds: .2, decaySeconds: .1, sustainLevel: .6 }, sourceStartSample: 17, sourceDurationSamples: 100, loopEnabled: false, reverse: false, loopCrossfadeSamples: 5 }] };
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

  function changeBranch(id: string, change: (project: AIMuseProject) => void) {
    const branch = privateBranch(id), graph = structuredClone(branch.current); change(graph); branch.current = graph;
  }
  function sourceOriginal(asset: AIMuseProject['assets'][string]) {
    const { revision, kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples } = asset;
    return { assetId: asset.id, name: asset.name, mimeType: asset.mimeType,
      reference: { revision, kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples } };
  }
  function build(project = main()): HumanVariantSamplerSourceContext | undefined {
    const fn = common.buildHumanVariantSamplerSourceContext; expect(typeof fn).toBe('function'); return fn(project);
  }
  function schema() {
    const value = common.HumanVariantSamplerSourceContextSchema; expect(value).toBeDefined(); return value;
  }
  function expected(project: AIMuseProject) {
    const context = common.buildHumanVariantDeviceBypassEditContext(project)!;
    const ids = [...new Set(context.devices.flatMap(device => device.format === 'builtin' && device.builtinKind === 'sampler' && device.sampler
      ? [device.sampler.assetId, ...(device.sampler.keyZones ?? []).map(zone => zone.assetId)] : []))];
    return { deviceContext: context, sources: ids.map(id => sourceOriginal(project.assets[id])) };
  }
  function effects() { return { writes: writes.mock.calls.length, transactions: journal.appendTransaction.mock.calls.length,
    snapshots: journal.appendSnapshot.mock.calls.length, prepares: audio.prepareProject.mock.calls.length, commits: audio.commitPreparedProject.mock.calls.length, aborts: audio.abortPreparedProject.mock.calls.length }; }
  async function snapshotBytes() {
    const paths = [...new Set([sourceFile, ...writes.mock.calls.map(call => call[0])])];
    return Object.fromEntries(await Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')])));
  }

  it('[451 baseline] builds complete detached recorded source descriptors and owner context', () => {
    const project = main(), before = structuredClone(project), captured = build()!;
    expect(captured).toEqual(expected(project)); expect(schema().safeParse(captured).success).toBe(true);
    expect(Object.keys(captured).sort()).toEqual(['deviceContext', 'sources']);
    for (const source of captured.sources) {
      expect(Object.keys(source).sort()).toEqual(['assetId', 'name', 'mimeType', 'reference'].sort());
      expect(Object.keys(source.reference).sort()).toEqual(['revision','kind','createdAt','createdBy','sha256','byteLength','sampleRate','channels','durationSamples'].sort());
      expect(Object.hasOwn(source, 'externalPath')).toBe(false);
    }
    captured.sources[0].name = 'Local changed name'; captured.sources[0].reference.durationSamples++;
    captured.deviceContext.devices[0].parameters.gain.name = 'Local descriptor'; captured.deviceContext.trackOrder.reverse();
    expect(project).toEqual(before); expect(build()).toEqual(expected(project));
  });
  it('[451 baseline] returns branch source descriptors through the guarded human comparison without effects', async () => {
    const id = await prepared();
    changeBranch(id, project => { const assetId = project.devices[deviceId].sampler!.keyZones![0].assetId; project.assets[assetId].name = 'Branch exact source <img src=x> &🙂\n'; project.assets[assetId].durationSamples = 8192; });
    const originalMain = structuredClone(main()), originalBranch = await projects.getBranch(id), before = effects(), bytes = await snapshotBytes();
    const comparison = await compare(id); expect(comparison.variantSamplerSourceContext).toEqual(expected(privateBranch(id).current));
    expect(comparison.variantDeviceBypassEditContext).toEqual(expected(privateBranch(id).current).deviceContext);
    expect(comparison.variantSamplerSourceContext!.sources[1].reference.durationSamples).toBe(8192);
    expect(main()).toEqual(originalMain); expect(await projects.getBranch(id)).toEqual(originalBranch); expect(effects()).toEqual(before); expect(await snapshotBytes()).toEqual(bytes);
    comparison.variantSamplerSourceContext!.sources[1].reference.durationSamples = 1;
    comparison.variantSamplerSourceContext!.deviceContext.devices[0].name = 'Local edit only';
    expect((await compare(id)).variantSamplerSourceContext).toEqual(expected(privateBranch(id).current));
    expect(main()).toEqual(originalMain); expect(effects()).toEqual(before);
  });
  for (const mode of ['no Sampler','unconfigured','absent zones','empty zones','shared source'] as const) it('preserves a complete source set with '+mode, () => {
    changeStoredMain(project => { const device = project.devices[deviceId]; if (mode==='no Sampler') { device.builtinKind='utility'; delete device.sampler; }
      else if (mode==='unconfigured') delete device.sampler; else if (mode==='absent zones') delete device.sampler!.keyZones;
      else if (mode==='empty zones') device.sampler!.keyZones=[]; else device.sampler!.keyZones![0].assetId=device.sampler!.assetId; });
    const captured=build()!; expect(captured).toEqual(expected(main())); expect(captured.sources).toHaveLength(mode==='no Sampler'||mode==='unconfigured'?0:1);
  });
  for (const kind of ['audio','audition'] as const) for (const mimeType of ['audio/wav','audio/x-wav','AuDiO/WaVe']) it('retains exact '+kind+' '+mimeType+' source descriptors', () => {
    changeStoredMain(project => { const asset=project.assets[project.devices[deviceId].sampler!.keyZones![0].assetId]; asset.kind=kind; asset.mimeType=mimeType; });
    const captured=build()!; expect(captured).toEqual(expected(main())); expect(captured.sources[1].reference.kind).toBe(kind); expect(captured.sources[1].mimeType).toBe(mimeType);
  });
  it('deduplicates complete shared base and sixteen zone references across recorded Samplers', () => {
    changeStoredMain(project => { const device=project.devices[deviceId], sampler=device.sampler!, zone=sampler.keyZones![0];
      sampler.keyZones=Array.from({length:16},(_,index)=>({...structuredClone(zone),rootNote:64+index,lowerKey:64+index,upperKey:64+index}));
      const peer=structuredClone(device); peer.id=createId('device'); project.devices[peer.id]=peer; project.tracks[peer.trackId].deviceIds.push(peer.id); });
    const captured=build()!; expect(captured).toEqual(expected(main())); expect(captured.sources).toHaveLength(2);
    expect(captured.deviceContext.devices.filter(row=>row.builtinKind==='sampler')).toHaveLength(2);
  });
  it('captures all sixteen distinct zone sources after the base in recorded reference order', () => {
    changeStoredMain(project => { const sampler=project.devices[deviceId].sampler!, zone=sampler.keyZones![0], asset=project.assets[zone.assetId];
      sampler.keyZones=Array.from({length:16},(_,index)=>{ const id=createId('asset'); project.assets[id]={...structuredClone(asset),id,name:'Source '+index,revision:index}; return {...structuredClone(zone),assetId:id,rootNote:64+index,lowerKey:64+index,upperKey:64+index}; }); });
    const captured=build()!; expect(captured).toEqual(expected(main())); expect(captured.sources).toHaveLength(17); expect(captured.sources.slice(1).map(row=>row.name)).toEqual(Array.from({length:16},(_,index)=>'Source '+index));
  });
  it('preserves full-range absence and every recorded Sampler field independently of source descriptors', () => {
    changeStoredMain(project => { const sampler=project.devices[deviceId].sampler!,zone=sampler.keyZones![0]; delete zone.sourceStartSample; delete zone.sourceDurationSamples; delete zone.loopEnabled; delete zone.reverse; delete zone.loopCrossfadeSamples; delete zone.envelope; delete sampler.sourceStartSample; delete sampler.sourceDurationSamples; delete sampler.loopCrossfadeSamples; });
    const project=main(), before=structuredClone(project), captured=build()!; expect(captured).toEqual(expected(project));
    const zone=captured.deviceContext.devices.find(row=>row.id===deviceId)!.sampler!.keyZones![0];
    for (const key of ['sourceStartSample','sourceDurationSamples','loopEnabled','reverse','loopCrossfadeSamples','envelope']) expect(Object.hasOwn(zone,key)).toBe(false);
    expect(project).toEqual(before); expect(captured.sources[1].reference.durationSamples).toBe(4096);
  });

  const badMetadata: [string, (asset: AIMuseProject['assets'][string]) => void][] = [
    ...(['revision','kind','createdAt','createdBy','sha256','byteLength','sampleRate','channels','durationSamples'] as const).map(key =>
      ['missing '+key, (asset: AIMuseProject['assets'][string]) => { delete (asset as Partial<AIMuseProject['assets'][string]>)[key]; }] as [string,(asset:AIMuseProject['assets'][string])=>void]),
    ['invalid source kind', asset=>{asset.kind='plugin-state';}], ['invalid WAV MIME',asset=>{asset.mimeType='audio/mpeg';}],
    ['negative revision',asset=>{asset.revision=-1;}], ['unsafe revision',asset=>{asset.revision=Number.MAX_SAFE_INTEGER+1;}],
    ['invalid creator',asset=>{asset.createdBy='';}], ['invalid creation',asset=>{asset.createdAt='bad-date';}],
    ['invalid hash',asset=>{asset.sha256='bad';}], ['unsafe bytes',asset=>{asset.byteLength=Number.MAX_SAFE_INTEGER+1;}], ['negative bytes',asset=>{asset.byteLength=-1;}],
    ['zero sample rate',asset=>{asset.sampleRate=0;}], ['fractional sample rate',asset=>{asset.sampleRate=48000.5;}], ['unsafe sample rate',asset=>{asset.sampleRate=Number.MAX_SAFE_INTEGER+1;}],
    ['zero channels',asset=>{asset.channels=0;}], ['fractional channels',asset=>{asset.channels=1.5;}], ['too many channels',asset=>{asset.channels=65;}],
    ['zero frames',asset=>{asset.durationSamples=0;}], ['negative frames',asset=>{asset.durationSamples=-1;}], ['fractional frames',asset=>{asset.durationSamples=4096.5;}],
    ['nonfinite frames',asset=>{asset.durationSamples=Infinity;}], ['unsafe frames',asset=>{asset.durationSamples=Number.MAX_SAFE_INTEGER+1;}],
  ];
  for(const subject of ['base','zone'] as const) for(const [name,change] of badMetadata) it('omits the complete context for '+subject+' '+name,()=>{
    const project=structuredClone(main()), sampler=project.devices[deviceId].sampler!, id=subject==='base'?sampler.assetId:sampler.keyZones![0].assetId;
    change(project.assets[id]); const before=structuredClone(project); expect(build(project)).toBeUndefined(); expect(project).toEqual(before);
  });
  for(const subject of ['base','zone'] as const) for(const mode of ['missing record','record identity mismatch','inherited record'] as const) it('refuses '+subject+' '+mode+' without partial or fallback sources',()=>{
    const project=structuredClone(main()), sampler=project.devices[deviceId].sampler!, id=subject==='base'?sampler.assetId:sampler.keyZones![0].assetId;
    if(mode==='record identity mismatch')project.assets[id].id='other-recorded-asset';else {const asset=project.assets[id];delete project.assets[id];if(mode==='inherited record')Object.setPrototypeOf(project.assets,{[id]:asset});}
    expect(build(project)).toBeUndefined(); expect(project.devices[deviceId].sampler).toEqual(main().devices[deviceId].sampler);
  });
  for(const mode of ['device map identity','parameter key identity','owner membership','owner identity','root order','master membership','device creation'] as const) it('refuses incomplete '+mode+' before supplying source originals',()=>{
    const project=structuredClone(main()),device=project.devices[deviceId],owner=project.tracks[device.trackId];
    if(mode==='device map identity')device.id='other-device';else if(mode==='parameter key identity')device.parameters.gain.id='other-key';
    else if(mode==='owner membership')owner.deviceIds=owner.deviceIds.filter(id=>id!==device.id);else if(mode==='owner identity')owner.id='other-owner';
    else if(mode==='root order')project.trackOrder.push(project.trackOrder[0]);else if(mode==='master membership')delete project.tracks[masterId];else delete (device as Partial<typeof device>).createdAt;
    expect(build(project)).toBeUndefined();
  });
  for(const mode of ['extra context key','extra source key','extra reference key','duplicate source','omitted source','source order','unreferenced source','incomplete source reference'] as const) it('rejects a malformed captured '+mode,()=>{
    const captured=structuredClone(expected(main())) as unknown as Record<string,unknown>,sources=captured.sources as Record<string,unknown>[];
    if(mode==='extra context key')captured.effects=[];else if(mode==='extra source key')sources[0].externalPath=sourceFile;else if(mode==='extra reference key')(sources[0].reference as Record<string,unknown>).unknown=true;
    else if(mode==='duplicate source')sources.push(structuredClone(sources[0]));else if(mode==='omitted source')sources.pop();else if(mode==='source order')sources.reverse();
    else if(mode==='unreferenced source')sources.push({...structuredClone(sources[0]),assetId:'unreferenced-asset'});else delete (sources[0].reference as Record<string,unknown>).durationSamples;
    expect(schema().safeParse(captured).success).toBe(false);
  });
  it('captures safe descriptor boundaries without claiming a decoded sample or altering stored values',()=>{
    const project=structuredClone(main()),asset=project.assets[project.devices[deviceId].sampler!.keyZones![0].assetId];
    asset.durationSamples=Number.MAX_SAFE_INTEGER;asset.sampleRate=1;asset.channels=64;asset.byteLength=Number.MAX_SAFE_INTEGER;asset.revision=Number.MAX_SAFE_INTEGER;
    const before=structuredClone(project);expect(build(project)).toEqual(expected(project));expect(project).toEqual(before);
  });
  it('ignores unreferenced catalogue rows while preserving every required source exactly',()=>{
    const project=structuredClone(main()),id=createId('asset');project.assets[id]={...structuredClone(Object.values(project.assets)[0]),id,name:'Unreferenced row',sha256:'bad',channels:0};
    expect(build(project)).toEqual(expected(project));expect(build(project)!.sources.some(row=>row.assetId===id)).toBe(false);
  });
  for(const field of ['sampleRate','channels','durationSamples'] as const) it('preserves legacy device comparison when '+field+' metadata is absent',async()=>{
    const id=await prepared();changeBranch(id,project=>{delete project.assets[project.devices[deviceId].sampler!.keyZones![0].assetId][field];});
    const before=effects(),comparison=await compare(id);expect(comparison.variantSamplerSourceContext).toBeUndefined();
    expect(comparison.variantDeviceBypassEditContext).toEqual(common.buildHumanVariantDeviceBypassEditContext(privateBranch(id).current));expect(effects()).toEqual(before);
  });
  for(const subject of ['Main','current','base'] as const) for(const field of ['name','durationSamples','externalPath'] as const) it('refuses late '+subject+' source '+field+' drift under the existing final comparison guard',async()=>{
    const id=await prepared(),before=effects(),original=projects.compareBranch.bind(projects);
    const spy=vi.spyOn(projects,'compareBranch').mockImplementationOnce(async(...args)=>{
      const comparison=await original(...args);const project=subject==='Main'?structuredClone(main()):structuredClone(subject==='current'?privateBranch(id).current:privateBranch(id).base);
      const asset=project.assets[project.devices[deviceId].sampler!.keyZones![0].assetId];
      if(field==='name')asset.name+=' changed';else if(field==='durationSamples')asset.durationSamples!++;else asset.externalPath=sourceFile+'.other';
      if(subject==='Main')state.projects.set(projectId,project);else privateBranch(id)[subject==='current'?'current':'base']=project;
      return comparison;
    });
    expect(await projects.manageHumanVariants({ action: 'compare', ...frame(id) })).toMatchObject({ kind: 'edit', result: { status: 'conflict', message: 'Variant comparison changed. Compare the current variant again.', conflict: { retryable: false } } });expect(effects()).toEqual(before);spy.mockRestore();
  });
  it('leaves legacy comparison responses without the optional source context representable',()=>{
    const legacy={variantId:'legacy',comparisonCapture:{} as HumanVariantComparison['comparisonCapture'],changes:{},rootChanges:{} as HumanVariantComparison['rootChanges'],conflicts:[]} satisfies HumanVariantComparison;
    expect(Object.hasOwn(legacy,'variantSamplerSourceContext')).toBe(false);
  });
});
