import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createId, createProject, entityBase, HUMAN_ACTOR, nowIso, type Actor, type AIMuseProject, type ProjectOperation } from '@aimuse/core';
import { ProjectService } from '../../src/main/project-service';

const AGENT: Actor = { id: 'rename-agent', kind: 'agent', name: 'Rename Agent', color: '#abc' };
function fixture() {
  const project = createProject('song'); const track = project.tracks[project.trackOrder[0]]; const lanes = [true, false].map((active, i) => ({ ...entityBase('take'), trackId: track.id, name: 'Take ' + i, active, clipIds: [] })); for (const lane of lanes) project.takeLanes[lane.id] = lane;
  // Serialized real reducer/history with inert graph/journal/trace. No initialization or AudioEngine.
  const audio = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) });
  const journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) }; const trace = { append: vi.fn(async () => undefined) };
  const service = new ProjectService({ appVersion: 'fixture', checkpointRoot: '/unused-take-rename-checkpoints', audio, journal, trace } as unknown as ConstructorParameters<typeof ProjectService>[0]);
  const state = service as unknown as { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string }; state.projects.set(project.id, project); state.operationIds.set(project.id, new Map()); state.changes.set(project.id, []); state.activeProjectId = project.id;
  const edit = (actor = AGENT) => ({ id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor, label: 'Rename protected take', createdAt: nowIso(), operations: [{ kind: 'take-lane.update', laneId: lanes[1].id, changes: { name: 'Renamed' }, expectedRevision: lanes[1].revision, expectedTrackId: track.id, expectedCreatedAt: lanes[1].createdAt } as unknown as ProjectOperation] });
  const lock = (entityIds: string[] = [], range?: { trackId?: string; startTick: number; endTick: number }) => service.acquireLock({ projectId: project.id, entityIds, range });
  return { project, track, lanes, service, audio, journal, edit, lock };
}
afterEach(() => vi.restoreAllMocks());
describe('take-lane rename serialized protection', () => {
  it('protects the captured lane before graph/journal effects even with a stale creation identity', async () => {
    const h = fixture(); const edit = h.edit(); h.lanes[1].createdAt = '2026-01-01T00:00:00.000Z'; h.lock([h.lanes[1].id]); const before = h.service.getProject(h.project.id); expect((await h.service.apply(edit, AGENT, true)).status).toBe('locked'); expect(h.service.getProject(h.project.id)).toEqual(before); expect(h.journal.appendTransaction).not.toHaveBeenCalled(); expect(h.audio.prepareProject).not.toHaveBeenCalled();
  });
  it('preserves legacy name-only protection: unrelated lane and timeline locks permit metadata edits', async () => {
    const h = fixture(); h.lock([h.lanes[0].id], { trackId: h.track.id, startTick: 0, endTick: 960 }); expect((await h.service.apply(h.edit(HUMAN_ACTOR), AGENT, true)).status).toBe('committed'); expect(h.service.getProject(h.project.id)!.takeLanes[h.lanes[1].id]).toMatchObject({ name: 'Renamed', active: false, updatedBy: AGENT.id }); expect(h.journal.appendTransaction).toHaveBeenCalledTimes(1);
  });
  it.each(['revision', 'creation'] as const)('refuses stale %s without a canonical install or side effect', async drift => {
    const h = fixture(); const edit = h.edit(); if (drift === 'revision') h.lanes[1].revision++; else h.lanes[1].createdAt = '2026-01-01T00:00:00.000Z'; const before = h.service.getProject(h.project.id); expect((await h.service.apply(edit, AGENT, true)).status).toBe('conflict'); expect(h.service.getProject(h.project.id)).toEqual(before); expect(h.audio.prepareProject).not.toHaveBeenCalled(); expect(h.journal.appendTransaction).not.toHaveBeenCalled();
  });
  it('rechecks a lane lock acquired during preparation and aborts before journaling', async () => {
    const h = fixture(); h.audio.prepareProject.mockImplementation(async () => { h.lock([h.lanes[1].id]); }); expect((await h.service.apply(h.edit(), AGENT, true)).status).toBe('locked'); expect(h.audio.abortPreparedProject).toHaveBeenCalledTimes(1); expect(h.journal.appendTransaction).not.toHaveBeenCalled(); expect(h.service.getProject(h.project.id)!.takeLanes[h.lanes[1].id].name).toBe(h.lanes[1].name);
  });
  it('protects real undo/redo by lane identity and leaves musical state intact', async () => {
    const h = fixture(); expect((await h.service.apply(h.edit(), AGENT, true)).status).toBe('committed'); const held = h.lock([h.lanes[1].id]); expect((await h.service.undo(h.project.id, AGENT)).status).toBe('locked'); h.service.releaseLock(held.lockId!); expect((await h.service.undo(h.project.id, AGENT)).status).toBe('committed'); expect(h.service.getProject(h.project.id)!.takeLanes[h.lanes[1].id].name).toBe(h.lanes[1].name); expect((await h.service.redo(h.project.id, AGENT)).status).toBe('committed'); expect(h.service.getProject(h.project.id)!.takeLanes[h.lanes[1].id]).toMatchObject({ name: 'Renamed', active: false, clipIds: [] }); expect(h.service.getProject(h.project.id)!.takeLanes[h.lanes[0].id]).toEqual(h.lanes[0]);
  });
});
