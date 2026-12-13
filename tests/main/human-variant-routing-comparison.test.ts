import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, createTrack, entityBase, HUMAN_ACTOR, nowIso, type AIMuseProject, type Device, type Send, type SidechainRoute, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { HumanVariantComparisonSummarySchema, type HumanVariantComparison } from '../../src/common/human-variants';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

type Map = 'sends' | 'sidechains';
type Values = ({ kind: 'send' } & Pick<Send, 'sourceTrackId' | 'destinationTrackId' | 'gainDb' | 'preFader' | 'enabled'>) | ({ kind: 'sidechain' } & Pick<SidechainRoute, 'sourceTrackId' | 'destinationDeviceId' | 'busIndex' | 'enabled'>);
type Row = { map: Map; routingId: string; branchChange: 'unchanged' | 'added' | 'removed' | 'changed'; mainChange: 'unchanged' | 'added' | 'removed' | 'changed'; conflict: boolean; values: { base: Values | null; main: Values | null; variant: Values | null } };
type Comparison = HumanVariantComparison & { routingChanges?: Row[] };
const maps = ['sends', 'sidechains'] as const;
const sendFields = ['sourceTrackId', 'destinationTrackId', 'gainDb', 'preFader', 'enabled'] as const;
const sidechainFields = ['sourceTrackId', 'destinationDeviceId', 'busIndex', 'enabled'] as const;
const modes = ['branch-only', 'main-only', 'converged', 'different'] as const;
const fieldCases = [...sendFields.map(field => ['sends', field] as const), ...sidechainFields.map(field => ['sidechains', field] as const)].flatMap(([map, field]) => modes.map(mode => [map, field, mode] as const));
const presenceCases = maps.flatMap(map => (['branch-only', 'main-only'] as const).flatMap(mode => (['added', 'removed'] as const).map(change => [map, mode, change] as const)));

describe('human comparison captures complete detached send and sidechain values', () => {
  let root: string; let audio: AudioEngineController; let journal: RecoveryJournal; let projects: ProjectService; let projectId: string;
  let sourceIds: [string, string, string]; let destinationIds: [string, string, string]; let deviceIds: [string, string, string]; let routingIds: Record<Map, string>;
  const evidenceRoot = process.env.AIMUSE_VARIANT_ROUTING_EVIDENCE_DIR;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-06T01:00:00.000Z'));
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true }); root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'variant-routing-'));
    audio = new AudioEngineController(); vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native start and device use are outside this source fixture.'));
    journal = new RecoveryJournal(join(root, 'recovery')); projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!;
    const sources = [0, 1, 2].map(i => newTrack('audio', `Source ${i}`)); const destinations = [0, 1, 2].map(i => newTrack('aux', `Destination ${i}`));
    sourceIds = sources.map(t => t.id) as [string, string, string]; destinationIds = destinations.map(t => t.id) as [string, string, string];
    await apply([...sources, ...destinations].map(track => ({ kind: 'track.add', track })));
    const devices = destinationIds.map(trackId => newDevice(trackId)); deviceIds = devices.map(d => d.id) as [string, string, string];
    for (const device of devices) await addDevice(device);
    const send = newRoute('sends'); const sidechain = newRoute('sidechains'); routingIds = { sends: send.id, sidechains: sidechain.id };
    await upsert('sends', send); await upsert('sidechains', sidechain);
  });
  afterEach(async () => { expect(audio.start).not.toHaveBeenCalled(); await audio.stop(); vi.restoreAllMocks(); vi.useRealTimers(); if (!evidenceRoot) await rm(root, { recursive: true, force: true }); });
  function newTrack(kind: 'audio' | 'aux', name: string) { const track = createTrack(kind, name, '#22d3ee', HUMAN_ACTOR); track.routing.outputTrackId = Object.values(projects.getProject(projectId)!.tracks).find(t => t.kind === 'master')!.id; return track; }
  function newDevice(trackId: string): Device { return { ...entityBase('device', HUMAN_ACTOR), trackId, name: 'Stored compressor', format: 'builtin', builtinKind: 'compressor', bypassed: false, degraded: false, latencySamples: 0, parameters: {} }; }
  function newRoute(map: Map): Send | SidechainRoute { return map === 'sends' ? { ...entityBase('send', HUMAN_ACTOR), sourceTrackId: sourceIds[0], destinationTrackId: destinationIds[0], gainDb: 0, preFader: false, enabled: true } : { ...entityBase('sidechain', HUMAN_ACTOR), sourceTrackId: sourceIds[0], destinationDeviceId: deviceIds[0], busIndex: 0, enabled: true }; }
  function transaction(operations: ProjectOperation[]): ProjectTransaction { return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Captured routing fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations }; }
  async function subject(variantId?: string): Promise<AIMuseProject> { if (!variantId) return projects.getProject(projectId)!; const p = await projects.getBranch(variantId); if (!p) throw new Error('Expected owned branch.'); return p; }
  async function apply(operations: ProjectOperation[], variantId?: string) { const tx = transaction(operations); expect(await (variantId ? projects.applyBranch(variantId, tx, HUMAN_ACTOR) : projects.apply(tx, HUMAN_ACTOR))).toMatchObject({ status: 'committed' }); }
  async function addDevice(device: Device, variantId?: string) { const p = await subject(variantId); await apply([{ kind: 'device.add', device, expectedDestinationOrder: [...p.tracks[device.trackId].deviceIds] }], variantId); }
  function route(p: AIMuseProject, map: Map, id = routingIds[map]): Send | SidechainRoute { return p[map][id]; }
  async function upsert(map: Map, value: Send | SidechainRoute, variantId?: string) {
    const p = await subject(variantId); const existing = p[map][value.id]; const guard = existing ? { expectedRevision: existing.revision } : {};
    if (map === 'sends') await apply([{ kind: 'send.upsert', send: value as Send, ...guard }], variantId);
    else { const sidechain = value as SidechainRoute; await apply([{ kind: 'sidechain.upsert', route: sidechain, ...guard, expectedDeviceRevision: p.devices[sidechain.destinationDeviceId].revision, expectedSourceTrackRevision: p.tracks[sidechain.sourceTrackId].revision }], variantId); }
  }
  async function remove(map: Map, id: string, variantId?: string) {
    const p = await subject(variantId); const value = route(p, map, id);
    if (map === 'sends') await apply([{ kind: 'send.delete', sendId: id, expectedRevision: value.revision }], variantId);
    else await apply([{ kind: 'sidechain.delete', routeId: id, expectedRevision: value.revision, expectedDeviceRevision: p.devices[(value as SidechainRoute).destinationDeviceId].revision }], variantId);
  }
  function values(map: Map, value: Send | SidechainRoute | undefined): Values | null {
    if (!value) return null;
    if (map === 'sends') { const send = value as Send; return { kind: 'send', sourceTrackId: send.sourceTrackId, destinationTrackId: send.destinationTrackId, gainDb: send.gainDb, preFader: send.preFader, enabled: send.enabled }; }
    const sidechain = value as SidechainRoute; return { kind: 'sidechain', sourceTrackId: sidechain.sourceTrackId, destinationDeviceId: sidechain.destinationDeviceId, busIndex: sidechain.busIndex, enabled: sidechain.enabled };
  }
  function alternatives(field: typeof fieldCases[number][1]): [string | number | boolean, string | number | boolean] {
    switch (field) { case 'sourceTrackId': return [sourceIds[1], sourceIds[2]]; case 'destinationTrackId': return [destinationIds[1], destinationIds[2]]; case 'destinationDeviceId': return [deviceIds[1], deviceIds[2]]; case 'gainDb': return [-6.5, -12.25]; case 'busIndex': return [1, 2]; case 'preFader': return [true, false]; case 'enabled': return [false, true]; }
  }
  async function bytes() { const result: Record<string, string> = {}; for (const asset of Object.values(projects.getProject(projectId)!.assets)) if (asset.kind === 'checkpoint') result[asset.id] = createHash('sha256').update(await readFile(projects.getAssetSource(projectId, asset.id)!)).digest('hex'); return result; }
  async function compare(variantId: string): Promise<Comparison> { const p = projects.getProject(projectId)!; const v = p.variants[variantId]; const response = await projects.manageHumanVariants({ action: 'compare', expectedProject: { projectId, createdAt: p.createdAt, revision: p.revision }, expectedVariant: { variantId, createdAt: v.createdAt, revision: v.revision, status: 'active', baseCheckpointId: v.baseCheckpointId, snapshotAssetId: v.snapshotAssetId, projectRevision: v.projectRevision } }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected human comparison.'); expect(HumanVariantComparisonSummarySchema.safeParse(response.comparison).success).toBe(true); return response.comparison; }
  async function readOnly(variantId: string) {
    const before = structuredClone(projects.getProject(projectId)); const branch = await subject(variantId); const snapshots = await bytes(); const core = await projects.compareBranch(variantId);
    const prepare = vi.spyOn(audio, 'prepareProject').mockClear(); const append = vi.spyOn(journal, 'appendTransaction').mockClear(); const h = await compare(variantId); const { textChanges: _text, variantId: coreVariantId, changes, rootChanges, comparisonCapture, conflicts } = h; expect({ variantId: coreVariantId, changes, rootChanges, comparisonCapture, conflicts }).toEqual(core); expect(_text).toEqual({}); expect(projects.getProject(projectId)).toEqual(before); expect(await subject(variantId)).toEqual(branch); expect(await bytes()).toEqual(snapshots); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled(); return h;
  }
  function row(h: Comparison, map: Map, id = routingIds[map]) { return h.routingChanges?.find(row => row.map === map && row.routingId === id); }
  it.each(fieldCases)('captures %s %s for %s with whole-entry flags', async (map, field, mode) => {
    const original = structuredClone(route(projects.getProject(projectId)!, map)); const [a, b] = alternatives(field); const variant = { ...original, [field]: a };
    const main = { ...original, [field]: mode === 'different' ? b : a, ...(mode === 'different' && typeof a === 'boolean' ? { sourceTrackId: sourceIds[1] } : {}) };
    const { variantId } = await projects.createBranch(projectId, 'Routing values'); if (mode !== 'main-only') await upsert(map, variant, variantId); if (mode !== 'branch-only') await upsert(map, main);
    const h = await readOnly(variantId); expect(row(h, map)?.values).toEqual({ base: values(map, original), main: values(map, mode === 'branch-only' ? original : main), variant: values(map, mode === 'main-only' ? original : variant) });
    expect(row(h, map)).toMatchObject({ branchChange: mode === 'main-only' ? 'unchanged' : 'changed', mainChange: mode === 'branch-only' ? 'unchanged' : 'changed', conflict: mode === 'different' }); expect(h.conflicts.includes(`${map}.${original.id}`)).toBe(mode === 'different');
    if (mode === 'main-only') expect(h.changes[map]).toEqual({ added: 0, removed: 0, changed: 0 });
  });
  it.each(presenceCases)('captures %s %s %s with absent frames', async (map, mode, change) => {
    const original = structuredClone(route(projects.getProject(projectId)!, map)); const added = newRoute(map); const { variantId } = await projects.createBranch(projectId, 'Routing presence'); const side = mode === 'branch-only' ? variantId : undefined;
    if (change === 'added') await upsert(map, added, side); else await remove(map, original.id, side);
    const expected = change === 'added' ? { base: null, main: mode === 'main-only' ? values(map, added) : null, variant: mode === 'branch-only' ? values(map, added) : null } : { base: values(map, original), main: mode === 'main-only' ? null : values(map, original), variant: mode === 'branch-only' ? null : values(map, original) };
    expect(row(await readOnly(variantId), map, change === 'added' ? added.id : original.id)?.values).toEqual(expected);
  });
  it.each(maps)('omits metadata-only %s updates', async map => { const { variantId } = await projects.createBranch(projectId, 'Metadata'); const original = route(await subject(variantId), map); vi.setSystemTime(new Date('2026-10-06T01:00:01.000Z')); await upsert(map, original, variantId); expect(route(await subject(variantId), map).revision).toBeGreaterThan(original.revision); expect(row(await readOnly(variantId), map)).toBeUndefined(); });
  it.each(maps)('detaches all %s values and identities', async map => {
    const original = route(projects.getProject(projectId)!, map); const { variantId } = await projects.createBranch(projectId, 'Detached'); await upsert(map, { ...original, enabled: false }, variantId);
    const h = await readOnly(variantId); const entry = row(h, map)!; const saved = structuredClone(entry); const before = structuredClone(projects.getProject(projectId)); const branch = await subject(variantId); const core = await projects.compareBranch(variantId); const snapshots = await bytes();
    expect(entry.values.base).not.toBe(entry.values.main); expect(entry.values.base).not.toBe(entry.values.variant);
    for (const side of ['base', 'main', 'variant'] as const) { const value = entry.values[side]!; value.sourceTrackId = 'outside'; value.enabled = !value.enabled; if (value.kind === 'send') { value.destinationTrackId = 'outside'; value.gainDb = -8; value.preFader = !value.preFader; } else { value.destinationDeviceId = 'outside'; value.busIndex = 7; } }
    entry.routingId = 'outside'; h.routingChanges!.reverse(); expect(projects.getProject(projectId)).toEqual(before); expect(await subject(variantId)).toEqual(branch); expect(await projects.compareBranch(variantId)).toEqual(core); expect(await bytes()).toEqual(snapshots); expect(row(await compare(variantId), map)).toEqual(saved);
  });
  it.each(maps)('retains all123 %s rows without truncation', async map => {
    const original = route(projects.getProject(projectId)!, map); const { variantId } = await projects.createBranch(projectId, 'Complete'); const additions = Array.from({ length: 122 }, () => newRoute(map));
    await upsert(map, { ...original, enabled: false }, variantId); const before = await subject(variantId);
    const operations: ProjectOperation[] = additions.map(value => map === 'sends' ? { kind: 'send.upsert', send: value as Send } : { kind: 'sidechain.upsert', route: value as SidechainRoute, expectedDeviceRevision: before.devices[(value as SidechainRoute).destinationDeviceId].revision, expectedSourceTrackRevision: before.tracks[value.sourceTrackId].revision });
    await apply(operations, variantId);
    const branch = await subject(variantId); const h = await readOnly(variantId); expect(h.routingChanges).toHaveLength(123); expect(h.routingChanges?.map(row => row.routingId)).toEqual(Object.keys(branch[map]));
    expect(h.routingChanges?.map(row => row.values.variant)).toEqual(Object.values(branch[map]).map(route => values(map, route)));
  });
  const literal = (prefix: string) => prefix + '界'.repeat(240 - prefix.length);
  it.each(maps)('retains literal240 %s routing identifiers', async map => { const value = newRoute(map); value.id = literal('<img src=x> routing &🙂'); const { variantId } = await projects.createBranch(projectId, 'Literal identifier'); await upsert(map, value, variantId); expect(row(await readOnly(variantId), map, value.id)).toMatchObject({ routingId: value.id, values: { variant: values(map, value) } }); });
  it.each(maps)('retains literal240 %s endpoint references', async map => {
    const source = newTrack('audio', 'Literal source'); source.id = literal('source-<img src=x> &🙂'); const destination = newTrack('aux', 'Literal destination'); destination.id = literal('destination-<img src=x> &🙂');
    await apply([{ kind: 'track.add', track: source }, { kind: 'track.add', track: destination }]); const device = newDevice(destination.id); device.id = literal('device-<img src=x> &🙂'); await addDevice(device);
    const original = route(projects.getProject(projectId)!, map); const value = map === 'sends' ? { ...original, sourceTrackId: source.id, destinationTrackId: destination.id } : { ...original, sourceTrackId: source.id, destinationDeviceId: device.id };
    const { variantId } = await projects.createBranch(projectId, 'Literal references'); await upsert(map, value, variantId); expect(row(await readOnly(variantId), map)?.values.variant).toEqual(values(map, value));
  });
  it.each(maps)('retains meaningful %s creation changes with equal recorded values', async map => { const original = structuredClone(route(projects.getProject(projectId)!, map)); const { variantId } = await projects.createBranch(projectId, 'Creation'); vi.setSystemTime(new Date('2026-10-06T01:00:01.000Z')); await remove(map, original.id, variantId); await upsert(map, original, variantId); expect(route(await subject(variantId), map).createdAt).not.toBe(original.createdAt); expect(row(await readOnly(variantId), map)).toMatchObject({ branchChange: 'changed', mainChange: 'unchanged', conflict: false, values: { base: values(map, original), main: values(map, original), variant: values(map, original) } }); });
  it.each(maps)('retains %s zero and admitted numeric bounds', async map => { const original = route(projects.getProject(projectId)!, map); const { variantId } = await projects.createBranch(projectId, 'Numeric limits'); const variant = map === 'sends' ? { ...original, gainDb: -120 } : { ...original, busIndex: Number.MAX_SAFE_INTEGER }; const main = map === 'sends' ? { ...original, gainDb: 24 } : original; await upsert(map, variant, variantId); if (map === 'sends') await upsert(map, main); expect(row(await readOnly(variantId), map)?.values).toEqual({ base: values(map, original), main: values(map, main), variant: values(map, variant) }); });
  it('retains separate maps when a send and sidechain share an admitted ID', async () => { const send = newRoute('sends'); const sidechain = newRoute('sidechains'); sidechain.id = send.id; const { variantId } = await projects.createBranch(projectId, 'Separate maps'); await upsert('sends', send, variantId); await upsert('sidechains', sidechain, variantId); const h = await readOnly(variantId); expect(h.routingChanges).toHaveLength(2); expect(row(h, 'sends', send.id)?.values).toEqual({ base: null, main: null, variant: values('sends', send) }); expect(row(h, 'sidechains', sidechain.id)?.values).toEqual({ base: null, main: null, variant: values('sidechains', sidechain) }); });
});
