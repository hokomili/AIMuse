import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createId, HUMAN_ACTOR, nowIso, type Actor, type ProjectTransaction } from '@aimuse/core';
import { IPC, type WorkspaceEvent } from '../../src/common/contracts';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { sendEditorEvent } from '../../src/main/editor-event-forwarding';

let root: string | undefined; let audio: AudioEngineController | undefined;
afterEach(async () => { try { await audio?.stop(); } finally { if (root) await rm(root, { recursive: true, force: true }); root = undefined; audio = undefined; } });

const event: WorkspaceEvent = { type: 'trace-replay', projectId: 'private-project', transactionId: 'private-transaction', progress: 0.5, status: 'playing' };
function editorWindow() { return { isDestroyed: vi.fn(() => false), webContents: { isDestroyed: vi.fn(() => false), send: vi.fn<(channel: string, event: WorkspaceEvent) => void>() } }; }

describe('bounded main-owned editor event forwarding', () => {
  it('forwards one unchanged event on the existing IPC channel', () => {
    const window = editorWindow(); const before = structuredClone(event);
    expect(sendEditorEvent(window, event)).toBe(true); expect(window.webContents.send).toHaveBeenCalledExactlyOnceWith(IPC.event, event); expect(window.webContents.send.mock.calls[0][1]).toBe(event); expect(event).toEqual(before);
  });
  it.each(['absent window', 'destroyed window', 'destroyed contents'] as const)('skips %s without accessing a detached frame', kind => {
    const window = editorWindow(); if (kind === 'destroyed window') window.isDestroyed.mockReturnValue(true); if (kind === 'destroyed contents') window.webContents.isDestroyed.mockReturnValue(true);
    expect(sendEditorEvent(kind === 'absent window' ? undefined : window, event)).toBe(false); expect(window.webContents.send).not.toHaveBeenCalled(); if (kind !== 'destroyed contents') expect(window.webContents.isDestroyed).not.toHaveBeenCalled();
  });
  it.each(['window check', 'contents getter', 'contents check', 'send', 'primitive send'] as const)('contains a %s failure without changing the event or returning raw failure text', kind => {
    const window = editorWindow(); const contents = window.webContents; const before = structuredClone(event); const fail = () => { throw new Error('/private/source/project.aif; private frame details'); };
    if (kind === 'window check') window.isDestroyed.mockImplementation(fail);
    if (kind === 'contents getter') Object.defineProperty(window, 'webContents', { get: fail });
    if (kind === 'contents check') contents.isDestroyed.mockImplementation(fail);
    if (kind === 'send') contents.send.mockImplementation(fail);
    if (kind === 'primitive send') contents.send.mockImplementation(() => { throw '/private/source/raw failure'; });
    expect(sendEditorEvent(window, event)).toBe(false); expect(event).toEqual(before); expect(contents.send).toHaveBeenCalledTimes(kind.endsWith('send') ? 1 : 0);
  });
  it('allows a later delivery and never buffers or automatically replays a failed event', () => {
    const window = editorWindow(); window.webContents.send.mockImplementationOnce(() => { throw new Error('Frame disconnected.'); });
    expect(sendEditorEvent(window, event)).toBe(false); expect(window.webContents.send).toHaveBeenCalledOnce(); const next = { ...event, progress: 1 };
    expect(sendEditorEvent(window, next)).toBe(true); expect(window.webContents.send).toHaveBeenCalledTimes(2); expect(window.webContents.send.mock.calls[1]).toEqual([IPC.event, next]);
  });
});

describe('editor IPC delivery and canonical commit', () => {
  it.each([HUMAN_ACTOR, { ...HUMAN_ACTOR, id: 'agent-editor-offline', kind: 'agent', name: 'Peer agent' }] satisfies Actor[])('returns committed for $kind and notifies other observers when editor delivery throws after durability', async actor => {
    root = await mkdtemp(join(tmpdir(), 'aimuse-editor-event-forwarding-')); audio = new AudioEngineController(); const journal = new RecoveryJournal(join(root, 'recovery'));
    const projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio }); await projects.initialize();
    const before = projects.getActiveProject()!; const master = Object.values(before.tracks).find(track => track.kind === 'master')!;
    const window = { isDestroyed: () => false, webContents: { isDestroyed: () => false, send: vi.fn(() => { throw new Error('Injected renderer frame was disposed.'); }) } }; const peer = vi.fn();
    projects.on('event', event => { sendEditorEvent(window, event); }); projects.on('event', peer);
    const transaction: ProjectTransaction = { id: createId('tx'), clientOperationId: createId('edit'), projectId: before.id, actor, createdAt: nowIso(), label: 'Edit through a detached editor', checkpointPolicy: 'none', operations: [{ kind: 'track.update', trackId: master.id, expectedRevision: master.revision, changes: { name: 'Committed with editor offline' } }] };
    const result = await projects.apply(transaction, actor); const live = projects.getProject(before.id)!; const recovered = (await journal.recover()).find(project => project.id === before.id)!;
    expect({ returnedStatus: result.status, liveName: live.tracks[master.id].name, recoveredName: recovered.tracks[master.id].name, peerEvents: peer.mock.calls.length }).toEqual({ returnedStatus: 'committed', liveName: 'Committed with editor offline', recoveredName: 'Committed with editor offline', peerEvents: 1 });
    expect(live.tracks[master.id].updatedBy).toBe(actor.id); expect(recovered.tracks[master.id].updatedBy).toBe(actor.id); expect(result.revision).toBe(before.revision + 1); expect(recovered.revision).toBe(live.revision); expect(window.webContents.send).toHaveBeenCalledOnce();
    const duplicate = await projects.apply(transaction, actor); expect(duplicate.status).toBe('duplicate'); expect(duplicate.revision).toBe(result.revision); expect(peer).toHaveBeenCalledOnce();
    expect((await projects.undo(before.id, actor)).status).toBe('committed'); expect(projects.getProject(before.id)!.tracks[master.id].name).toBe(master.name);
    expect((await projects.redo(before.id, actor)).status).toBe('committed'); expect(projects.getProject(before.id)!.tracks[master.id].name).toBe('Committed with editor offline'); expect((await journal.recover()).find(project => project.id === before.id)!.tracks[master.id].name).toBe('Committed with editor offline'); expect(peer).toHaveBeenCalledTimes(3); expect(window.webContents.send).toHaveBeenCalledTimes(3);
  });
});
