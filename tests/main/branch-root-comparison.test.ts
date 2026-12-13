import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, createTrack, entityBase, HUMAN_ACTOR, nowIso, type ProjectOperation, type ProjectTransaction } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';

const ROOT_FIELDS = ['name', 'settings', 'lyrics', 'tempoOrder', 'timeSignatureOrder', 'markerOrder', 'sectionOrder', 'trackOrder'] as const;
type RootField = typeof ROOT_FIELDS[number];
type RootFlags = { branchChanged: boolean; mainChanged: boolean; conflict: boolean };
type ExpectedComparison = Awaited<ReturnType<ProjectService['compareBranch']>> & { rootChanges: Record<RootField, RootFlags> };
const MODES = ['branch-only', 'main-only', 'converged', 'conflicting'] as const;
const cases = ROOT_FIELDS.flatMap(field => MODES.map(mode => [field, mode] as const));

describe('branch comparison follows whole-root merge semantics', () => {
  let root: string;
  let audio: AudioEngineController;
  let journal: RecoveryJournal;
  let projects: ProjectService;
  let projectId: string;
  const evidenceRoot = process.env.AIMUSE_VARIANT_COMPARE_EVIDENCE_DIR;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-04T00:00:00.000Z'));
    if (evidenceRoot) await mkdir(evidenceRoot, { recursive: true });
    root = await mkdtemp(join(evidenceRoot ?? tmpdir(), 'branch-compare-'));
    audio = new AudioEngineController();
    vi.spyOn(audio, 'start').mockRejectedValue(new Error('Native engine start is outside this source fixture.'));
    journal = new RecoveryJournal(join(root, 'recovery'));
    projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal, trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); projectId = projects.getActiveProjectId()!;
  });

  afterEach(async () => {
    expect(audio.start).not.toHaveBeenCalled();
    await audio.stop(); vi.restoreAllMocks(); vi.useRealTimers();
    if (!evidenceRoot) await rm(root, { recursive: true, force: true });
  });

  function transaction(operations: ProjectOperation[]): ProjectTransaction {
    return { id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Root comparison fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations };
  }

  function change(field: RootField, alternative: 'A' | 'B'): ProjectOperation[] {
    const name = `Alternative ${alternative}`; const tick = alternative === 'A' ? 960 : 1920;
    switch (field) {
      case 'name': return [{ kind: 'project.rename', name }];
      case 'settings': return [{ kind: 'project.settings.update', changes: { sampleRate: alternative === 'A' ? 44_100 : 96_000 } }];
      case 'lyrics': return [{ kind: 'lyrics.set', lyrics: name }];
      case 'tempoOrder': return [{ kind: 'tempo.upsert', event: { ...entityBase('tempo', HUMAN_ACTOR), tick, bpm: 140, curve: 'step' } }];
      case 'timeSignatureOrder': return [{ kind: 'meter.upsert', event: { ...entityBase('meter', HUMAN_ACTOR), tick, numerator: 3, denominator: 4 } }];
      case 'markerOrder': return [{ kind: 'marker.add', marker: { ...entityBase('marker', HUMAN_ACTOR), tick, name, color: '#22d3ee', kind: 'marker' } }];
      case 'sectionOrder': return [{ kind: 'section.add', section: { ...entityBase('section', HUMAN_ACTOR), startTick: tick, endTick: tick + 960, name, color: '#22d3ee' } }];
      case 'trackOrder': {
        const track = createTrack('audio', name, '#22d3ee', HUMAN_ACTOR);
        track.routing.outputTrackId = Object.values(projects.getProject(projectId)!.tracks).find(value => value.kind === 'master')!.id;
        return [{ kind: 'track.add', track }];
      }
    }
  }

  it('reports all eight unchanged roots without a project, journal or graph effect', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Unchanged comparison');
    const before = projects.getProject(projectId); const append = vi.spyOn(journal, 'appendTransaction'); const prepare = vi.spyOn(audio, 'prepareProject');
    const comparison = await projects.compareBranch(variantId) as ExpectedComparison;
    expect(comparison.rootChanges).toEqual(Object.fromEntries(ROOT_FIELDS.map(field => [field, { branchChanged: false, mainChanged: false, conflict: false }])));
    expect(comparison.conflicts).toEqual([]);
    expect(Object.values(comparison.changes).every(value => value.added === 0 && value.removed === 0 && value.changed === 0)).toBe(true);
    expect(projects.getProject(projectId)).toEqual(before); expect(append).not.toHaveBeenCalled(); expect(prepare).not.toHaveBeenCalled();
  });

  it.each(cases)('%s with %s changes agrees with actual merge behavior', async (field, mode) => {
    const { variantId } = await projects.createBranch(projectId, `${field} ${mode}`);
    const a = change(field, 'A'); const b = change(field, 'B');
    if (mode !== 'main-only') expect(await projects.applyBranch(variantId, transaction(a), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    if (mode !== 'branch-only') expect(await projects.apply(transaction(mode === 'conflicting' ? b : a), HUMAN_ACTOR, true)).toMatchObject({ status: 'committed' });
    const main = projects.getProject(projectId)!; const branch = (await projects.getBranch(variantId))!;
    const before = structuredClone(main); const append = vi.spyOn(journal, 'appendTransaction'); const prepare = vi.spyOn(audio, 'prepareProject');
    const comparison = await projects.compareBranch(variantId) as ExpectedComparison;
    expect(comparison.rootChanges).toHaveProperty(field, { branchChanged: mode !== 'main-only', mainChanged: mode !== 'branch-only', conflict: mode === 'conflicting' });
    expect(Object.keys(comparison.rootChanges).sort()).toEqual([...ROOT_FIELDS].sort());
    for (const other of ROOT_FIELDS.filter(value => value !== field)) expect(comparison.rootChanges[other]).toEqual({ branchChanged: false, mainChanged: false, conflict: false });
    expect(comparison.conflicts.includes(field)).toBe(mode === 'conflicting');
    expect(projects.getProject(projectId)).toEqual(before); expect(append).not.toHaveBeenCalled(); expect(prepare).not.toHaveBeenCalled();
    const merged = await projects.mergeBranch(variantId);
    if (mode === 'conflicting') {
      expect(merged).toMatchObject({ status: 'conflict', conflicts: comparison.conflicts }); expect(projects.getProject(projectId)).toEqual(before); expect(prepare).not.toHaveBeenCalled();
    } else {
      expect(merged).toMatchObject({ status: 'committed' });
      expect(projects.getProject(projectId)![field]).toEqual(mode === 'main-only' ? main[field] : branch[field]);
    }
  });

  it('reports disjoint settings edits as the existing whole-settings conflict', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Whole settings comparison');
    const enabled = projects.getProject(projectId)!.settings.metronomeEnabled;
    expect(await projects.applyBranch(variantId, transaction(change('settings', 'A')), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    expect(await projects.apply(transaction([{ kind: 'project.settings.update', changes: { metronomeEnabled: !enabled } }]), HUMAN_ACTOR, true)).toMatchObject({ status: 'committed' });
    const comparison = await projects.compareBranch(variantId) as ExpectedComparison;
    expect(comparison.rootChanges).toHaveProperty('settings', { branchChanged: true, mainChanged: true, conflict: true });
    expect(comparison.conflicts).toEqual(['settings']);
    expect(await projects.mergeBranch(variantId)).toMatchObject({ status: 'conflict', conflicts: comparison.conflicts });
  });

  it('preserves entity counts and reports simultaneous root and entity conflicts in merge order', async () => {
    const { variantId } = await projects.createBranch(projectId, 'Mixed comparison');
    const trackId = projects.getProject(projectId)!.trackOrder[0]; const revision = projects.getProject(projectId)!.tracks[trackId].revision;
    expect(await projects.applyBranch(variantId, transaction([...change('name', 'A'), { kind: 'track.update', trackId, expectedRevision: revision, changes: { gainDb: -8 } }]), HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    expect(await projects.apply(transaction([...change('name', 'B'), { kind: 'track.update', trackId, expectedRevision: revision, changes: { gainDb: -12 } }]), HUMAN_ACTOR, true)).toMatchObject({ status: 'committed' });
    const comparison = await projects.compareBranch(variantId) as ExpectedComparison;
    expect(comparison.rootChanges).toHaveProperty('name', { branchChanged: true, mainChanged: true, conflict: true });
    expect(comparison.changes.tracks).toEqual({ added: 0, removed: 0, changed: 1 });
    expect(comparison.conflicts).toEqual(['name', `tracks.${trackId}`]);
    expect(await projects.mergeBranch(variantId)).toMatchObject({ status: 'conflict', conflicts: comparison.conflicts });
  });
});
