import { comparisonModes } from '../fixtures/comparison-modes';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, createTrack, entityBase, HUMAN_ACTOR, nowIso, type AIMuseProject, type AutomationLane, type Device, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { HumanVariantComparisonSummarySchema, type HumanVariantComparison } from '../../src/common/human-variants';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

type Values = Pick<AutomationLane, 'trackId' | 'target' | 'armed' | 'visible' | 'bypassed'>;
type Row = { laneId: string; branchChange: 'unchanged' | 'added' | 'removed' | 'changed'; mainChange: 'unchanged' | 'added' | 'removed' | 'changed'; conflict: boolean; values: { base: Values | null; main: Values | null; variant: Values | null } };
type Comparison = HumanVariantComparison & { automationChanges?: Row[] };
const fields = ['trackId', 'targetKind', 'trackParameter', 'deviceId', 'parameterId', 'armed', 'visible', 'bypassed'] as const;
const modes = ['branch-only', 'main-only', 'converged', 'different'] as const;
const cases = comparisonModes(fields, modes);

describe('human comparison captures automation lane identity target and state', () => {
  let root: string; let audio: AudioEngineController; let journal: RecoveryJournal; let projects: ProjectService; let projectId: string;
  let trackIds: [string, string, string]; let deviceIds: [string, string, string]; let laneId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_AUTOMATION_EVIDENCE_DIR;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-06T02:00:00.000Z'));
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true }); root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'variant-automation-'));
    audio = new AudioEngineController(); vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native start and device use are outside this source fixture.'));
    journal = new RecoveryJournal(join(root, 'recovery')); projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!;
    const tracks = [0, 1, 2].map(i => newTrack(`Automation ${i}`)); trackIds = tracks.map(t => t.id) as [string, string, string]; await apply(tracks.map(track => ({ kind: 'track.add', track })));
    const devices = [0, 1, 2].map(i => newDevice(trackIds[0], `Device ${i}`)); deviceIds = devices.map(d => d.id) as [string, string, string];
    for (const device of devices) { const p = await subject(); await apply([{ kind: 'device.add', device, expectedDestinationOrder: [...p.tracks[device.trackId].deviceIds] }]); }
    const lane = newLane(); laneId = lane.id; await add(lane);
  });
  afterEach(async () => { expect(audio.start).not.toHaveBeenCalled(); await audio.stop(); vi.restoreAllMocks(); vi.useRealTimers(); if (!evidenceRoot) await rm(root, { recursive: true, force: true }); });
  function newTrack(name: string) { const track = createTrack('audio', name, '#22d3ee', HUMAN_ACTOR); track.routing.outputTrackId = Object.values(projects.getProject(projectId)!.tracks).find(t => t.kind === 'master')!.id; return track; }
  function newDevice(trackId: string, name: string): Device { return { ...entityBase('device', HUMAN_ACTOR), trackId, name, format: 'builtin', builtinKind: 'utility', bypassed: false, degraded: false, latencySamples: 0, parameters: Object.fromEntries(['parameter-0', 'parameter-1', 'parameter-2'].map(id => [id, { id, name: id, value: 0, defaultValue: 0, min: -120, max: 24, automatable: true }])) }; }
  function newLane(): AutomationLane { return { ...entityBase('lane', HUMAN_ACTOR), trackId: trackIds[0], target: { kind: 'track', parameter: 'pan' }, armed: false, visible: true, points: {}, pointOrder: [] }; }
  function transaction(operations: ProjectOperation[]): ProjectTransaction { return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Captured automation fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations }; }
  async function subject(variantId?: string): Promise<AIMuseProject> { if (!variantId) return projects.getProject(projectId)!; const p = await projects.getBranch(variantId); if (!p) throw new Error('Expected owned branch.'); return p; }
  async function apply(operations: ProjectOperation[], variantId?: string) { const tx = transaction(operations); expect(await (variantId ? projects.applyBranch(variantId, tx, HUMAN_ACTOR) : projects.apply(tx, HUMAN_ACTOR))).toMatchObject({ status: 'committed' }); }
  async function add(lane: AutomationLane, variantId?: string) { const p = await subject(variantId); await apply([{ kind: 'automation.lane.add', lane, ...(lane.target.kind === 'device' ? { expectedDeviceRevision: p.devices[lane.target.deviceId].revision } : {}) }], variantId); }
  async function remove(id: string, variantId?: string) { const p = await subject(variantId); await apply([{ kind: 'automation.lane.delete', laneId: id, expectedRevision: p.automationLanes[id].revision }], variantId); }
  async function update(value: AutomationLane, variantId?: string) {
    const p = await subject(variantId); const current = p.automationLanes[value.id];
    if (value.trackId !== current.trackId) { await remove(value.id, variantId); await add(value, variantId); }
    else await apply([{ kind: 'automation.lane.update', laneId: value.id, expectedRevision: current.revision, changes: { target: value.target, armed: value.armed, visible: value.visible, ...(value.bypassed !== undefined ? { bypassed: value.bypassed } : {}) } }], variantId);
  }
  function values(lane: AutomationLane | undefined): Values | null { return lane ? { trackId: lane.trackId, target: { ...lane.target }, armed: lane.armed, visible: lane.visible, ...(lane.bypassed !== undefined ? { bypassed: lane.bypassed } : {}) } : null; }
  function alternatives(field: typeof fields[number], original: AutomationLane): [AutomationLane, AutomationLane] {
    const a = structuredClone(original); const b = structuredClone(original);
    switch (field) {
      case 'trackId': a.trackId = trackIds[1]; b.trackId = trackIds[2]; break;
      case 'targetKind': a.target = { kind: 'device', deviceId: deviceIds[0], parameterId: 'parameter-0' }; b.target = { kind: 'device', deviceId: deviceIds[1], parameterId: 'parameter-0' }; break;
      case 'trackParameter': a.target = { kind: 'track', parameter: 'gainDb' }; b.target = { kind: 'device', deviceId: deviceIds[0], parameterId: 'parameter-0' }; break;
      case 'deviceId': a.target = { kind: 'device', deviceId: deviceIds[1], parameterId: 'parameter-0' }; b.target = { kind: 'device', deviceId: deviceIds[2], parameterId: 'parameter-0' }; break;
      case 'parameterId': a.target = { kind: 'device', deviceId: deviceIds[0], parameterId: 'parameter-1' }; b.target = { kind: 'device', deviceId: deviceIds[0], parameterId: 'parameter-2' }; break;
      case 'armed': a.armed = true; b.armed = true; b.visible = false; break;
      case 'visible': a.visible = false; b.visible = false; b.armed = true; break;
      case 'bypassed': a.bypassed = false; b.bypassed = true; break;
    }
    return [a, b];
  }
  async function bytes() { const result: Record<string, string> = {}; for (const asset of Object.values(projects.getProject(projectId)!.assets)) if (asset.kind === 'checkpoint') result[asset.id] = createHash('sha256').update(await readFile(projects.getAssetSource(projectId, asset.id)!)).digest('hex'); return result; }
  async function compare(variantId: string): Promise<Comparison> { const p = projects.getProject(projectId)!; const v = p.variants[variantId]; const response = await projects.manageHumanVariants({ action: 'compare', expectedProject: { projectId, createdAt: p.createdAt, revision: p.revision }, expectedVariant: { variantId, createdAt: v.createdAt, revision: v.revision, status: 'active', baseCheckpointId: v.baseCheckpointId, snapshotAssetId: v.snapshotAssetId, projectRevision: v.projectRevision } }); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected human comparison.'); expect(HumanVariantComparisonSummarySchema.safeParse(response.comparison).success).toBe(true); return response.comparison; }
  async function readOnly(variantId: string) {
    const before = structuredClone(projects.getProject(projectId)); const branch = await subject(variantId); const snapshots = await bytes(); const core = await projects.compareBranch(variantId);
    const prepare = vi.spyOn(audio, 'prepareProject').mockClear(); const append = vi.spyOn(journal, 'appendTransaction').mockClear(); const h = await compare(variantId); const { textChanges: _text } = h;
    expect({ variantId: h.variantId, changes: h.changes, rootChanges: h.rootChanges, comparisonCapture: h.comparisonCapture, conflicts: h.conflicts }).toEqual(core); expect(_text).toEqual({}); expect(projects.getProject(projectId)).toEqual(before); expect(await subject(variantId)).toEqual(branch); expect(await bytes()).toEqual(snapshots); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled(); return h;
  }
  function row(h: Comparison, id = laneId) { return h.automationChanges?.find(row => row.laneId === id); }
  it.each(cases)('captures %s for %s with whole-lane flags', async (field, mode) => {
    if (field === 'deviceId' || field === 'parameterId') await update({ ...(await subject()).automationLanes[laneId], target: { kind: 'device', deviceId: deviceIds[0], parameterId: 'parameter-0' } });
    const original = structuredClone((await subject()).automationLanes[laneId]); const [variant, divergent] = alternatives(field, original); const main = mode === 'different' ? divergent : variant;
    const { variantId } = await projects.createBranch(projectId, 'Automation values'); if (mode !== 'main-only') await update(variant, variantId); if (mode !== 'branch-only') await update(main);
    const h = await readOnly(variantId); expect(row(h)?.values).toEqual({ base: values(original), main: values(mode === 'branch-only' ? original : main), variant: values(mode === 'main-only' ? original : variant) });
    expect(row(h)).toMatchObject({ branchChange: mode === 'main-only' ? 'unchanged' : 'changed', mainChange: mode === 'branch-only' ? 'unchanged' : 'changed', conflict: mode === 'different' }); expect(h.conflicts.includes(`automationLanes.${laneId}`)).toBe(mode === 'different');
    if (mode === 'main-only') expect(h.changes.automationLanes).toEqual({ added: 0, removed: 0, changed: 0 });
  });
  it.each((['branch-only', 'main-only'] as const).flatMap(mode => (['added', 'removed'] as const).map(change => [mode, change] as const)))('captures %s %s with absent frames', async (mode, change) => {
    const original = structuredClone((await subject()).automationLanes[laneId]); const added = newLane(); const { variantId } = await projects.createBranch(projectId, 'Presence'); const side = mode === 'branch-only' ? variantId : undefined;
    if (change === 'added') await add(added, side); else await remove(laneId, side);
    const expected = change === 'added' ? { base: null, main: mode === 'main-only' ? values(added) : null, variant: mode === 'branch-only' ? values(added) : null } : { base: values(original), main: mode === 'main-only' ? null : values(original), variant: mode === 'branch-only' ? null : values(original) };
    expect(row(await readOnly(variantId), change === 'added' ? added.id : laneId)?.values).toEqual(expected);
  });
  it('omits metadata-only lane updates', async () => { const { variantId } = await projects.createBranch(projectId, 'Metadata'); const original = (await subject(variantId)).automationLanes[laneId]; vi.setSystemTime(new Date('2026-10-06T02:00:01.000Z')); await update(original, variantId); expect((await subject(variantId)).automationLanes[laneId].revision).toBeGreaterThan(original.revision); expect(row(await readOnly(variantId))).toBeUndefined(); });
  it('detaches all three targets and lane state frames', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Detached'); await update({ ...(await subject(variantId)).automationLanes[laneId], target: { kind: 'device', deviceId: deviceIds[0], parameterId: 'parameter-1' }, bypassed: false }, variantId);
    const h = await readOnly(variantId); const entry = row(h)!; const saved = structuredClone(entry); const before = structuredClone(projects.getProject(projectId)); const branch = await subject(variantId); const core = await projects.compareBranch(variantId); const snapshots = await bytes();
    expect(entry.values.base).not.toBe(entry.values.main); expect(entry.values.base!.target).not.toBe(entry.values.main!.target); expect(entry.values.main!.target).not.toBe(entry.values.variant!.target);
    for (const side of ['base', 'main', 'variant'] as const) { const value = entry.values[side]!; value.trackId = 'outside'; value.armed = !value.armed; value.visible = !value.visible; value.bypassed = true; if (value.target.kind === 'track') value.target.parameter = 'gainDb'; else { value.target.deviceId = 'outside'; value.target.parameterId = 'outside'; } }
    entry.laneId = 'outside'; h.automationChanges!.reverse(); expect(projects.getProject(projectId)).toEqual(before); expect(await subject(variantId)).toEqual(branch); expect(await projects.compareBranch(variantId)).toEqual(core); expect(await bytes()).toEqual(snapshots); expect(row(await compare(variantId))).toEqual(saved);
  });
  it('retains all123 lanes without truncation', async () => { const { variantId } = await projects.createBranch(projectId, 'Complete'); await update({ ...(await subject(variantId)).automationLanes[laneId], armed: true }, variantId); const additions = Array.from({ length: 122 }, () => newLane()); await apply(additions.map(lane => ({ kind: 'automation.lane.add', lane })), variantId); const branch = await subject(variantId); const h = await readOnly(variantId); expect(h.automationChanges).toHaveLength(123); expect(h.automationChanges?.map(row => row.laneId)).toEqual(Object.keys(branch.automationLanes)); expect(h.automationChanges?.map(row => row.values.variant)).toEqual(Object.values(branch.automationLanes).map(values)); });
  const literal = (prefix: string, length = 240) => prefix + '界'.repeat(length - prefix.length);
  it('retains literal240 lane identifiers as text', async () => { const lane = newLane(); lane.id = literal('<img src=x> lane &🙂'); const { variantId } = await projects.createBranch(projectId, 'Literal lane'); await add(lane, variantId); expect(row(await readOnly(variantId), lane.id)).toMatchObject({ laneId: lane.id, values: { variant: values(lane) } }); });
  it('retains literal240 track references without lookup', async () => { const track = newTrack('Literal track'); track.id = literal('<img src=x> track &🙂'); await apply([{ kind: 'track.add', track }]); const { variantId } = await projects.createBranch(projectId, 'Literal track'); await update({ ...(await subject(variantId)).automationLanes[laneId], trackId: track.id }, variantId); expect(row(await readOnly(variantId))?.values.variant?.trackId).toBe(track.id); });
  it('retains literal240 device references', async () => { const device = newDevice(trackIds[0], 'Literal device'); device.id = literal('<img src=x> device &🙂'); const p = await subject(); await apply([{ kind: 'device.add', device, expectedDestinationOrder: [...p.tracks[trackIds[0]].deviceIds] }]); const { variantId } = await projects.createBranch(projectId, 'Literal device'); await update({ ...(await subject(variantId)).automationLanes[laneId], target: { kind: 'device', deviceId: device.id, parameterId: 'parameter-0' } }, variantId); expect(row(await readOnly(variantId))?.values.variant?.target).toEqual({ kind: 'device', deviceId: device.id, parameterId: 'parameter-0' }); });
  it('retains literal500 parameter references without inference', async () => { const parameterId = literal('<img src=x> parameter &🙂', 500); const { variantId } = await projects.createBranch(projectId, 'Literal parameter'); await update({ ...(await subject(variantId)).automationLanes[laneId], target: { kind: 'device', deviceId: deviceIds[0], parameterId } }, variantId); expect(row(await readOnly(variantId))?.values.variant?.target).toEqual({ kind: 'device', deviceId: deviceIds[0], parameterId }); });
  it('retains meaningful creation changes with equal captured lane values', async () => { const original = structuredClone((await subject()).automationLanes[laneId]); const { variantId } = await projects.createBranch(projectId, 'Creation'); vi.setSystemTime(new Date('2026-10-06T02:00:01.000Z')); await remove(laneId, variantId); await add(original, variantId); expect((await subject(variantId)).automationLanes[laneId].createdAt).not.toBe(original.createdAt); expect(row(await readOnly(variantId))).toMatchObject({ branchChange: 'changed', mainChange: 'unchanged', conflict: false, values: { base: values(original), main: values(original), variant: values(original) } }); });
  it('labels point-only edits with whole-lane flags and equal lane state values', async () => { const original = structuredClone((await subject()).automationLanes[laneId]); const { variantId } = await projects.createBranch(projectId, 'Point content'); await apply([{ kind: 'automation.point.upsert', laneId, expectedRevision: original.revision, point: { ...entityBase('point', HUMAN_ACTOR), tick: 0, value: 0, curve: 'linear' } }], variantId); expect(row(await readOnly(variantId))).toMatchObject({ branchChange: 'changed', mainChange: 'unchanged', conflict: false, values: { base: values(original), main: values(original), variant: values(original) } }); });
  it.each([false, true] as const)('distinguishes omitted bypass from recorded %s', async bypassed => { const { variantId } = await projects.createBranch(projectId, 'Bypass'); await update({ ...(await subject(variantId)).automationLanes[laneId], bypassed }, variantId); const frames = row(await readOnly(variantId))!.values; expect(frames.base).not.toHaveProperty('bypassed'); expect(frames.main).not.toHaveProperty('bypassed'); expect(frames.variant).toHaveProperty('bypassed', bypassed); });
});
