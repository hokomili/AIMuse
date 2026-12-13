import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, HUMAN_ACTOR, nowIso, type AIMuseProject, type ProjectOperation, type ProjectTransaction, type Variant } from '@aimuse/core';
import { HumanVariantRequestSchema, type HumanVariantResponse } from '../../src/common/human-variants';
import * as removalModel from '../../src/renderer/variant-dialog-model';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

describe('trusted human inactive-variant removal', () => {
  let root: string;
  let audio: AudioEngineController;
  let journal: RecoveryJournal;
  let projects: ProjectService;
  let projectId: string;
  const evidenceRoot = process.env.AIMUSE_HUMAN_INACTIVE_VARIANT_REMOVAL_EVIDENCE_DIR;

  let caseName: string;
  let snapshots: Map<string, string>;

  beforeEach(async context => {
    caseName = `trusted human inactive-variant removal > ${context.task.name}`;
    snapshots = new Map();
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true });
    root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'human-inactive-variant-removal-'));
    audio = new AudioEngineController();
    vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native engine start is outside this source fixture.'));
    journal = new RecoveryJournal(join(root, 'recovery'));
    projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!;
  });

  afterEach(async () => {
    await snapshotBytes();
    const retainedSnapshots = await Promise.all([...snapshots].map(async ([id, path]) => {
      const bytes = await readFile(path); return { id, path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    }));
    const evidence = { caseName, root, noNativeStart: vi.mocked(audio.start).mock.calls.length === 0, retainedSnapshots };
    await writeFile(join(root, 'case-evidence.json'), JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
    if (evidenceRoot) {
      const pointer = join(evidenceRoot, 'case-pointer-' + createHash('sha256').update(caseName).digest('hex') + '.json');
      await writeFile(pointer, JSON.stringify({ caseName, path: join(root, 'case-evidence.json') }) + '\n', { flag: 'wx' });
    }
    expect(audio.start).not.toHaveBeenCalled(); await audio.stop(); vi.restoreAllMocks();
    if (!evidenceRoot) await rm(root, { recursive: true, force: true });
  });

  function transaction(operations: ProjectOperation[]): ProjectTransaction {
    return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Human variant fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations };
  }

  function projectFrame(project = projects.getProject(projectId)!) {
    return { projectId: project.id, createdAt: project.createdAt, revision: project.revision };
  }


  type FixtureInternals = {
    projects: Map<string, AIMuseProject>;
    branches: Map<string, unknown>;
    mutateProject<T>(id: string, action: () => Promise<T>): Promise<T>;
  };
  const internals = () => projects as unknown as FixtureInternals;
  const main = () => projects.getProject(projectId)!;
  const replace = (project: AIMuseProject) => internals().projects.set(projectId, project);

  function manage(value: unknown): Promise<HumanVariantResponse> {
    return projects.manageHumanVariants(value);
  }

  async function snapshotBytes() {
    const current = main();
    for (const asset of Object.values(current.assets)) if (asset.kind === 'checkpoint') {
      const path = projects.getAssetSource(projectId, asset.id);
      if (path) snapshots.set(asset.id, path);
    }
    const values: Record<string, string> = {};
    for (const [id, path] of snapshots) values[id] = createHash('sha256').update(await readFile(path)).digest('hex');
    return values;
  }

  async function prepared(name = 'Human alternate') {
    const { variantId } = await projects.createBranch(projectId, name);
    expect(await projects.applyBranch(variantId, transaction([{ kind: 'project.rename', name: 'Alternate arrangement' }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    await snapshotBytes();
    return variantId;
  }

  async function ready(status: 'merged' | 'discarded' = 'discarded', snapshot: 'none' | 'base' | 'separate' = 'separate') {
    const variantId = await prepared();
    expect(await projects.apply(transaction([{ kind: 'variant.update', variantId, changes: { status } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    if (snapshot !== 'separate') {
      const current = main();
      if (snapshot === 'none') delete current.variants[variantId].snapshotAssetId;
      else current.variants[variantId].snapshotAssetId = current.checkpoints[current.variants[variantId].baseCheckpointId].snapshotAssetId;
      replace(current);
    }
    return variantId;
  }

  function request(variantId: string) {
    const current = main();
    return { action: 'remove', expectedProject: projectFrame(current), expectedProjectName: current.name, expectedVariant: structuredClone(current.variants[variantId]), retention: 'preserve-snapshots' };
  }

  async function expectConflict(value: unknown, message?: string) {
    const before = main(), bytes = await snapshotBytes();
    const prepare = vi.spyOn(audio, 'prepareProject'), append = vi.spyOn(journal, 'appendTransaction');
    expect(await manage(value)).toMatchObject({ kind: 'edit', result: { status: 'conflict', ...(message ? { message } : {}) } });
    expect(main()).toEqual(before); expect(await snapshotBytes()).toEqual(bytes);
    expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled();
  }

  function stripEntityUpdates(value: Variant) {
    return Object.fromEntries(Object.entries(value).filter(([key]) => !['revision', 'updatedAt', 'updatedBy'].includes(key)));
  }

  it('[541 baseline] accepts the strict five-field trusted inactive-removal request', async () => {
    const id = await ready(); expect(HumanVariantRequestSchema.safeParse(request(id)).success).toBe(true);
  });

  it('[541 baseline] exposes a detached inactive-removal capture producer', () => {
    expect((removalModel as unknown as Record<string, unknown>).captureInactiveVariantRemovalDraft).toBeTypeOf('function');
  });

  it.each(['merged', 'discarded'] as const)('removes only the %s descriptor for all optional snapshot layouts and preserves bytes', async status => {
    for (const layout of ['none', 'base', 'separate'] as const) {
      const id = await ready(status, layout), peerId = await prepared('Retained peer');
      const before = main(), original = before.variants[id], bytes = await snapshotBytes();
      const append = vi.spyOn(journal, 'appendTransaction'), checkpoint = vi.spyOn(projects, 'createCheckpoint');
      const response = await manage(request(id));
      expect(response).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
      const after = main(); expect(after.variants[id]).toBeUndefined(); expect(after.variants[peerId]).toEqual(before.variants[peerId]);
      expect(after.checkpoints).toEqual(before.checkpoints); expect(after.assets).toEqual(before.assets);
      const retainedMain = (project: AIMuseProject) => Object.fromEntries(Object.entries(project).filter(([key]) => !['variants', 'revision', 'updatedAt', 'dirty', 'activity'].includes(key)));
      expect(retainedMain(after)).toEqual(retainedMain(before));
      expect(after.activity.slice(0, -1)).toEqual(before.activity); expect(after.activity.at(-1)?.actor).toEqual(HUMAN_ACTOR); expect(after.dirty).toBe(true); expect(await snapshotBytes()).toEqual(bytes); expect(checkpoint).not.toHaveBeenCalled();
      expect(append).toHaveBeenCalledTimes(1);
      const edit = append.mock.calls[0][1];
      expect(edit.actor).toEqual(HUMAN_ACTOR); expect(edit.projectId).toBe(projectId); expect(edit.checkpointPolicy).toBe('none');
      expect(edit.operations).toEqual([{ kind: 'variant.delete', variantId: id, expectedRevision: original.revision, expectedCreatedAt: original.createdAt, expectedStatus: status, retention: 'preserve-snapshots' }]);
      expect(Object.keys(edit.operations[0]).sort()).toEqual(['expectedCreatedAt', 'expectedRevision', 'expectedStatus', 'kind', 'retention', 'variantId']);
      expect(edit.clientOperationId).toMatch(/^human-inactive-variant-remove/); expect(edit.id).not.toBe(edit.clientOperationId);
      expect(internals().branches.has(id)).toBe(false);
      append.mockRestore(); checkpoint.mockRestore();
    }
  });

  it.each(['merged', 'discarded'] as const)('restores the complete %s record on Undo and removes it again on Redo', async status => {
    const id = await ready(status), before = main(), original = before.variants[id], bytes = await snapshotBytes();
    expect(await manage(request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' });
    const undone = main(); expect(stripEntityUpdates(undone.variants[id])).toEqual(stripEntityUpdates(original));
    expect(undone.variants[id].revision).toBeGreaterThan(original.revision); expect(undone.variants[id].updatedBy).toBe(HUMAN_ACTOR.id);
    expect(undone.checkpoints).toEqual(before.checkpoints); expect(undone.assets).toEqual(before.assets); expect(await snapshotBytes()).toEqual(bytes);
    expect(await projects.redo(projectId)).toMatchObject({ status: 'committed' });
    expect(main().variants[id]).toBeUndefined(); expect(main().checkpoints).toEqual(before.checkpoints); expect(main().assets).toEqual(before.assets); expect(await snapshotBytes()).toEqual(bytes);
  });

  it('emits fresh HUMAN transaction identities for separate removals', async () => {
    const one = await ready(), two = await ready('merged'), append = vi.spyOn(journal, 'appendTransaction');
    expect(await manage(request(one))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    expect(await manage(request(two))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    const edits = append.mock.calls.map(call => call[1]);
    expect(new Set(edits.map(edit => edit.id)).size).toBe(2); expect(new Set(edits.map(edit => edit.clientOperationId)).size).toBe(2);
    expect(edits.every(edit => edit.actor.id === HUMAN_ACTOR.id && edit.operations.length === 1)).toBe(true);
  });

  it('accepts a retained 500-character name without truncating the observed original', async () => {
    const id = await ready(), current = main(); current.variants[id].name = 'x'.repeat(500); replace(current);
    const capture = removalModel.captureInactiveVariantRemovalDraft(main(), id)!;
    expect(capture.original.name).toHaveLength(500); expect(await manage(request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
  });

  const malformed: Array<[string, (value: ReturnType<typeof request>) => unknown]> = [
    ['null', () => null], ['unknown action', value => ({ ...value, action: 'delete' })],
    ['actor', value => ({ ...value, actor: { id: 'forged', kind: 'agent' } })],
    ['raw operations', value => ({ ...value, operations: [{ kind: 'variant.delete' }] })],
    ['cleanup policy', value => ({ ...value, retention: 'delete-snapshots' })],
    ['missing retention', value => Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'retention'))],
    ['missing project name', value => Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'expectedProjectName'))],
    ['missing project frame', value => Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'expectedProject'))],
    ['extra project frame', value => ({ ...value, expectedProject: { ...value.expectedProject, owner: 'forged' } })],
    ['invalid creation time', value => ({ ...value, expectedProject: { ...value.expectedProject, createdAt: 'yesterday' } })],
    ['unsafe project revision', value => ({ ...value, expectedProject: { ...value.expectedProject, revision: Number.MAX_SAFE_INTEGER + 1 } })],
    ['active original', value => ({ ...value, expectedVariant: { ...value.expectedVariant, status: 'active' } })],
    ['extra original field', value => ({ ...value, expectedVariant: { ...value.expectedVariant, purge: true } })],
    ['partial original', value => ({ ...value, expectedVariant: { id: value.expectedVariant.id, status: value.expectedVariant.status } })],
    ['oversize original name', value => ({ ...value, expectedVariant: { ...value.expectedVariant, name: 'x'.repeat(501) } })],
  ];
  it.each(malformed)('rejects malformed %s before effects', async (_name, change) => {
    const id = await ready(); await expectConflict(change(request(id)), 'Invalid named-variant request.');
  });

  it.each(['merged', 'discarded'] as const)('rejects a stale project revision for %s removal', async status => {
    const id = await ready(status), value = request(id);
    expect(await projects.apply(transaction([{ kind: 'project.rename', name: 'Changed Main' }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    await expectConflict(value, 'Project changed. Observe the current project before retrying.');
  });

  it.each(['createdAt', 'name', 'missing owner', 'other owner'] as const)('rejects a changed project %s before effects', async field => {
    const id = await ready(), value = request(id), current = main();
    if (field === 'createdAt') { current.createdAt = '2030-01-02T03:04:05.000Z'; replace(current); }
    else if (field === 'name') { current.name = 'Replaced name'; replace(current); }
    else if (field === 'missing owner') value.expectedProject.projectId = 'closed-owner';
    else {
      const other = await projects.create({ kind: 'song', name: 'Other owner' }); value.expectedProject = projectFrame(other.activeProject!); value.expectedProjectName = other.activeProject!.name;
    }
    await expectConflict(value);
  });

  const changedOriginal: Array<[string, (project: AIMuseProject, id: string) => void]> = [
    ['id', (project, id) => { project.variants[id].id = 'another-record'; }],
    ['revision', (project, id) => { project.variants[id].revision += 1; }],
    ['createdAt', (project, id) => { project.variants[id].createdAt = '2030-01-02T03:04:05.000Z'; }],
    ['updatedAt', (project, id) => { project.variants[id].updatedAt = '2030-02-03T04:05:06.000Z'; }],
    ['createdBy', (project, id) => { project.variants[id].createdBy = 'another-creator'; }],
    ['updatedBy', (project, id) => { project.variants[id].updatedBy = 'another-editor'; }],
    ['name', (project, id) => { project.variants[id].name = 'Another retained name'; }],
    ['baseCheckpointId', (project, id) => { project.variants[id].baseCheckpointId = 'unavailable-base'; }],
    ['snapshotAssetId', (project, id) => { project.variants[id].snapshotAssetId = project.checkpoints[project.variants[id].baseCheckpointId].snapshotAssetId; }],
    ['snapshot presence', (project, id) => { delete project.variants[id].snapshotAssetId; }],
    ['projectRevision', (project, id) => { project.variants[id].projectRevision += 1; }],
    ['status', (project, id) => { project.variants[id].status = 'merged'; }],
  ];
  it.each(changedOriginal)('rejects changed original %s at the same project revision', async (_field, change) => {
    const id = await ready(), value = request(id), current = main(); change(current, id); replace(current);
    await expectConflict(value, 'Inactive variant changed. Observe the current variant before removing it.');
  });

  it.each(['base checkpoint', 'base asset', 'current asset', 'target entry'] as const)('refuses a missing %s and keeps retained files', async subject => {
    const id = await ready(), value = request(id), current = main(), original = current.variants[id], checkpoint = current.checkpoints[original.baseCheckpointId];
    if (subject === 'base checkpoint') delete current.checkpoints[checkpoint.id];
    else if (subject === 'base asset') delete current.assets[checkpoint.snapshotAssetId];
    else if (subject === 'current asset') delete current.assets[original.snapshotAssetId!];
    else delete current.variants[id];
    replace(current);
    expect(removalModel.captureInactiveVariantRemovalDraft(main(), id)).toBeUndefined();
    await expectConflict(value, 'Inactive variant changed. Observe the current variant before removing it.');
  });

  it('does not allow removing an active descriptor or create an active capture', async () => {
    const id = await prepared(); expect(removalModel.captureInactiveVariantRemovalDraft(main(), id)).toBeUndefined();
    await expectConflict(request(id), 'Invalid named-variant request.');
  });

  it('captures five detached draft fields and emits only the strict five-field packet', async () => {
    const id = await ready(), project = main(), variant = project.variants[id];
    const capture = removalModel.captureInactiveVariantRemovalDraft(project, id)!;
    expect(Object.keys(capture).sort()).toEqual(['expectedProject', 'observedProject', 'observedState', 'original', 'projectName']);
    expect(capture.observedProject).toBe(project); expect(capture.original).toEqual(variant); expect(capture.original).not.toBe(variant);
    expect(removalModel.currentInactiveVariantRemovalDraft(capture, project, variant)).toBe(true);
    const packet = removalModel.inactiveVariantRemovalDraft(capture, project, variant);
    if (packet.action !== 'remove') throw new Error('Expected inactive removal.');
    expect(Object.keys(packet).sort()).toEqual(['action', 'expectedProject', 'expectedProjectName', 'expectedVariant', 'retention']);
    expect(packet.expectedVariant).toEqual(variant); expect(packet.expectedVariant).not.toBe(capture.original); expect(packet.expectedProject).not.toBe(capture.expectedProject);
    packet.expectedVariant.name = 'Caller-only edit'; packet.expectedProject.revision += 1;
    expect(capture.original.name).toBe(variant.name); expect(capture.expectedProject.revision).toBe(project.revision);
    expect(HumanVariantRequestSchema.safeParse({ ...packet, observedState: capture.observedState }).success).toBe(false);
  });

  it.each(['root replacement', 'target clone', 'missing target', 'missing capture', 'changed frame', 'changed capture original', 'changed capture name'] as const)('retires a model capture for %s', async change => {
    const id = await ready(), project = main(), capture = removalModel.captureInactiveVariantRemovalDraft(project, id)!;
    let owner = project, variant: Variant | undefined = project.variants[id], value: typeof capture | undefined = capture;
    if (change === 'root replacement') { owner = structuredClone(project); variant = owner.variants[id]; }
    else if (change === 'target clone') variant = structuredClone(variant!);
    else if (change === 'missing target') variant = undefined;
    else if (change === 'missing capture') value = undefined;
    else if (change === 'changed frame') capture.expectedProject.revision += 1;
    else if (change === 'changed capture original') capture.original.name = 'Forged original';
    else capture.projectName = 'Forged Main';
    expect(removalModel.currentInactiveVariantRemovalDraft(value, owner, variant)).toBe(false);
    if (value) expect(() => removalModel.inactiveVariantRemovalDraft(value!, owner, variant)).toThrow('Inactive variant changed.');
  });

  it.each(['Main name', 'Main creation', 'Main revision', 'Main settings', 'selected original', 'peer original'] as const)('retires a model capture after same-object %s mutation', async change => {
    const id = await ready(), peer = await prepared('Peer'), project = main(), capture = removalModel.captureInactiveVariantRemovalDraft(project, id)!;
    if (change === 'Main name') project.name = 'Changed Main';
    else if (change === 'Main creation') project.createdAt = '2030-01-02T03:04:05.000Z';
    else if (change === 'Main revision') project.revision += 1;
    else if (change === 'Main settings') project.settings.metronomeEnabled = !project.settings.metronomeEnabled;
    else if (change === 'selected original') project.variants[id].updatedBy = 'Other editor';
    else project.variants[peer].name = 'Changed peer';
    expect(removalModel.currentInactiveVariantRemovalDraft(capture, project, project.variants[id])).toBe(false);
    expect(() => removalModel.inactiveVariantRemovalDraft(capture, project, project.variants[id])).toThrow('Inactive variant changed.');
  });

  it.each(['Main', 'branch'] as const)('rejects a changed owner after waiting in the %s lane', async lane => {
    const id = await ready(), value = request(id), before = main(), bytes = await snapshotBytes();
    let entered!: () => void, release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
    const first = internals().mutateProject(lane === 'Main' ? projectId : 'branch:' + id, async () => { entered(); await held; });
    await started;
    const prepare = vi.spyOn(audio, 'prepareProject'), append = vi.spyOn(journal, 'appendTransaction');
    const pending = manage(value);
    try { replace(structuredClone(before)); } finally { release(); }
    await first;
    expect(await pending).toMatchObject({ kind: 'edit', result: { status: 'conflict', message: 'Project changed. Observe the current project before retrying.' } });
    expect(main()).toEqual(before); expect(internals().branches.has(id)).toBe(true); expect(await snapshotBytes()).toEqual(bytes);
    expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled();
  });

  it('keeps the parsed original packet detached from caller mutation across a held Main lane', async () => {
    const id = await ready(), value = request(id), original = structuredClone(value.expectedVariant);
    let entered!: () => void, release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
    const first = internals().mutateProject(projectId, async () => { entered(); await held; }); await started;
    const append = vi.spyOn(journal, 'appendTransaction'), pending = manage(value);
    try { value.expectedVariant.name = 'Caller-only mutation'; value.expectedProject.revision += 1; value.expectedProjectName = 'Caller-only Main'; value.retention = 'purge'; } finally { release(); }
    await first; expect(await pending).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    expect(append.mock.calls[0][1].label).toBe('Remove inactive variant: ' + original.name);
    expect(main().variants[id]).toBeUndefined();
  });

  it.each(['selected original', 'peer original', 'Main settings'] as const)('rejects in-place %s drift while queued without advancing the project revision', async change => {
    const id = await ready(), peer = await prepared('Peer'), mutable = main(); replace(mutable);
    const value = request(id), bytes = await snapshotBytes();
    let entered!: () => void, release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
    const first = internals().mutateProject('branch:' + id, async () => { entered(); await held; }); await started;
    const prepare = vi.spyOn(audio, 'prepareProject'), append = vi.spyOn(journal, 'appendTransaction'), pending = manage(value);
    try {
      if (change === 'selected original') mutable.variants[id].name = 'Changed original';
      else if (change === 'peer original') mutable.variants[peer].name = 'Changed peer';
      else mutable.settings.metronomeEnabled = !mutable.settings.metronomeEnabled;
    } finally { release(); }
    await first; expect(await pending).toMatchObject({ kind: 'edit', result: { status: 'conflict' } });
    expect(main()).toEqual(mutable); expect(main().revision).toBe(value.expectedProject.revision); expect(await snapshotBytes()).toEqual(bytes);
    expect(prepare).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled(); expect(internals().branches.has(id)).toBe(true);
  });

  it.each(['owner replacement', 'owner closed', 'selected original', 'peer original', 'Main settings'] as const)('aborts prepared removal after late %s drift', async change => {
    const id = await ready(), peer = await prepared('Peer'), mutable = main(); replace(mutable);
    const value = request(id), bytes = await snapshotBytes();
    let entered!: () => void, release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
    const originalPrepare = audio.prepareProject.bind(audio);
    const prepare = vi.spyOn(audio, 'prepareProject').mockImplementationOnce(async project => { entered(); await held; return originalPrepare(project); });
    const append = vi.spyOn(journal, 'appendTransaction'), commit = vi.spyOn(audio, 'commitPreparedProject'), abort = vi.spyOn(audio, 'abortPreparedProject');
    const pending = manage(value); await started;
    try {
      if (change === 'owner replacement') replace(structuredClone(mutable));
      else if (change === 'owner closed') internals().projects.delete(projectId);
      else if (change === 'selected original') mutable.variants[id].updatedBy = 'Changed late editor';
      else if (change === 'peer original') mutable.variants[peer] = { ...mutable.variants[peer], name: 'Changed late peer' };
      else mutable.settings = { ...mutable.settings, metronomeEnabled: !mutable.settings.metronomeEnabled };
    } finally { release(); }
    expect(await pending).toMatchObject({ kind: 'edit', result: { status: 'conflict' } });
    expect(prepare).toHaveBeenCalledTimes(1); expect(abort).toHaveBeenCalledTimes(1); expect(append).not.toHaveBeenCalled(); expect(commit).not.toHaveBeenCalled();
    if (change === 'owner closed') replace(mutable);
    expect(main().variants[id]).toBeDefined(); expect(main().revision).toBe(value.expectedProject.revision); expect(await snapshotBytes()).toEqual(bytes);
    expect(internals().branches.has(id)).toBe(true);
  });

  it.each(['graph preparation', 'journal append'] as const)('reports failed %s without deleting the descriptor, history or retained bytes', async failure => {
    const id = await ready(), before = main(), bytes = await snapshotBytes();
    const abort = vi.spyOn(audio, 'abortPreparedProject');
    if (failure === 'graph preparation') vi.spyOn(audio, 'prepareProject').mockRejectedValueOnce(new Error('Fixture graph failure.'));
    else vi.spyOn(journal, 'appendTransaction').mockRejectedValueOnce(new Error('Fixture journal failure.'));
    expect(await manage(request(id))).toMatchObject({ kind: 'edit', result: { status: 'engine-error' } });
    expect(main()).toEqual(before); expect(internals().branches.has(id)).toBe(true); expect(await snapshotBytes()).toEqual(bytes);
    if (failure === 'journal append') expect(abort).toHaveBeenCalledTimes(1);
  });

  it('supports descriptor removal and Undo when branch snapshot files are closed to branch reads', async () => {
    const id = await ready(), bytes = await snapshotBytes();
    const branch = vi.spyOn(projects, 'getBranch').mockRejectedValue(new Error('Closed branch reads.'));
    const compare = vi.spyOn(projects, 'compareBranch').mockRejectedValue(new Error('Closed comparison reads.'));
    expect(await manage(request(id))).toMatchObject({ kind: 'edit', result: { status: 'committed' } });
    expect(branch).not.toHaveBeenCalled(); expect(compare).not.toHaveBeenCalled(); expect(await snapshotBytes()).toEqual(bytes);
    expect(await projects.undo(projectId)).toMatchObject({ status: 'committed' }); expect(main().variants[id].status).toBe('discarded'); expect(await snapshotBytes()).toEqual(bytes);
  });
});
