import { comparisonCore } from '../fixtures/comparison-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, HUMAN_ACTOR, nowIso, type ProjectSettings, type ProjectTransaction } from '@aimuse/core';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

type SettingsComparison = HumanVariantComparison & { settingsChanges?: { base: ProjectSettings; main: ProjectSettings; variant: ProjectSettings } };
const mutableFields = ['sampleRate', 'channelLayout', 'recordBitDepth', 'countInBars', 'metronomeEnabled', 'defaultCrossfadeTicks', 'masterLufsTarget'] as const;

describe('human comparison exposes exact detached settings values', () => {
  let root: string; let audio: AudioEngineController; let journal: RecoveryJournal; let projects: ProjectService; let projectId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_SETTINGS_EVIDENCE_DIR;
  beforeEach(async () => {
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true }); root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'variant-settings-'));
    audio = new AudioEngineController(); vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native engine start is outside this source fixture.'));
    journal = new RecoveryJournal(join(root, 'recovery')); projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!;
  });
  afterEach(async () => { expect(audio.start).not.toHaveBeenCalled(); await audio.stop(); vi.restoreAllMocks(); if (!evidenceRoot) await rm(root, { recursive: true, force: true }); });
  function transaction(changes: Partial<ProjectSettings>): ProjectTransaction { return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Human settings comparison fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations: [{ kind: 'project.settings.update', changes }] }; }
  function request(variantId: string) {
    const project = projects.getProject(projectId)!; const variant = project.variants[variantId];
    return { action: 'compare', expectedProject: { projectId, createdAt: project.createdAt, revision: project.revision }, expectedVariant: { variantId, createdAt: variant.createdAt, revision: variant.revision, status: 'active', baseCheckpointId: variant.baseCheckpointId, snapshotAssetId: variant.snapshotAssetId, projectRevision: variant.projectRevision } };
  }
  async function compare(variantId: string): Promise<SettingsComparison> {
    const response = await projects.manageHumanVariants(request(variantId)); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected human comparison.'); return response.comparison;
  }
  async function bytes() {
    const project = projects.getProject(projectId)!; const values: Record<string, string> = {};
    for (const asset of Object.values(project.assets)) if (asset.kind === 'checkpoint') values[asset.id] = createHash('sha256').update(await readFile(projects.getAssetSource(projectId, asset.id)!)).digest('hex');
    return values;
  }
  function alternatives(base: ProjectSettings): ProjectSettings {
    return { ...base, sampleRate: base.sampleRate === 44100 ? 96000 : 44100, channelLayout: base.channelLayout === 'mono' ? 'stereo' : 'mono', recordBitDepth: base.recordBitDepth === 24 ? 32 : 24, countInBars: base.countInBars === 8 ? 0 : 8, metronomeEnabled: !base.metronomeEnabled, defaultCrossfadeTicks: base.defaultCrossfadeTicks === 0 ? 1920 : 0, masterLufsTarget: base.masterLufsTarget === -36 ? -5 : -36 };
  }

  it.each(['branch-only', 'main-only', 'converged', 'conflicting'] as const)('returns exact settings for %s and preserves core flags/capture and read-only state', async mode => {
    const base = projects.getProject(projectId)!.settings; const otherRates = ([44100, 48000, 96000] as const).filter(value => value !== base.sampleRate); const { variantId } = await projects.createBranch(projectId, 'Settings alternate');
    const proposed = { ...base, sampleRate: mode === 'main-only' ? base.sampleRate : otherRates[0] }; const main = { ...base, sampleRate: mode === 'branch-only' ? base.sampleRate : mode === 'converged' ? proposed.sampleRate : otherRates[1] };
    if (proposed.sampleRate !== base.sampleRate) expect(await projects.applyBranch(variantId, transaction({ sampleRate: proposed.sampleRate }), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    if (main.sampleRate !== base.sampleRate) expect(await projects.apply(transaction({ sampleRate: main.sampleRate }), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const core = await projects.compareBranch(variantId); const before = projects.getProject(projectId); const snapshots = await bytes(); const prepare = vi.spyOn(audio, 'prepareProject'); const append = vi.spyOn(journal, 'appendTransaction');
    const human = await compare(variantId); expect(human.settingsChanges).toEqual({ base, main, variant: proposed }); const { settingsChanges: _values, textChanges: _text } = human; expect(comparisonCore(human)).toEqual(core); expect(_values).toBeDefined(); expect(_text).toEqual({});
    expect(projects.getProject(projectId)).toEqual(before); expect(await bytes()).toEqual(snapshots); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled();
  });

  it.each(mutableFields)('retains every declared setting while showing a changed %s exactly', async field => {
    const base = projects.getProject(projectId)!.settings; const changed = alternatives(base); const proposed = { ...base, [field]: changed[field] }; const { variantId } = await projects.createBranch(projectId, 'One setting');
    expect(await projects.applyBranch(variantId, transaction({ [field]: changed[field] }), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const snapshots = await bytes(); const value = await compare(variantId);
    expect(value.settingsChanges).toEqual({ base, main: base, variant: proposed }); expect(Object.keys(value.settingsChanges!.variant).sort()).toEqual(Object.keys(base).sort()); expect(value.settingsChanges!.variant.ppq).toBe(960); expect(await bytes()).toEqual(snapshots); expect(JSON.stringify(value.settingsChanges)).not.toContain(root);
  });

  it('omits unchanged settings details and keeps the legacy core/MCP-facing packet', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Unchanged settings'); const human = await compare(variantId); expect(human).not.toHaveProperty('settingsChanges'); const core = await projects.compareBranch(variantId);
    expect(Object.keys(core).sort()).toEqual(['variantId', 'changes', 'rootChanges', 'comparisonCapture', 'conflicts'].sort()); expect(core).not.toHaveProperty('settingsChanges');
  });

  it('keeps disjoint settings edits as a whole-root conflict without field-level merge or normalization', async () => {
    const base = projects.getProject(projectId)!.settings; const alternate = alternatives(base); const { variantId } = await projects.createBranch(projectId, 'Disjoint settings');
    expect(await projects.applyBranch(variantId, transaction({ masterLufsTarget: alternate.masterLufsTarget }), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(await projects.apply(transaction({ countInBars: alternate.countInBars }), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const human = await compare(variantId); expect(human.settingsChanges).toEqual({ base, main: { ...base, countInBars: alternate.countInBars }, variant: { ...base, masterLufsTarget: alternate.masterLufsTarget } }); expect(human.rootChanges.settings).toEqual({ branchChanged: true, mainChanged: true, conflict: true }); expect(human.conflicts).toContain('settings');
  });

  it('returns detached settings objects that cannot mutate main, admitted branch or its base/capture', async () => {
    const base = projects.getProject(projectId)!.settings; const alternate = alternatives(base); const { variantId } = await projects.createBranch(projectId, 'Detached settings'); expect(await projects.applyBranch(variantId, transaction({ countInBars: alternate.countInBars }), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const before = projects.getProject(projectId); const branchBefore = await projects.getBranch(variantId); const core = await projects.compareBranch(variantId); const snapshots = await bytes(); const human = await compare(variantId); expect(human.settingsChanges).toBeDefined();
    for (const side of ['base', 'main', 'variant'] as const) human.settingsChanges![side].masterLufsTarget = -5;
    expect(projects.getProject(projectId)).toEqual(before); expect(await projects.getBranch(variantId)).toEqual(branchBefore); expect(await projects.compareBranch(variantId)).toEqual(core); expect(await bytes()).toEqual(snapshots); expect((await compare(variantId)).settingsChanges).toEqual({ base, main: base, variant: { ...base, countInBars: alternate.countInBars } });
  });
});
