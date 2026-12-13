import { describe, expect, it } from 'vitest';
import type { MidiClip } from '@aimuse/core';
import { authoredSettings, staleGrooveCapture } from '../../src/renderer/midi-groove-input';
import { tailValue } from '../../src/renderer/track-bounce-tail';
import { displayedNoteChange } from '../../src/renderer/displayed-note-change';
import { invalidNoteTargets } from '../fixtures/note-targets';
import { invalidGrooveFields, seed } from '../fixtures/groove';

describe('Groove authoring', () => {
  const fields = { grid: '240', offsets: '0,40', strength: '1' };
  const keys = { 'Groove grid ticks': 'grid', 'Groove offsets ticks': 'offsets', 'Groove strength': 'strength' };
  it('accepts the complete pattern', () => {
    expect(authoredSettings(fields)).toEqual({ gridTicks: 240, grooveOffsetsTicks: [0, 40], strength: 1 });
  });
  it.each(invalidGrooveFields)('rejects %s = %j', (field, value, message) => {
    expect(() => authoredSettings({ ...fields, [keys[field]]: value })).toThrow(message);
  });
  it.each(['selection', 'selection-order', 'start', 'unselected', 'CC', 'loop', 'order', 'clip-revision'])('requires recapture on %s changes', change => {
    const { project, clipId, selection } = seed();
    const clip = project.clips[clipId] as MidiClip;
    const snapshot = () => ({ projectId: project.id, projectCreatedAt: project.createdAt, clip: structuredClone(clip), scope: 'selected' as const, noteIds: [...selection] });
    const capture = snapshot();
    expect(staleGrooveCapture(capture, project, clip, selection)).toBe(false);
    if (change === 'selection') selection.splice(0, selection.length, clip.noteOrder[1]);
    if (change === 'selection-order') selection.reverse();
    if (change === 'start') clip.notes[clip.noteOrder[1]].startTick++;
    if (change === 'unselected') clip.notes[clip.noteOrder[4]].velocity = 0.4;
    if (change === 'CC') clip.controls.cc.value = 0.5;
    if (change === 'loop') clip.loopLengthTicks = 480;
    if (change === 'order') clip.noteOrder.reverse();
    if (change === 'clip-revision') clip.revision++;
    expect(staleGrooveCapture(capture, project, clip, selection)).toBe(true);
    expect(staleGrooveCapture(snapshot(), project, clip, selection)).toBe(false);
  });
});

it.each(['-1', '0.5', '1e3', '9007199254740992', '', '01'])('rejects invalid bounce tail %j', value => {
  expect(tailValue(value)).toBeUndefined();
});
it('accepts explicit zero and the last safe tick', () => {
  expect(tailValue('0')).toBe(0);
  expect(tailValue('9007199254740991')).toBe(Number.MAX_SAFE_INTEGER);
});
it.each(invalidNoteTargets)('refuses displayed MIDI %s = %s', (property, value) => {
  expect(displayedNoteChange({ property, value })).toBeUndefined();
});
it('converts displayed MIDI bounds once', () => {
  expect(displayedNoteChange({ property: 'velocity', value: '127' })).toEqual({ property: 'velocity', value: 1 });
  expect(displayedNoteChange({ property: 'channel', value: '1' })).toEqual({ property: 'channel', value: 0 });
  expect(displayedNoteChange({ property: 'channel', value: '16' })).toEqual({ property: 'channel', value: 15 });
  expect(displayedNoteChange({ property: 'durationTicks', value: '1' })).toEqual({ property: 'durationTicks', value: 1 });
});
