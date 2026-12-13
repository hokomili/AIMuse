import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HUMAN_ACTOR, createId, nowIso, type Actor, type ProjectTransaction } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { MediaManager } from '../../src/main/media-manager';
import { ProjectService } from '../../src/main/project-service';
import { RecoveryJournal } from '../../src/main/journal';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { packProjectFolder, readProjectFolder, saveProjectFolder, unpackProjectPack } from '../../src/main/persistence';
import { encodeFloat32Wav } from '../../src/main/wav';
import { inspectWav } from '../../src/main/wav-inspection';
import { captureSourceCueEdit, sourceCueEdit } from '../../src/renderer/source-cue-edits';

const AGENT: Actor = { id: 'agent-cue-authoring', kind: 'agent', name: 'Cue Author', color: '#22d3ee', client: { product: 'source fixture' } };
describe('project source cue service and byte persistence', () => {
  let root: string; let audio: AudioEngineController; let projects: ProjectService; let journal: RecoveryJournal; let media: MediaManager;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-source-cue-authoring-')); audio = new AudioEngineController(); journal = new RecoveryJournal(join(root, 'recovery')); projects = new ProjectService({ appVersion: 'source-test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'trace')), audio }); await projects.initialize(); media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager()); });
  afterEach(async () => { try { await audio.stop(); } finally { await rm(root, { recursive: true, force: true }); } });
  async function imported() {
    const points = [{ id: 7, frame: 12, label: 'Tail é' }, { id: 0, frame: 0, label: 'Attack' }]; const bytes = encodeFloat32Wav([Float32Array.from({ length: 16 }, (_, i) => i / 32)], 48000, false, undefined, points); const source = join(root, 'source.wav'); await writeFile(source, bytes); const result = await media.importPaths(projects.getActiveProjectId()!, [source]); expect(result.warnings).toEqual([]); return { ...result.imported[0], bytes, source, points };
  }
  it('saves edited project metadata through journal, history and Save/Pack while every retained WAV has its original cues and exact bytes', async () => {
    const f = await imported(); const initial = projects.getActiveProject()!; const original = initial.assets[f.asset.id]; const edit = sourceCueEdit(initial, captureSourceCueEdit(initial, original.id, 0), 'Départ', '3')!;
    expect(await projects.apply(edit, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); const changed = projects.getActiveProject()!; const expected = [{ id: 7, frame: 12, label: 'Tail é' }, { id: 0, frame: 3, label: 'Départ' }];
    expect(changed.assets[original.id]).toEqual({ ...original, sampleCues: expected, revision: 1, updatedAt: changed.assets[original.id].updatedAt, updatedBy: HUMAN_ACTOR.id }); expect(changed.clips).toEqual(initial.clips); expect(changed.devices).toEqual(initial.devices);
    expect((await journal.recover()).find(project => project.id === initial.id)!.assets[original.id].sampleCues).toEqual(expected);
    const folder = join(root, 'saved.aimuse'); await saveProjectFolder(changed, folder, { appVersion: 'source-test', resolveAssetSource: async asset => projects.getAssetSource(initial.id, asset.id) }); const archive = await packProjectFolder(folder, join(root, 'cues.aimusepack')); const unpacked = await unpackProjectPack(archive, join(root, 'unpacked.aimuse')); const loaded = (await readProjectFolder(unpacked)).project;
    expect(loaded.assets[original.id].sampleCues).toEqual(expected); expect(loaded.assets[original.id].sha256).toBe(original.sha256); expect(loaded.assets[original.id].byteLength).toBe(original.byteLength);
    for (const path of [f.source, f.managedPath, join(unpacked, loaded.assets[original.id].relativePath!)]) { const bytes = await readFile(path); expect(bytes).toEqual(f.bytes); expect(inspectWav(bytes).sampleCues).toEqual(f.points); }
    expect(await projects.undo(initial.id, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(projects.getActiveProject()!.assets[original.id].sampleCues).toEqual(f.points); expect(await projects.redo(initial.id, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(projects.getActiveProject()!.assets[original.id].sampleCues).toEqual(expected);
  });
  it('admits authenticated human/agent cue edits with asset lock priority, stale refusal, explicit retry, attribution and duplicate semantics', async () => {
    const f = await imported(); const project = projects.getActiveProject()!;
    const agentEdit: ProjectTransaction = { id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: AGENT, label: 'Agent source cue', createdAt: nowIso(), operations: [{ kind: 'asset.cue.update', assetId: f.asset.id, cueId: 7, expectedRevision: 0, changes: { label: 'Agent tail' } }], checkpointPolicy: 'none' };
    const lock = projects.acquireLock({ projectId: project.id, entityIds: [f.asset.id] }); expect(lock.acquired).toBe(true); expect(await projects.apply(agentEdit, AGENT)).toMatchObject({ status: 'locked' });
    const human = sourceCueEdit(project, captureSourceCueEdit(project, f.asset.id, 0), '', '2')!; expect(await projects.apply(human, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); expect(await projects.apply(agentEdit, AGENT)).toMatchObject({ status: 'locked' }); projects.releaseLock(lock.lockId!);
    const before = structuredClone(projects.getActiveProject()!); expect(await projects.apply(agentEdit, AGENT)).toMatchObject({ status: 'conflict', conflict: { entityId: f.asset.id, expectedRevision: 0, actualRevision: 1, retryable: true } }); expect(projects.getActiveProject()).toEqual(before);
    const retry = { ...agentEdit, id: createId('tx'), clientOperationId: createId('op'), operations: [{ ...agentEdit.operations[0], expectedRevision: 1 }] } as ProjectTransaction;
    expect(await projects.apply(retry, AGENT)).toMatchObject({ status: 'committed' }); expect(projects.getActiveProject()!.assets[f.asset.id]).toMatchObject({ revision: 2, createdBy: HUMAN_ACTOR.id, updatedBy: AGENT.id, sampleCues: [{ id: 7, frame: 12, label: 'Agent tail' }, { id: 0, frame: 2 }] }); expect(projects.getActiveProject()!.activity.at(-1)?.actor.id).toBe(AGENT.id);
    expect(await projects.apply(retry, AGENT)).toMatchObject({ status: 'duplicate' }); expect((await journal.recover()).find(value => value.id === project.id)!.assets[f.asset.id].sampleCues).toEqual(projects.getActiveProject()!.assets[f.asset.id].sampleCues); expect(await readFile(f.managedPath)).toEqual(f.bytes);
  });
});
