import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, HUMAN_ACTOR, nowIso, type AIMuseProject, type ProjectOperation, type ProjectTransaction, type Variant } from '@aimuse/core';
import type { HumanVariantResponse } from '../../src/common/human-variants';
import { HumanVariantComparisonSummarySchema, HumanVariantCreatedResponseSchema, HumanVariantEditResponseSchema } from '../../src/common/human-variants';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { saveProjectFolder } from '../../src/main/persistence';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

// The browser owns recovery. Check malformed metadata directly without starting a project.
describe('variant acknowledgement validation', () => {
  it.each([
    { label: 'empty checkpoint ID', reply: { kind: 'created', variantId: 'variant_created_1', checkpointId: '' } },
    { label: 'non-string variant ID', reply: { kind: 'created', variantId: 42, checkpointId: 'variant_base_checkpoint' } },
    { label: 'missing variant ID', reply: { kind: 'created', checkpointId: 'variant_base_checkpoint' } },
    { label: 'missing checkpoint ID', reply: { kind: 'created', variantId: 'variant_created_1' } },
    { label: 'overlong checkpoint ID', reply: { kind: 'created', variantId: 'variant_created_1', checkpointId: 'c'.repeat(241) } },
    { label: 'extra response field', reply: { kind: 'created', variantId: 'variant_created_1', checkpointId: 'variant_base_checkpoint', actor: 'unexpected-authority' } },
  ])('rejects create acknowledgement with $label', ({ reply }) => {
    expect(HumanVariantCreatedResponseSchema.safeParse(reply).success).toBe(false);
  });
  it.each([
    { label: 'non-string checkpoint ID', reply: { kind: 'edit', result: { status: 'committed', checkpointId: 42 } } },
    { label: 'empty transaction ID', reply: { kind: 'edit', result: { status: 'committed', transactionId: '' } } },
    { label: 'negative revision', reply: { kind: 'edit', result: { status: 'committed', revision: -1 } } },
    { label: 'fractional revision', reply: { kind: 'edit', result: { status: 'committed', revision: 0.5 } } },
    { label: 'unsafe revision', reply: { kind: 'edit', result: { status: 'committed', revision: Number.MAX_SAFE_INTEGER + 1 } } },
    { label: 'non-text diagnostic', reply: { kind: 'edit', result: { status: 'conflict', message: 42 } } },
    { label: 'non-boolean retryability', reply: { kind: 'edit', result: { status: 'conflict', conflict: { retryable: 'yes' } } } },
    { label: 'non-array conflicts', reply: { kind: 'edit', result: { status: 'committed', conflicts: 'Lyrics' } } },
    { label: 'non-text conflict entry', reply: { kind: 'edit', result: { status: 'committed', conflicts: [42] } } },
    { label: 'unknown result field', reply: { kind: 'edit', result: { status: 'committed', actor: 'unexpected-authority' } } },
    { label: 'unknown envelope field', reply: { kind: 'edit', result: { status: 'committed' }, actor: 'unexpected-authority' } },
  ])('rejects edit acknowledgement with $label', ({ reply }) => {
    expect(HumanVariantEditResponseSchema.safeParse(reply).success).toBe(false);
  });
});

describe('trusted human named-variant actions', () => {
  let root: string;
  let audio: AudioEngineController;
  let journal: RecoveryJournal;
  let projects: ProjectService;
  let projectId: string;
  const evidenceRoot = process.env.AIMUSE_HUMAN_VARIANT_API_EVIDENCE_DIR;

  beforeEach(async () => {
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true });
    root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'human-variants-'));
    audio = new AudioEngineController();
    vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native engine start is outside this source fixture.'));
    journal = new RecoveryJournal(join(root, 'recovery'));
    projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!;
  });

  afterEach(async () => {
    expect(audio.start).not.toHaveBeenCalled(); await audio.stop(); vi.restoreAllMocks();
    if (!evidenceRoot) await rm(root, { recursive: true, force: true });
  });

  function transaction(operations: ProjectOperation[]): ProjectTransaction {
    return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Human variant fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations };
  }

  function projectFrame(project = projects.getProject(projectId)!) {
    return { projectId: project.id, createdAt: project.createdAt, revision: project.revision };
  }

  function variantFrame(variant: Variant) {
    return { variantId: variant.id, createdAt: variant.createdAt, revision: variant.revision, status: variant.status, baseCheckpointId: variant.baseCheckpointId, snapshotAssetId: variant.snapshotAssetId, projectRevision: variant.projectRevision };
  }

  async function manage(request: unknown): Promise<HumanVariantResponse> {
    const service = projects as ProjectService & { manageHumanVariants?: (request: unknown) => Promise<HumanVariantResponse> };
    expect(service.manageHumanVariants, 'human desktop variant route is present').toBeTypeOf('function');
    const response = await service.manageHumanVariants!(request);
    if (response.kind === 'created') expect(HumanVariantCreatedResponseSchema.safeParse(response).success, 'actual producer created response matches the internal envelope').toBe(true);
    if (response.kind === 'edit') expect(HumanVariantEditResponseSchema.safeParse(response).success, 'actual producer edit response matches the internal envelope').toBe(true);
    if (response.kind === 'comparison') expect(HumanVariantComparisonSummarySchema.safeParse(response.comparison).success, 'actual producer comparison matches its required review summary').toBe(true);
    return response;
  }

  async function prepared() {
    const { variantId } = await projects.createBranch(projectId, 'Human alternate');
    expect(await projects.applyBranch(variantId, transaction([{ kind: 'project.rename', name: 'Alternate arrangement' }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    return variantId;
  }

  function request(action: 'compare' | 'merge' | 'rename' | 'discard', variantId: string) {
    const project = projects.getProject(projectId)!;
    return { action, expectedProject: projectFrame(project), expectedVariant: variantFrame(project.variants[variantId]) };
  }

  async function install(project: AIMuseProject) {
    const saved = await saveProjectFolder(project, join(root, createId('installed')), { appVersion: 'test', resolveAssetSource: async asset => projects.getAssetSource(projectId, asset.id) });
    expect(saved.warnings).toEqual([]); expect(await projects.open([saved.projectPath])).toEqual({ opened: [projectId], warnings: [] });
  }

  async function snapshotBytes() {
    const project = projects.getProject(projectId)!;
    const snapshots: Record<string, string> = {};
    for (const asset of Object.values(project.assets)) if (asset.kind === 'checkpoint') {
      const source = projects.getAssetSource(projectId, asset.id)!;
      snapshots[asset.id] = createHash('sha256').update(await readFile(source)).digest('hex');
    }
    return snapshots;
  }

  async function expectConflict(value: unknown, message?: string) {
    const before = projects.getProject(projectId); const prepare = vi.spyOn(audio, 'prepareProject'); const append = vi.spyOn(journal, 'appendTransaction');
    expect(await manage(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict', ...(message ? { message } : {}) } });
    expect(projects.getProject(projectId)).toEqual(before); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled();
  }

  it('creates a trimmed named variant with a human checkpoint and exact captured base', async () => {
    const before = projects.getProject(projectId)!;
    const response = await manage({ action: 'create', expectedProject: projectFrame(before), name: '  Human alternate  ' });
    expect(response).toMatchObject({ kind: 'created' }); if (response.kind !== 'created') throw new Error('Expected created variant.');
    const main = projects.getProject(projectId)!; const variant = main.variants[response.variantId]; const checkpoint = main.checkpoints[response.checkpointId];
    expect(variant).toMatchObject({ name: 'Human alternate', status: 'active', revision: 0, projectRevision: before.revision, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id, baseCheckpointId: checkpoint.id, snapshotAssetId: checkpoint.snapshotAssetId });
    expect(checkpoint).toMatchObject({ name: 'Branch base: Human alternate', automatic: false, createdBy: HUMAN_ACTOR.id });
    expect(await projects.getBranch(variant.id)).toMatchObject({ id: projectId, name: before.name, revision: before.revision });
    expect(Object.keys(await snapshotBytes())).toHaveLength(1);
  });

  it('compares without project/history/graph writes and returns a merge capture for that owner', async () => {
    const variantId = await prepared(); const before = projects.getProject(projectId); const bytes = await snapshotBytes();
    const prepare = vi.spyOn(audio, 'prepareProject'); const append = vi.spyOn(journal, 'appendTransaction');
    const response = await manage(request('compare', variantId));
    expect(response).toMatchObject({ kind: 'comparison', comparison: { variantId, rootChanges: { name: { branchChanged: true, mainChanged: false, conflict: false } }, conflicts: [], comparisonCapture: { projectId, variantId, projectRevision: before!.revision } } });
    expect(projects.getProject(projectId)).toEqual(before); expect(await snapshotBytes()).toEqual(bytes); expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled();
  });

  it('merges only the explicit current comparison with human history and retained snapshots', async () => {
    const variantId = await prepared(); const compared = await manage(request('compare', variantId));
    if (compared.kind !== 'comparison') throw new Error('Expected comparison.');
    const bytes = await snapshotBytes();
    expect(await manage({ ...request('merge', variantId), expectedComparison: compared.comparison.comparisonCapture })).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    expect(projects.getProject(projectId)).toMatchObject({ name: 'Alternate arrangement', variants: { [variantId]: { status: 'merged', updatedBy: HUMAN_ACTOR.id } } });
    expect(await snapshotBytes()).toEqual(bytes); expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' });
    expect(projects.getProject(projectId)!.variants[variantId].status).toBe('active'); expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' });
    expect(projects.getProject(projectId)!.variants[variantId].status).toBe('merged');
  });

  it('renames only variant metadata with ordinary human undo/redo and unchanged proposal/snapshots', async () => {
    const variantId = await prepared(); const proposal = await projects.getBranch(variantId); const bytes = await snapshotBytes(); const before = projects.getProject(projectId)!;
    expect(await manage({ ...request('rename', variantId), name: '  Better chorus  ' })).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const after = projects.getProject(projectId)!;
    expect(after.name).toBe(before.name); expect(after.variants[variantId]).toMatchObject({ name: 'Better chorus', revision: before.variants[variantId].revision + 1, updatedBy: HUMAN_ACTOR.id, status: 'active' });
    expect(await projects.getBranch(variantId)).toEqual(proposal); expect(await snapshotBytes()).toEqual(bytes);
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!.variants[variantId].name).toBe('Human alternate');
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect(projects.getProject(projectId)!.variants[variantId].name).toBe('Better chorus');
  });

  it('discards an active variant reversibly without deleting either snapshot', async () => {
    const variantId = await prepared(); const before = projects.getProject(projectId)!; const bytes = await snapshotBytes();
    expect(await manage(request('discard', variantId))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    expect(projects.getProject(projectId)!.variants[variantId]).toMatchObject({ ...before.variants[variantId], status: 'discarded', revision: before.variants[variantId].revision + 1, updatedBy: HUMAN_ACTOR.id, updatedAt: expect.any(String) });
    expect(await projects.getBranch(variantId)).toBeUndefined(); expect(await snapshotBytes()).toEqual(bytes);
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect(await projects.getBranch(variantId)).toMatchObject({ name: 'Alternate arrangement' });
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' }); expect(await snapshotBytes()).toEqual(bytes);
  });

  const malformed: Array<[string, (value: Record<string, unknown>) => unknown]> = [
    ['null', () => null], ['unknown action', value => ({ ...value, action: 'delete' })],
    ['forged actor', value => ({ ...value, actor: { id: 'forged', kind: 'agent' } })], ['extra field', value => ({ ...value, overwrite: true })],
    ['blank name', value => ({ ...value, name: '   ' })], ['overlong name', value => ({ ...value, name: 'x'.repeat(201) })],
    ['missing frame', value => ({ action: value.action, name: value.name })], ['invalid timestamp', value => ({ ...value, expectedProject: { ...(value.expectedProject as object), createdAt: 'yesterday' } })],
    ['unsafe revision', value => ({ ...value, expectedProject: { ...(value.expectedProject as object), revision: Number.MAX_SAFE_INTEGER + 1 } })],
    ['negative revision', value => ({ ...value, expectedProject: { ...(value.expectedProject as object), revision: -1 } })],
    ['extra frame field', value => ({ ...value, expectedProject: { ...(value.expectedProject as object), path: '/forged' } })],
    ['variant on create', value => ({ ...value, expectedVariant: {} })],
  ];

  it.each(malformed)('rejects malformed %s before calling any variant producer', async (_name, change) => {
    const create = vi.spyOn(projects, 'createBranch'); const checkpoint = vi.spyOn(projects, 'createCheckpoint'); const compare = vi.spyOn(projects, 'compareBranch'); const merge = vi.spyOn(projects, 'mergeBranch'); const edit = vi.spyOn(projects, 'applyDerived');
    await expectConflict(change({ action: 'create', expectedProject: projectFrame(), name: 'Safe alternate' }), 'Invalid named-variant request.');
    for (const spy of [create, checkpoint, compare, merge, edit]) expect(spy).not.toHaveBeenCalled();
  });

  it.each(['compare', 'merge', 'rename', 'discard'] as const)('rejects invalid fields on %s before domain execution', async action => {
    const variantId = await prepared(); const capture = (await projects.compareBranch(variantId)).comparisonCapture;
    const valid = { ...request(action, variantId), ...(action === 'rename' ? { name: 'Safe name' } : {}), ...(action === 'merge' ? { expectedComparison: capture } : {}) };
    const compare = vi.spyOn(projects, 'compareBranch'); const merge = vi.spyOn(projects, 'mergeBranch'); const edit = vi.spyOn(projects, 'applyDerived');
    await expectConflict({ ...valid, ...(action === 'rename' ? { expectedComparison: capture } : { name: 'Unallowed' }) }, 'Invalid named-variant request.');
    for (const spy of [compare, merge, edit]) expect(spy).not.toHaveBeenCalled();
  });

  it('requires a strict valid comparison on merge and checks its IDs/revisions against the observed owner', async () => {
    const variantId = await prepared(); const value = request('merge', variantId); const capture = (await projects.compareBranch(variantId)).comparisonCapture;
    await expectConflict(value, 'Invalid named-variant request.');
    await expectConflict({ ...value, expectedComparison: { ...capture, extra: true } }, 'Invalid named-variant request.');
    await expectConflict({ ...value, expectedComparison: { ...capture, variantId: 'foreign-variant' } });
    await expectConflict({ ...value, expectedComparison: { ...capture, projectRevision: capture.projectRevision + 1 } });
  });

  it.each(['create', 'compare', 'merge', 'rename', 'discard'] as const)('rejects an outdated project revision for %s', async action => {
    const variantId = await prepared();
    const value = action === 'create' ? { action, expectedProject: projectFrame(), name: 'Captured base' } : { ...request(action, variantId), ...(action === 'rename' ? { name: 'Captured name' } : {}), ...(action === 'merge' ? { expectedComparison: (await projects.compareBranch(variantId)).comparisonCapture } : {}) };
    expect(await projects.apply(transaction([{ kind: 'project.rename', name: 'Later main edit' }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    await expectConflict(value, 'Project changed. Observe the current project before retrying.');
  });

  it('rejects a same-revision reopened project with another creation identity', async () => {
    const variantId = await prepared(); const value = request('discard', variantId); const replacement = projects.getProject(projectId)!;
    replacement.createdAt = '2030-01-02T03:04:05.000Z'; await install(replacement);
    await expectConflict(value, 'Project changed. Observe the current project before retrying.');
  });

  it.each(['createdAt', 'baseCheckpointId', 'snapshotAssetId', 'projectRevision', 'revision'] as const)('rejects a changed variant %s despite a refreshed project frame', async field => {
    const variantId = await prepared(); const value = request('discard', variantId); const replacement = projects.getProject(projectId)!; const variant = replacement.variants[variantId];
    if (field === 'createdAt') variant.createdAt = '2030-02-03T04:05:06.000Z';
    else if (field === 'baseCheckpointId') {
      const { checkpointId } = await projects.createCheckpoint(projectId, 'Replacement base');
      const current = projects.getProject(projectId)!; replacement.assets = current.assets; replacement.checkpoints = current.checkpoints; variant.baseCheckpointId = checkpointId;
    } else if (field === 'snapshotAssetId') variant.snapshotAssetId = replacement.checkpoints[variant.baseCheckpointId].snapshotAssetId;
    else variant[field] += 1;
    await install(replacement);
    await expectConflict({ ...value, expectedProject: projectFrame() }, 'Variant changed. Observe the current variant before retrying.');
  });

  it.each(['merged', 'discarded'] as const)('rejects terminal %s variants without changing their history', async status => {
    const variantId = await prepared(); const value = request('rename', variantId);
    expect(await projects.apply(transaction([{ kind: 'variant.update', variantId, changes: { status } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    await expectConflict({ ...value, expectedProject: projectFrame(), name: 'Rejected terminal rename' }, 'Variant changed. Observe the current variant before retrying.');
    await expectConflict({ ...request('discard', variantId) }, 'Invalid named-variant request.');
  });

  it('does not find a variant in another project when its ID is supplied with the wrong owner', async () => {
    const variantId = await prepared(); const value = request('discard', variantId);
    const other = await projects.create({ kind: 'song', name: 'Other owner' });
    await expectConflict({ ...value, expectedProject: projectFrame(other.activeProject!) });
  });

  it.each(['create', 'rename', 'discard'] as const)('preserves the captured %s request across a held main mutation lane', async action => {
    const variantId = await prepared();
    const value = action === 'create' ? { action, expectedProject: projectFrame(), name: 'Captured create' } : { ...request(action, variantId), ...(action === 'rename' ? { name: 'Captured rename' } : {}) };
    const before = projects.getProject(projectId)!; let release!: () => void; let entered!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; }); const started = new Promise<void>(resolve => { entered = resolve; }); const original = audio.prepareProject.bind(audio);
    vi.spyOn(audio, 'prepareProject').mockImplementationOnce(async project => { entered(); await held; return original(project); });
    const first = projects.apply(transaction([{ kind: 'project.rename', name: 'Held main revision' }]), HUMAN_ACTOR); await started;
    let pending: Promise<HumanVariantResponse>;
    try { pending = manage(value); value.expectedProject.revision = before.revision + 1; } finally { release(); }
    // Caller mutation cannot silently rebase the copied request.
    expect(await first).toMatchObject({ status: 'committed' });
    expect(await pending).toMatchObject({ kind: 'edit', result: { status: 'conflict', message: 'Project changed. Observe the current project before retrying.' } });
    const after = projects.getProject(projectId)!; expect(after.variants[variantId]).toEqual(before.variants[variantId]); expect(after.checkpoints).toEqual(before.checkpoints);
  });

  it('checks the captured checkpoint base inside the producer lane before writing a snapshot', async () => {
    const expected = projectFrame(); expect(await projects.apply(transaction([{ kind: 'project.rename', name: 'Later checkpoint base' }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    const before = projects.getProject(projectId)!; const prepare = vi.spyOn(audio, 'prepareProject');
    const checkpoint = projects.createCheckpoint as unknown as (id: string, name: string, actor: typeof HUMAN_ACTOR, automatic: boolean, frame: typeof expected) => ReturnType<ProjectService['createCheckpoint']>;
    await expect(checkpoint.call(projects, projectId, 'Captured checkpoint', HUMAN_ACTOR, false, expected)).rejects.toThrow('Project changed. Observe the current project before retrying.');
    expect(projects.getProject(projectId)).toEqual(before); expect(prepare).not.toHaveBeenCalled();
  });

  it('keeps a checkpoint but rejects branch registration after root identity replacement', async () => {
    const expected = projectFrame(); const original = projects.createCheckpoint.bind(projects); let retainedCheckpoint: string | undefined;
    vi.spyOn(projects, 'createCheckpoint').mockImplementationOnce(async (...args) => {
      const created = await original(...args); retainedCheckpoint = created.checkpointId;
      const replacement = projects.getProject(projectId)!; replacement.createdAt = '2030-03-04T05:06:07.000Z'; await install(replacement); return created;
    });
    expect(await manage({ action: 'create', expectedProject: expected, name: 'Identity-safe proposal' })).toMatchObject({ kind: 'edit', result: { status: 'conflict', message: 'Project changed. Observe the current project before retrying.' } });
    const after = projects.getProject(projectId)!; expect(Object.keys(after.variants)).toHaveLength(0); expect(after.checkpoints[retainedCheckpoint!]).toBeDefined(); expect(Object.keys(await snapshotBytes())).toHaveLength(1);
  });

  it('retains the explicitly captured checkpoint base when an unrelated main revision arrives before registration', async () => {
    const before = projects.getProject(projectId)!; const original = projects.createCheckpoint.bind(projects);
    vi.spyOn(projects, 'createCheckpoint').mockImplementationOnce(async (...args) => {
      const created = await original(...args); expect(await projects.apply(transaction([{ kind: 'project.rename', name: 'Main after captured base' }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); return created;
    });
    const response = await manage({ action: 'create', expectedProject: projectFrame(before), name: 'Captured alternate' });
    expect(response).toMatchObject({ kind: 'created' }); if (response.kind !== 'created') throw new Error('Expected created.');
    expect(projects.getProject(projectId)!.name).toBe('Main after captured base'); expect(await projects.getBranch(response.variantId)).toMatchObject({ name: before.name, revision: before.revision });
  });

  it('reports an unconfirmed compound creation honestly and preserves its committed checkpoint', async () => {
    const edit = projects.applyDerived.bind(projects);
    vi.spyOn(projects, 'applyDerived').mockImplementationOnce(async () => { throw new Error('Fixture registration failure.'); });
    const response = await manage({ action: 'create', expectedProject: projectFrame(), name: 'Retained base on failure' });
    expect(response).toMatchObject({ kind: 'edit', result: { status: 'engine-error', message: 'Variant action was not confirmed. Check the current values before retrying.' } });
    expect(Object.keys(projects.getProject(projectId)!.variants)).toHaveLength(0); expect(Object.keys(projects.getProject(projectId)!.checkpoints)).toHaveLength(1); expect(Object.keys(await snapshotBytes())).toHaveLength(1);
    vi.mocked(projects.applyDerived).mockImplementation(edit);
  });

  it('publishes exactly one trusted IPC route and a typed frozen preload method without executing Electron', async () => {
    const sourceRoot = join(import.meta.dirname, '../..');
    const [contracts, preload, main] = await Promise.all(['src/common/contracts.ts', 'src/preload/preload.ts', 'src/main/main.ts'].map(path => readFile(join(sourceRoot, path), 'utf8')));
    expect(contracts).toContain('manageHumanVariants(request: HumanVariantRequest): Promise<HumanVariantResponse>');
    expect(contracts).toContain("manageHumanVariants: 'aimuse:variants:human'");
    expect(preload).toContain('manageHumanVariants: (request) => ipcRenderer.invoke(IPC.manageHumanVariants, request)');
    expect(preload).toContain('Object.freeze(api)');
    expect(main.match(/handle\(IPC\.manageHumanVariants,/g)).toHaveLength(1);
    expect(main).toContain('handle(IPC.manageHumanVariants, (request: unknown) => runtime.projects.manageHumanVariants(request))');
    expect(main).toContain('assertTrusted(event);return callback(...args);'.replace(';return', '; return'));
  });
});
