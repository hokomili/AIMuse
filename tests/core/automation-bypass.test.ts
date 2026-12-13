import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, HUMAN_ACTOR, migrateProject, validateProject, validateProjectIntegrity, validateTransaction, type AutomationLane, type ProjectOperation } from '@aimuse/core';
import { makeTrackAutomation, transaction } from '../../src/renderer/editor-helpers';

function fixture() {
  const empty = createProject('song'); const added = makeTrackAutomation(empty, empty.trackOrder[0], 'gainDb');
  const project = applyProjectTransaction(empty, transaction(empty, 'Add automation', [{ kind: 'automation.lane.add', lane: added }])).project;
  return { project, lane: project.automationLanes[added.id] };
}

describe('automation playback bypass', () => {
  it.each([undefined, false, true])('preserves optional %s state through validation and legacy migration', bypassed => {
    const { project, lane } = fixture(); const source = structuredClone(project);
    if (bypassed !== undefined) source.automationLanes[lane.id].bypassed = bypassed;
    const before = JSON.stringify(source); const parsed = validateProject(JSON.parse(before)); const migrated = migrateProject(JSON.parse(before));
    expect(parsed.automationLanes[lane.id]).toEqual(source.automationLanes[lane.id]); expect(migrated).toEqual(parsed); expect(JSON.stringify(source)).toBe(before);
    expect(Object.hasOwn(parsed.automationLanes[lane.id], 'bypassed')).toBe(bypassed !== undefined);
  });

  it('toggles playback independently of visibility/arming with repeated reversible attributed history', () => {
    const { project, lane } = fixture(); const edit = transaction(project, 'Bypass', [{ kind: 'automation.lane.update', laneId: lane.id, changes: { bypassed: true }, expectedRevision: lane.revision }]);
    const result = applyProjectTransaction(project, validateTransaction(edit)); const after = result.project.automationLanes[lane.id];
    expect(after).toMatchObject({ bypassed: true, visible: lane.visible, armed: lane.armed, createdBy: lane.createdBy, createdAt: lane.createdAt, updatedBy: HUMAN_ACTOR.id, revision: lane.revision + 1 });
    expect(after.points).toEqual(lane.points); expect(after.pointOrder).toEqual(lane.pointOrder);
    let current = result.project; for (let cycle = 0; cycle < 2; cycle++) {
      current = applyHistoryPatches(current, result.inversePatches, HUMAN_ACTOR, 'Undo bypass', 'undo', result.patches); expect(Object.hasOwn(current.automationLanes[lane.id], 'bypassed')).toBe(false);
      current = applyHistoryPatches(current, result.patches, HUMAN_ACTOR, 'Redo bypass', 'redo', result.inversePatches); expect(current.automationLanes[lane.id].bypassed).toBe(true); expect(current.automationLanes[lane.id].points).toEqual(lane.points);
    }
    const enabled = applyProjectTransaction(current, transaction(current, 'Enable', [{ kind: 'automation.lane.update', laneId: lane.id, changes: { bypassed: false }, expectedRevision: current.automationLanes[lane.id].revision }])).project;
    expect(enabled.automationLanes[lane.id].bypassed).toBe(false); expect(enabled.automationLanes[lane.id].points).toEqual(lane.points);
  });

  it('rejects a stale or later failing toggle transaction without any partial change', () => {
    const { project, lane } = fixture();
    for (const operations of [
      [{ kind: 'automation.lane.update', laneId: lane.id, changes: { bypassed: true }, expectedRevision: lane.revision + 1 }],
      [{ kind: 'automation.lane.update', laneId: lane.id, changes: { bypassed: true }, expectedRevision: lane.revision }, { kind: 'automation.lane.update', laneId: lane.id, changes: { visible: false }, expectedRevision: lane.revision }],
    ] as ProjectOperation[][]) { const before = JSON.stringify(project); expect(() => applyProjectTransaction(project, transaction(project, 'Rejected bypass', operations))).toThrow(); expect(JSON.stringify(project)).toBe(before); }
  });

  it('rejects nonboolean stored/new/updated flags and never hides invalid references behind bypass', () => {
    const { project, lane } = fixture();
    for (const invalid of [null, 0, 1, 'false', [], {}]) {
      const corrupted = structuredClone(project); const malformed = { ...lane, bypassed: invalid } as AutomationLane; corrupted.automationLanes[lane.id] = malformed;
      expect(() => validateProject(corrupted)).toThrow(); expect(() => validateProjectIntegrity(corrupted)).toThrow(/invalid state flags/); expect(() => migrateProject(corrupted)).toThrow();
      const update = transaction(project, 'Invalid bypass', [{ kind: 'automation.lane.update', laneId: lane.id, changes: { bypassed: invalid } } as ProjectOperation]);
      expect(() => validateTransaction(update)).toThrow(); expect(() => applyProjectTransaction(project, update)).toThrow(/invalid state flags/);
      const empty = createProject('song'); const added = { ...malformed, trackId: empty.trackOrder[0] }; const add = transaction(empty, 'Invalid new bypass', [{ kind: 'automation.lane.add', lane: added }]);
      expect(() => validateTransaction(add)).toThrow(); expect(() => applyProjectTransaction(empty, add)).toThrow(/invalid state flags/);
    }
    const corrupted = structuredClone(project); corrupted.automationLanes[lane.id].bypassed = true; corrupted.automationLanes[lane.id].target = { kind: 'device', deviceId: 'missing-device', parameterId: 'gain' };
    expect(() => validateProject(corrupted)).toThrow(/missing device/); expect(project.automationLanes[lane.id]).toEqual(lane);
  });
});
