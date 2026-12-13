import { describe, expect, it } from 'vitest';
import { createProject, entityBase, type AIMuseProject, type Marker, type SfxDeliverable } from '@aimuse/core';
import { mapSfxCues } from '../../src/main/sfx-cues';

function fixture(): { project: AIMuseProject; deliverable: SfxDeliverable } {
  const project = createProject('sfx'); project.settings.sampleRate = 48000;
  const a = { ...entityBase('tempo'), tick: 0, bpm: 120, curve: 'step' as const }; const b = { ...entityBase('tempo'), tick: 960, bpm: 60, curve: 'step' as const };
  project.tempoEvents = { [a.id]: a, [b.id]: b }; project.tempoOrder = [a.id, b.id];
  const deliverable: SfxDeliverable = { ...entityBase('sfx'), name: 'Cue fixture', startTick: 480, endTick: 1920, targetLufs: -18, tailMilliseconds: 250, seamlessLoop: true, loopStartSample: 100, loopEndSample: 25000, variantCount: 2, variation: { seed: 1, pitchRangeSemitones: 12, gainRangeDb: 0, timingRangeMilliseconds: 2 }, tags: [], namingTemplate: '{name}-{index}', exportFormat: 'wav' };
  return { project, deliverable };
}
function add(project: AIMuseProject, name: string, tick: number, changes: Partial<Marker> = {}): Marker {
  const marker: Marker = { ...entityBase('marker'), name, tick, color: '#ff8800', kind: 'cue', ...changes }; project.markers[marker.id] = marker; project.markerOrder.push(marker.id); return marker;
}

describe('captured SFX cue mapping', () => {
  it('maps tempo-aware source frames through pitch/timing and crop in saved order, retaining ties and full omissions', () => {
    const { project, deliverable } = fixture();
    const late = add(project, 'Late first', 1440); const cropped = add(project, 'Before crop', 480); const middle = add(project, 'Middle', 960); const ranged = add(project, 'Ranged', 960, { endTick: 970 }); const tie = add(project, 'Tie', 960); const after = add(project, 'After crop', 1900);
    add(project, 'Before capture', 479); add(project, 'End excluded', 1920); add(project, 'Other marker', 960, { kind: 'marker' });
    const before = structuredClone(project); const result = mapSfxCues(project, deliverable, { pitchSemitones: 12, timingMilliseconds: 1 }, 48000, 60000, 24900);
    expect(result.cuePoints.map(cue => [cue.cueId, cue.marker.id, cue.sourceFrame, cue.frame])).toEqual([[2, late.id, 36000, 17948], [4, middle.id, 12000, 5948], [6, tie.id, 12000, 5948]]);
    expect(result.cueOmissions.map(omission => omission.marker)).toEqual([cropped, ranged, after]); expect(result.cueOmissions[0].frame).toBe(-52); expect(result.cueOmissions[1].reason).toMatch(/Ranged/); expect(result.cueOmissions[2].frame).toBe(29448); expect(result.warnings).toHaveLength(3);
    expect(project).toEqual(before); late.name = 'Changed'; expect(result.cuePoints[0].marker.name).toBe('Late first'); ranged.endTick = 1000; expect(result.cueOmissions[1].marker.endTick).toBe(970);
  });
  it('includes one-shot tail cues, preserves unsupported names exactly and keeps raw-source bounds independent of output bounds', () => {
    const { project, deliverable } = fixture(); deliverable.seamlessLoop = false;
    const tail = add(project, '尾音', 2040); const control = add(project, 'A\0B', 960); add(project, 'End excluded', 2160);
    const result = mapSfxCues(project, deliverable, { pitchSemitones: 0, timingMilliseconds: 0 }, 48000, 72000, 72000);
    expect(result.cuePoints.map(cue => [cue.marker.id, cue.frame])).toEqual([[tail.id, 66000], [control.id, 12000]]); expect(result.cuePoints.every(cue => cue.label === undefined && !!cue.labelOmission)).toBe(true); expect(result.cuePoints[1].marker.name).toBe('A\0B'); expect(result.warnings).toHaveLength(2);
    const short = mapSfxCues(project, deliverable, { pitchSemitones: 12, timingMilliseconds: 0 }, 48000, 66000, 72000); expect(short.cueOmissions).toMatchObject([{ marker: tail, sourceFrame: 66000, reason: 'Cue falls outside the raw rendered source.' }]); expect(short.cuePoints.map(cue => cue.marker.id)).toEqual([control.id]);
  });
  it('rounds fractional timing to the nearest whole frame and omits moved cues instead of clamping or wrapping them', () => {
    const { project, deliverable } = fixture(); deliverable.seamlessLoop = false; const start = add(project, 'Start', 480); const middle = add(project, 'Middle', 960);
    const result = mapSfxCues(project, deliverable, { pitchSemitones: 0, timingMilliseconds: 0.01 }, 48000, 60000, 60000); expect(result.cuePoints.map(cue => cue.frame)).toEqual([0, 12000]);
    const moved = mapSfxCues(project, deliverable, { pitchSemitones: -12, timingMilliseconds: -1.51 }, 48000, 60000, 15000); expect(moved.cuePoints).toEqual([]); expect(moved.cueOmissions.map(cue => [cue.marker.id, cue.frame])).toEqual([[start.id, -72], [middle.id, 23928]]);
  });
});
