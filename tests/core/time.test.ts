import { describe, expect, it } from 'vitest';
import { applyProjectTransaction, createId, createProject, createTempoMap, endTickAfterSeconds, entityBase, nowIso, samplesToTicks, ticksToSamples, ticksToSeconds, type ProjectTransaction } from '@aimuse/core';

describe('musical time conversion', () => {
  it('converts ticks across step tempo changes', () => {
    const project = createProject('song');
    const event = { ...entityBase('tempo'), tick: 3840, bpm: 60, curve: 'step' as const };
    const tx: ProjectTransaction = { id: createId('tx'), clientOperationId: 'tempo-change', projectId: project.id, actor: project.createdBy, label: 'Tempo change', createdAt: nowIso(), operations: [{ kind: 'tempo.upsert', event }] };
    const changed = applyProjectTransaction(project, tx).project;
    expect(ticksToSeconds(changed, 5760)).toBeCloseTo(4, 6);
    const samples = ticksToSamples(changed, 5760);
    expect(samples).toBe(192_000);
    expect(samplesToTicks(changed, samples)).toBe(5760);
  });

  it.each([[120, 240], [240, 60], [120, 120], [120, 120.000001]])('integrates a linear BPM ramp from %i to %i and inverts sample positions', (from, to) => {
    const project = createProject('song'); const first = project.tempoEvents[project.tempoOrder[0]]; first.bpm = from; first.curve = 'linear';
    const second = { ...entityBase('tempo'), tick: 3840, bpm: to, curve: 'step' as const }; project.tempoEvents[second.id] = second; project.tempoOrder.push(second.id);
    // Integral of 60/BPM over four beats, where BPM changes linearly in beats.
    const expected = from === to ? 240 / from : 240 / (to - from) * Math.log(to / from);
    expect(ticksToSeconds(project, 3840)).toBeCloseTo(expected, 7);
    expect(ticksToSeconds(project, 4800)).toBeCloseTo(expected + 60 / to, 7);
    const map = createTempoMap(project);
    for (const tick of [0, 1, 719, 1920, 3839, 3840, 7680, 87, 0, 12000]) {
      expect(map.tickAtSeconds(map.secondsAtTick(tick))).toBeCloseTo(tick, 7);
      expect(samplesToTicks(project, ticksToSamples(project, tick))).toBe(tick);
    }
  });

  it('uses the last same-tick tempo and maps real-time durations across a change', () => {
    const project = createProject('song');
    const events = [60, 240].map(bpm => ({ ...entityBase('tempo'), tick: 960, bpm, curve: 'step' as const }));
    for (const event of events) { project.tempoEvents[event.id] = event; project.tempoOrder.push(event.id); }
    expect(ticksToSeconds(project, 1920)).toBe(0.75);
    expect(endTickAfterSeconds(project, 480, 1)).toBe(3840);
    const boundary = endTickAfterSeconds(project, 480, 0.12345);
    expect(ticksToSeconds(project, boundary) - ticksToSeconds(project, 480)).toBeGreaterThanOrEqual(0.12345);
    expect(ticksToSeconds(project, boundary - 1) - ticksToSeconds(project, 480)).toBeLessThan(0.12345);
  });
});
