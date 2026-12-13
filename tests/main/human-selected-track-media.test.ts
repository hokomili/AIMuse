import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProject, createTrack, type AIMuseProject } from '@aimuse/core';
import { McpHost } from '../../src/main/mcp-host';
import { StudioCommands } from '../../src/main/studio-commands';

function fixture() {
  const project = createProject('song'); const track = project.tracks[project.trackOrder[0]]; const folder = createTrack('folder', 'Folder', '#abc'); project.tracks[folder.id] = folder; project.trackOrder.splice(1, 0, folder.id);
  // Exercise the real public human-admission/schema method. No host constructor,
  // server, AudioEngine, job producer, project initialization or device starts.
  const studio = Object.create(StudioCommands.prototype) as StudioCommands;
  const host = Object.assign(Object.create(McpHost.prototype), { studio }) as McpHost;
  const lookup = vi.fn((id: string): AIMuseProject | undefined => id === project.id ? structuredClone(project) : undefined);
  (studio as unknown as { options: unknown }).options = { projects: { getProject: lookup } };
  const producer = vi.spyOn(studio as unknown as { startAudition(...args: unknown[]): { jobId: string } }, 'startAudition').mockReturnValue({ jobId: 'admitted-fixture-job' });
  return { project, track, folder, host, lookup, producer };
}
afterEach(() => vi.restoreAllMocks());
describe('human selected-track mix admission', () => {
  it('forwards a copied captured track set with the exact existing audition range and human actor', () => {
    const h = fixture(); const ids = [h.track.id, h.project.trackOrder.at(-1)!]; expect(h.host.renderProjectMedia({ projectId: h.project.id, trackIds: ids, startTick: 120, endTick: 960 })).toEqual({ jobId: 'admitted-fixture-job' });
    const args = h.producer.mock.calls[0]; expect(args[0]).toBe(h.project.id); expect(args[1]).toMatchObject({ kind: 'human' }); expect(args.slice(2, 5)).toEqual([120, 960, ids]); expect(args[5]).toBe(false); const captured = [...ids]; ids.reverse(); ids.push('later-choice'); expect(args[4]).toEqual(captured);
  });
  it.each(['empty', 'duplicate', 'foreign', 'folder', 'prototype', 'number', 'null', 'blank'] as const)('rejects %s track choices before allocating a job', reason => {
    const h = fixture(); const choices = reason === 'empty' ? [] : reason === 'duplicate' ? [h.track.id, h.track.id] : reason === 'foreign' ? ['foreign-track'] : reason === 'folder' ? [h.folder.id] : reason === 'prototype' ? ['__proto__'] : reason === 'number' ? [12] : reason === 'null' ? null : [''];
    expect(() => h.host.renderProjectMedia({ projectId: h.project.id, trackIds: choices })).toThrow(); expect(h.producer).not.toHaveBeenCalled();
  });
  it('rejects a closed project before allocating a selected-track job', () => { const h = fixture(); expect(() => h.host.renderProjectMedia({ projectId: 'closed-project', trackIds: [h.track.id] })).toThrow(/open/i); expect(h.producer).not.toHaveBeenCalled(); });
  it.each([{ startTick: 0 }, { endTick: 960 }, { startTick: 120, endTick: 120 }, { startTick: -1, endTick: 960 }])('retains complete positive range admission %j', range => { const h = fixture(); expect(() => h.host.renderProjectMedia({ projectId: h.project.id, trackIds: [h.track.id], ...range })).toThrow(); expect(h.producer).not.toHaveBeenCalled(); });
  it('keeps complete project/range rendering unchanged when track scope is omitted', () => { const h = fixture(); h.host.renderProjectMedia({ projectId: h.project.id }); h.host.renderProjectMedia({ projectId: h.project.id, startTick: 0, endTick: 960 }); expect(h.producer.mock.calls[0].slice(2, 5)).toEqual([undefined, undefined, undefined]); expect(h.producer.mock.calls[1].slice(2, 5)).toEqual([0, 960, undefined]); });
  it('keeps SFX preview separate from selected-track scope and preserves its legacy request', () => { const h = fixture(); const sfx = { deliverableId: 'sfx-fixture', expectedRevision: 0, variantIndex: 1 }; h.host.renderProjectMedia({ projectId: h.project.id, sfx }); expect(h.producer.mock.calls[0][8]).toEqual(sfx); h.producer.mockClear(); expect(() => h.host.renderProjectMedia({ projectId: h.project.id, trackIds: [h.track.id], sfx })).toThrow(); expect(h.producer).not.toHaveBeenCalled(); });
  it('does not grant placement, stem, actor or filename authority through extra request fields', () => { const h = fixture(); for (const extra of [{ placeAtTick: 0 }, { stem: true }, { actor: 'agent' }, { destination: '/not-authorized.wav' }]) expect(() => h.host.renderProjectMedia({ projectId: h.project.id, trackIds: [h.track.id], ...extra })).toThrow(); expect(h.producer).not.toHaveBeenCalled(); });
});
