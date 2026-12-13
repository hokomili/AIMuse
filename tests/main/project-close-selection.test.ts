import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, HUMAN_ACTOR, nowIso } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

describe('closing documents preserves an open selected project', () => {
  let root: string; let audio: AudioEngineController; let journal: RecoveryJournal; let projects: ProjectService; let firstId: string; let secondId: string; let selectedId: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'aimuse-project-close-selection-')); audio = new AudioEngineController(); journal = new RecoveryJournal(join(root, 'recovery'));
    projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio }); await projects.initialize(); firstId = projects.getActiveProjectId()!;
    secondId = (await projects.create({ kind: 'song', name: 'Other open document' })).activeProjectId!; selectedId = (await projects.create({ kind: 'song', name: 'Selected document' })).activeProjectId!;
    await audio.transport('seek', { tick: 1920 }); await audio.transport('play');
  });
  afterEach(async () => { vi.restoreAllMocks(); await audio.stop(); await rm(root, { recursive: true, force: true }); });

  it.each(['first', 'second'] as const)('keeps the selected document and playing graph when the %s inactive document closes', async which => {
    const closedId = which === 'first' ? firstId : secondId; const before = projects.getProject(selectedId)!;
    expect(await projects.close(closedId, true)).toEqual({ closed: true });
    expect({ selected: projects.getActiveProjectId(), graph: audio.snapshot().projectId, transportStatus: audio.snapshot().status }).toEqual({ selected: selectedId, graph: selectedId, transportStatus: 'playing' });
    expect(projects.getProject(selectedId)).toEqual(before); expect(projects.getProject(closedId)).toBeUndefined(); const recovered = await journal.recover(); expect(recovered.some(project => project.id === closedId)).toBe(false); expect(recovered.some(project => project.id === selectedId)).toBe(true);
  });

  it('retains the existing first-open fallback when the selected document closes', async () => {
    expect(await projects.close(selectedId, true)).toEqual({ closed: true }); expect(projects.getActiveProjectId()).toBe(firstId); expect(audio.snapshot()).toMatchObject({ projectId: firstId, status: 'stopped' }); expect(projects.getProject(secondId)).toBeDefined();
  });

  it('keeps selection and latest canonical edits when an inactive close owns the graph first', async () => {
    let started!: () => void; let release!: () => void; const atRemove = new Promise<void>(resolve => { started = resolve; }); const gate = new Promise<void>(resolve => { release = resolve; });
    const remove = journal.remove.bind(journal); vi.spyOn(journal, 'remove').mockImplementation(async id => { if (id === secondId) { started(); await gate; } return remove(id); });
    const closing = projects.close(secondId, true); await atRemove;
    const edit = projects.apply({ id: createId('tx'), clientOperationId: createId('selected-edit'), projectId: selectedId, actor: HUMAN_ACTOR, label: 'Selected while closing another document', createdAt: nowIso(), checkpointPolicy: 'none', operations: [{ kind: 'project.rename', name: 'Latest selected document' }] }); release();
    expect(await closing).toEqual({ closed: true }); expect(await edit).toMatchObject({ status: 'committed' }); expect(projects.getActiveProject()).toMatchObject({ id: selectedId, name: 'Latest selected document' }); expect(audio.snapshot()).toMatchObject({ projectId: selectedId, graphRevision: projects.getProject(selectedId)!.revision, status: 'playing' });
  });
});
