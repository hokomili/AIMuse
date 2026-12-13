import { comparisonModes } from '../fixtures/comparison-modes';
import { comparisonCore } from '../fixtures/comparison-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, HUMAN_ACTOR, nowIso, type AIMuseProject, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import type { HumanVariantComparison } from '../../src/common/human-variants';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { saveProjectFolder } from '../../src/main/persistence';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

type TextValues = { base: string; main: string; variant: string };
type TextComparison = HumanVariantComparison & { textChanges?: Partial<Record<'name' | 'lyrics', TextValues>> };
const cases = comparisonModes((['name', 'lyrics'] as const), (['branch-only', 'main-only', 'converged', 'conflicting'] as const));

describe('human comparison exposes exact guarded text values', () => {
  let root: string; let audio: AudioEngineController; let journal: RecoveryJournal; let projects: ProjectService; let projectId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_TEXT_EVIDENCE_DIR;
  beforeEach(async () => {
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true }); root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'variant-text-'));
    audio = new AudioEngineController(); vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native engine start is outside this source fixture.'));
    journal = new RecoveryJournal(join(root, 'recovery')); projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!;
  });
  afterEach(async () => { expect(audio.start).not.toHaveBeenCalled(); await audio.stop(); vi.restoreAllMocks(); if (!evidenceRoot) await rm(root, { recursive: true, force: true }); });
  function transaction(operations: ProjectOperation[]): ProjectTransaction { return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Human text comparison fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations }; }
  function change(field: 'name' | 'lyrics', value: string): ProjectOperation { return field === 'name' ? { kind: 'project.rename', name: value } : { kind: 'lyrics.set', lyrics: value }; }
  function request(variantId: string) {
    const project = projects.getProject(projectId)!; const variant = project.variants[variantId];
    return { action: 'compare', expectedProject: { projectId, createdAt: project.createdAt, revision: project.revision }, expectedVariant: { variantId, createdAt: variant.createdAt, revision: variant.revision, status: 'active', baseCheckpointId: variant.baseCheckpointId, snapshotAssetId: variant.snapshotAssetId, projectRevision: variant.projectRevision } };
  }
  async function compare(variantId: string): Promise<TextComparison> {
    const response = await projects.manageHumanVariants(request(variantId)); expect(response.kind).toBe('comparison'); if (response.kind !== 'comparison') throw new Error('Expected human comparison.'); return response.comparison;
  }
  async function bytes() {
    const project = projects.getProject(projectId)!; const values: Record<string, string> = {};
    for (const asset of Object.values(project.assets)) if (asset.kind === 'checkpoint') values[asset.id] = createHash('sha256').update(await readFile(projects.getAssetSource(projectId, asset.id)!)).digest('hex');
    return values;
  }
  async function install(project: AIMuseProject) {
    const saved = await saveProjectFolder(project, join(root, createId('installed')), { appVersion: 'test', resolveAssetSource: async asset => projects.getAssetSource(projectId, asset.id) });
    expect(saved.warnings).toEqual([]); expect(await projects.open([saved.projectPath])).toEqual({ opened: [projectId], warnings: [] });
  }

  it.each(cases)('returns the exact base/main/variant %s for %s and unchanged core flags/capture', async (field, mode) => {
    const base = projects.getProject(projectId)![field]; const { variantId } = await projects.createBranch(projectId, 'Text alternate');
    const proposed = mode === 'main-only' ? base : 'Alternate A'; const current = mode === 'branch-only' ? base : mode === 'converged' ? proposed : 'Main B';
    if (proposed !== base) expect(await projects.applyBranch(variantId, transaction([change(field, proposed)]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    if (current !== base) expect(await projects.apply(transaction([change(field, current)]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const core = await projects.compareBranch(variantId); const before = projects.getProject(projectId); const snapshots = await bytes(); const prepare = vi.spyOn(audio, 'prepareProject'); const append = vi.spyOn(journal, 'appendTransaction');
    const human = await compare(variantId); expect(human.textChanges).toEqual({ [field]: { base, main: current, variant: proposed } });
    const { textChanges: _values } = human; expect(comparisonCore(human)).toEqual(core); expect(_values).toBeDefined(); expect(projects.getProject(projectId)).toEqual(before); expect(await bytes()).toEqual(snapshots); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled();
  });

  it('returns an empty text map beside current authoring contexts without private source paths', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Unchanged text'); const value = await compare(variantId);
    expect(value.textChanges).toEqual({}); expect(JSON.stringify(value.textChanges)).not.toContain(root);
    expect(comparisonCore(value)).toEqual(await projects.compareBranch(variantId)); expect(JSON.stringify(value)).not.toContain(root);
  });

  it('preserves whitespace, CRLF, markup and unicode verbatim without graph/history/snapshot changes', async () => {
    const base = '  Base\r\n<base>&\t🙂\n'; const main = '\tMain\n<main>\r\n尾 '; const alternate = '  <img src="x">\r\nAlt 🙂 &\t尾\n';
    expect(await projects.apply(transaction([{ kind: 'lyrics.set', lyrics: base }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const { variantId } = await projects.createBranch(projectId, 'Literal text');
    expect(await projects.applyBranch(variantId, transaction([{ kind: 'lyrics.set', lyrics: alternate }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(await projects.apply(transaction([{ kind: 'lyrics.set', lyrics: main }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const before = projects.getProject(projectId); const snapshots = await bytes(); const value = await compare(variantId);
    expect(value.textChanges).toEqual({ lyrics: { base, main, variant: alternate } }); expect(value.rootChanges.lyrics).toEqual({ branchChanged: true, mainChanged: true, conflict: true }); expect(projects.getProject(projectId)).toEqual(before); expect(await bytes()).toEqual(snapshots);
  });

  it('returns all 200000 permitted lyric code units without shortening or changing the original', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Full lyric text'); const lyrics = '🙂'.repeat(100000);
    expect(lyrics.length).toBe(200000); expect(await projects.applyBranch(variantId, transaction([{ kind: 'lyrics.set', lyrics }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const snapshots = await bytes(); const value = await compare(variantId); expect(value.textChanges).toEqual({ lyrics: { base: '', main: '', variant: lyrics } }); expect(value.textChanges!.lyrics!.variant.length).toBe(200000); expect((await projects.getBranch(variantId))!.lyrics).toBe(lyrics); expect(await bytes()).toEqual(snapshots);
  });

  it('rejects a changed resolved snapshot binding before returning values against an obsolete capture', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Binding-sensitive text'); const before = projects.getProject(projectId)!; const variant = before.variants[variantId]; const assetId = variant.snapshotAssetId!;
    const source = projects.getAssetSource(projectId, assetId)!; const replacement = join(root, 'same-bytes-new-binding.json'); await writeFile(replacement, await readFile(source)); const original = projects.compareBranch.bind(projects);
    vi.spyOn(projects, 'compareBranch').mockImplementationOnce(async id => { const result = await original(id); projects.registerAssetSource(assetId, replacement); return result; });
    const prepare = vi.spyOn(audio, 'prepareProject'); const append = vi.spyOn(journal, 'appendTransaction');
    expect(await projects.manageHumanVariants(request(variantId))).toMatchObject({ kind: 'edit', result: { status: 'conflict', message: 'Variant comparison changed. Compare the current variant again.' } });
    expect(projects.getProject(projectId)).toEqual(before); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled(); expect(await readFile(source)).toEqual(await readFile(replacement));
  });

  it('rejects a same-revision full project replacement after the core comparison instead of mixing text frames', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Replacement-sensitive text'); const original = projects.compareBranch.bind(projects);
    vi.spyOn(projects, 'compareBranch').mockImplementationOnce(async id => { const result = await original(id); const replacement = projects.getProject(projectId)!; replacement.lyrics = 'Another same-revision frame'; await install(replacement); return result; });
    const response = await projects.manageHumanVariants(request(variantId)); expect(response).toMatchObject({ kind: 'edit', result: { status: 'conflict', message: 'Variant comparison changed. Compare the current variant again.' } });
    expect(projects.getProject(projectId)!.lyrics).toBe('Another same-revision frame');
  });

  it('leaves the core/MCP-facing comparison shape unchanged', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Legacy compare'); const value = await projects.compareBranch(variantId);
    expect(Object.keys(value).sort()).toEqual(['variantId', 'changes', 'rootChanges', 'comparisonCapture', 'conflicts'].sort()); expect(value).not.toHaveProperty('textChanges');
  });
});
