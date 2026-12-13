import { describe, expect, it } from 'vitest';
import { createProject, entityBase, type MidiClip } from '@aimuse/core';
import { audioExportRange, hasExportSelection } from '../../src/renderer/audio-export-options';

describe('human audio export ranges', () => {
  it('keeps default export inference and converts a real tail using tempo at the arrangement end', () => {
    const project = createProject('song');
    expect(audioExportRange(project, { range: 'full', tailSeconds: 0 })).toEqual({});
    const tempo = { ...entityBase('tempo'), tick: 3840, bpm: 60, curve: 'step' as const }; project.tempoEvents[tempo.id] = tempo; project.tempoOrder.push(tempo.id);
    const before = structuredClone(project);
    expect(audioExportRange(project, { range: 'full', tailSeconds: 2 })).toEqual({ startTick: 0, endTick: 5760 });
    expect(project).toEqual(before);
  });

  it('starts the tail after the latest authored clip rather than the minimum arrangement length', () => {
    const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
    const clip: MidiClip = { ...entityBase('clip'), trackId: track.id, kind: 'midi', name: 'Late phrase', color: track.color, startTick: 9600, durationTicks: 1920, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: {}, noteOrder: [], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    project.clips[clip.id] = clip; track.clipIds.push(clip.id);
    expect(audioExportRange(project, { range: 'full', tailSeconds: 1 })).toEqual({ startTick: 0, endTick: 13440 });
    expect(audioExportRange(project, { range: 'selection', tailSeconds: 1.25 }, { startTick: 960, endTick: 1920 })).toEqual({ startTick: 960, endTick: 4320 });
  });

  it('rejects unavailable or invalid selections and invalid tail durations', () => {
    const project = createProject('song');
    for (const selection of [undefined, {}, { startTick: -1, endTick: 10 }, { startTick: 10, endTick: 10 }, { startTick: 10, endTick: Infinity }, { startTick: 0.5, endTick: 10 }]) {
      expect(hasExportSelection(selection)).toBe(false); expect(() => audioExportRange(project, { range: 'selection', tailSeconds: 0 }, selection)).toThrow(/Select a clip/);
    }
    for (const tailSeconds of [-1, 60.001, NaN, Infinity]) expect(() => audioExportRange(project, { range: 'full', tailSeconds })).toThrow(/between 0 and 60/);
  });
});
