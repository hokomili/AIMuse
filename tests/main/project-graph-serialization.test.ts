import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, createProject, HUMAN_ACTOR, nowIso, type ProjectTransaction } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { saveProjectFolder } from '../../src/main/persistence';
import * as persistence from '../../src/main/persistence';
import * as snapshotReader from '../../src/main/read-project-snapshot';
import { TransactionTraceStore } from '../../src/main/trace-store';

describe('shared prepared-project graph serialization', () => {
  let root: string; let audio: AudioEngineController; let journal: RecoveryJournal; let projects: ProjectService; let firstId: string; let secondId: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'aimuse-project-graph-serialization-')); audio = new AudioEngineController(); journal = new RecoveryJournal(join(root, 'recovery'));
    projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); firstId = projects.getActiveProjectId()!; secondId = (await projects.create({ kind: 'song', name: 'Second graph project', sampleRate: 48000, bpm: 120 })).activeProjectId!;
  });
  afterEach(async () => { vi.restoreAllMocks(); for (const held of projects.snapshot().locks) projects.releaseLock(held.id); await audio.stop(); await rm(root, { recursive: true, force: true }); });

  function rename(projectId: string, name: string): ProjectTransaction {
    return { id: createId('tx'), clientOperationId: createId('graph-edit'), projectId, actor: HUMAN_ACTOR, label: name, createdAt: nowIso(), checkpointPolicy: 'none', operations: [{ kind: 'project.rename', name }] };
  }

  it('keeps the prepared graph through its durable append while another project waits', async () => {
    let started!: () => void; let release!: () => void; const atAppend = new Promise<void>(resolve => { started = resolve; }); const gate = new Promise<void>(resolve => { release = resolve; });
    const append = journal.appendTransaction.bind(journal); vi.spyOn(journal, 'appendTransaction').mockImplementation(async (id, transaction) => { if (id === firstId) { started(); await gate; } return append(id, transaction); }); const prepare = vi.spyOn(audio, 'prepareProject');
    const first = projects.apply(rename(firstId, 'First durable graph edit')); await atAppend;
    const second = projects.apply(rename(secondId, 'Second durable graph edit')); await new Promise<void>(resolve => setImmediate(resolve));
    const secondPreparedBeforeRelease = prepare.mock.calls.some(([project]) => project.id === secondId); release(); const results = await Promise.all([first, second]);
    const recovered = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'recovered-traces')), audio }); await recovered.initialize();
    expect({ results, secondPreparedBeforeRelease, liveFirstName: projects.getProject(firstId)!.name, recoveredFirstName: recovered.getProject(firstId)!.name }).toMatchObject({ results: [{ status: 'committed' }, { status: 'committed' }], secondPreparedBeforeRelease: false, liveFirstName: 'First durable graph edit', recoveredFirstName: 'First durable graph edit' });
    expect(projects.getProject(secondId)!.name).toBe('Second durable graph edit'); expect(projects.getActiveProjectId()).toBe(secondId);
  });
  async function prepareCommand(kind: string, projectId: string): Promise<() => Promise<unknown>> {
    if (kind === 'activate') return () => projects.activate(projectId);
    if (kind === 'create') return () => projects.create({ kind: 'song', name: 'Created graph project' });
    if (kind === 'undo') { expect(await projects.apply(rename(projectId, 'Before graph undo'))).toMatchObject({ status: 'committed' }); return () => projects.undo(projectId); }
    if (kind === 'restore') { const snapshot = projects.getProject(projectId)!; vi.spyOn(snapshotReader, 'readProjectSnapshot').mockResolvedValue(snapshot); const { checkpointId } = await projects.createCheckpoint(projectId, 'Graph restore base'); expect(await projects.apply(rename(projectId, 'Before graph restore'))).toMatchObject({ status: 'committed' }); return () => projects.restoreCheckpoint(projectId, checkpointId); }
    if (kind === 'merge') { const { variantId } = await projects.createBranch(projectId, 'Graph merge branch'); expect(await projects.applyBranch(variantId, rename(projectId, 'Merged graph project'), HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); return () => projects.mergeBranch(variantId); }
    if (kind === 'open') { const fresh = createProject('song', 'Opened graph project', HUMAN_ACTOR); const saved = await saveProjectFolder(fresh, join(root, 'opened-project'), { appVersion: 'test' }); const loaded = await persistence.readProjectFolder(saved.projectPath); vi.spyOn(persistence, 'readProjectFolder').mockResolvedValue(loaded); return () => projects.open([saved.projectPath]); }
    if (kind === 'close') return () => projects.close(projectId, true);
    throw new Error('Unknown graph fixture command.');
  }

  it.each(['activate', 'create', 'undo', 'restore', 'merge', 'open', 'close'])('makes %s wait for another project durable edit', async kind => {
    const command = await prepareCommand(kind, secondId);
    let started!: () => void; let release!: () => void; const atAppend = new Promise<void>(resolve => { started = resolve; }); const gate = new Promise<void>(resolve => { release = resolve; });
    const append = journal.appendTransaction.bind(journal); vi.spyOn(journal, 'appendTransaction').mockImplementation(async (id, transaction) => { if (id === firstId) { started(); await gate; } return append(id, transaction); }); const prepare = vi.spyOn(audio, 'prepareProject');
    const first = projects.apply(rename(firstId, 'Serialized before ' + kind)); await atAppend;
    const following = command(); await new Promise<void>(resolve => setImmediate(resolve)); const beforeRelease = prepare.mock.calls.length; release();
    expect(await first).toMatchObject({ status: 'committed' }); const result = await following;
    expect(beforeRelease).toBe(1); expect(projects.getProject(firstId)!.name).toBe('Serialized before ' + kind);
    if (['undo', 'restore', 'merge'].includes(kind)) expect(result).toMatchObject({ status: 'committed' });
    if (kind === 'close') expect(result).toEqual({ closed: true });
    if (kind === 'open') expect(result).toMatchObject({ warnings: [], opened: [expect.any(String)] });
    if (kind === 'activate') expect(projects.getActiveProjectId()).toBe(secondId);
  });

  it.each(['undo', 'restore', 'merge', 'create'])('holds graph ownership through %s persistence', async kind => {
    const command = await prepareCommand(kind, secondId);
    let started!: () => void; let release!: () => void; const atAppend = new Promise<void>(resolve => { started = resolve; }); const gate = new Promise<void>(resolve => { release = resolve; });
    if (kind === 'create') { const compact = journal.compact.bind(journal); vi.spyOn(journal, 'compact').mockImplementation(async project => { started(); await gate; return compact(project); }); }
    else { const append = journal.appendSnapshot.bind(journal); vi.spyOn(journal, 'appendSnapshot').mockImplementation(async project => { if (project.id === secondId) { started(); await gate; } return append(project); }); }
    const prepare = vi.spyOn(audio, 'prepareProject'); const owner = command(); await atAppend;
    const next = projects.apply(rename(firstId, 'After ' + kind + ' owner')); await new Promise<void>(resolve => setImmediate(resolve)); const beforeRelease = prepare.mock.calls.length; release(); const result = await owner;
    expect(await next).toMatchObject({ status: 'committed' }); expect(beforeRelease).toBe(1);
    if (kind !== 'create') expect(result).toMatchObject({ status: 'committed' });
    expect(projects.getProject(firstId)!.name).toBe('After ' + kind + ' owner');
  });

  it('releases ownership after rejected journal append and keeps the next project eligible', async () => {
    let started!: () => void; let release!: () => void; const atAppend = new Promise<void>(resolve => { started = resolve; }); const gate = new Promise<void>(resolve => { release = resolve; });
    const append = journal.appendTransaction.bind(journal); let fail = true;
    vi.spyOn(journal, 'appendTransaction').mockImplementation(async (id, transaction) => { if (id === firstId && fail) { started(); await gate; throw new Error('Graph append rejected'); } return append(id, transaction); }); const abort = vi.spyOn(audio, 'abortPreparedProject');
    const before = projects.getProject(firstId)!; const first = projects.apply(rename(firstId, 'Rejected graph edit')); await atAppend; const second = projects.apply(rename(secondId, 'After rejected graph')); release();
    expect(await first).toMatchObject({ status: 'engine-error', message: 'Graph append rejected' }); expect(await second).toMatchObject({ status: 'committed' }); expect(projects.getProject(firstId)).toEqual(before); expect(abort).toHaveBeenCalledOnce();
    fail = false; expect(await projects.apply(rename(firstId, 'Graph retry'))).toMatchObject({ status: 'committed' });
  });

  it('releases ownership after rejected preparation', async () => {
    const original = audio.prepareProject.bind(audio); let fail = true; vi.spyOn(audio, 'prepareProject').mockImplementation(async project => { if (project.id === firstId && fail) throw new Error('Graph prepare rejected'); return original(project); });
    const results = await Promise.all([projects.apply(rename(firstId, 'Rejected preparation')), projects.apply(rename(secondId, 'After rejected preparation'))]);
    expect(results).toMatchObject([{ status: 'engine-error', message: 'Graph prepare rejected' }, { status: 'committed' }]); fail = false;
    expect(await projects.apply(rename(firstId, 'Prepared retry'))).toMatchObject({ status: 'committed' });
  });

  it('registers a required safety checkpoint before acquiring the final graph lease', async () => {
    const transaction = rename(firstId, 'Checkpointed graph edit'); transaction.checkpointPolicy = 'required';
    const results = await Promise.all([projects.apply(transaction), projects.apply(rename(secondId, 'Alongside checkpoint'))]);
    expect(results).toMatchObject([{ status: 'committed', checkpointId: expect.any(String) }, { status: 'committed' }]); expect(Object.keys(projects.getProject(firstId)!.checkpoints)).toHaveLength(1);
  });

  it('activates the latest target graph after its earlier mutation settles', async () => {
    let started!: () => void; let release!: () => void; const atAppend = new Promise<void>(resolve => { started = resolve; }); const gate = new Promise<void>(resolve => { release = resolve; });
    const append = journal.appendTransaction.bind(journal); vi.spyOn(journal, 'appendTransaction').mockImplementation(async (id, transaction) => { if (id === firstId) { started(); await gate; } return append(id, transaction); });
    const first = projects.apply(rename(firstId, 'Latest activated graph')); await atAppend; const activation = projects.activate(firstId); release(); expect(await first).toMatchObject({ status: 'committed' }); const snapshot = await activation;
    expect(snapshot.activeProject).toMatchObject({ name: 'Latest activated graph' }); expect(audio.snapshot()).toMatchObject({ projectId: firstId, graphRevision: projects.getProject(firstId)!.revision });
  });

  it('rechecks a human lock acquired while another project owns the graph', async () => {
    let started!: () => void; let release!: () => void; const atAppend = new Promise<void>(resolve => { started = resolve; }); const gate = new Promise<void>(resolve => { release = resolve; });
    const append = journal.appendTransaction.bind(journal); const calls = vi.spyOn(journal, 'appendTransaction').mockImplementation(async (id, transaction) => { if (id === firstId) { started(); await gate; } return append(id, transaction); });
    const first = projects.apply(rename(firstId, 'Before waiting human lock')); await atAppend;
    const before = projects.getProject(secondId)!; const trackId = before.trackOrder[0]; const agent = { id: 'graph-agent', kind: 'agent' as const, name: 'Graph agent', color: '#22c55e' };
    const edit = { ...rename(secondId, 'Waiting protected edit'), actor: agent, operations: [{ kind: 'track.update' as const, trackId, expectedRevision: before.tracks[trackId].revision, changes: { color: '#ec4899' } }] };
    const second = projects.apply(edit, agent); await new Promise<void>(resolve => setImmediate(resolve)); expect(projects.acquireLock({ projectId: secondId, entityIds: [trackId] }).acquired).toBe(true); release();
    expect(await first).toMatchObject({ status: 'committed' }); expect(await second).toMatchObject({ status: 'locked', conflict: { retryable: true } }); expect(projects.getProject(secondId)).toEqual(before); expect(calls.mock.calls.filter(([id]) => id === secondId)).toHaveLength(0);
  });

  it('rejects activation after an earlier target close settles without poisoning graph ownership', async () => {
    let started!: () => void; let release!: () => void; const atRemove = new Promise<void>(resolve => { started = resolve; }); const gate = new Promise<void>(resolve => { release = resolve; });
    const remove = journal.remove.bind(journal); vi.spyOn(journal, 'remove').mockImplementation(async id => { if (id === firstId) { started(); await gate; } return remove(id); });
    const close = projects.close(firstId, true); await atRemove; const activation = projects.activate(firstId).then(() => 'unexpected activation', error => (error as Error).message); const edit = projects.apply(rename(secondId, 'After target close')); release();
    expect(await close).toEqual({ closed: true }); expect(await activation).toBe('Project is not open.'); expect(await edit).toMatchObject({ status: 'committed' }); expect(audio.snapshot()).toMatchObject({ projectId: secondId, graphRevision: projects.getProject(secondId)!.revision });
  });

});
