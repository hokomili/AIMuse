import { z } from 'zod';
import { createTrack, entityBase } from '../../packages/core/src/defaults';
import type { Actor, MidiClip, ProjectOperation } from '@aimuse/core';
import { builtinDeviceDefaults } from './builtin-device-defaults';
import { BUNDLED_SOUNDFONT, DEFAULT_SOUNDFONT } from './soundfont-library';

const PPQ = 960;
const colors = ['#9688ff', '#21baa4', '#f0a55a', '#ed7298', '#639cff', '#b0ce5a'];
const ticks = (beats: number) => Math.round(beats * PPQ);
const beat = z.number().min(0).max(1_000_000).refine(
  value => Math.abs(value * PPQ - ticks(value)) < 1e-6, 'Use quarter-note beats on the 960 PPQ grid.',
);
const duration = beat.refine(value => ticks(value) > 0, 'A duration must span at least one tick.');
const note = z.tuple([beat, z.number().int().min(0).max(127), duration, z.number().int().min(1).max(127)])
  .describe('[start in beats relative to the clip, MIDI pitch 0–127, length in beats, MIDI velocity 1–127]');
const target = z.object({
  id: z.string().min(1).max(240), revision: z.number().int().nonnegative(),
  kind: z.enum(['instrument', 'midi']), createdAt: z.string().datetime(), createdBy: z.string().min(1).max(240),
}).strict();
const part = z.object({
  name: z.string().trim().min(1).max(120),
  at: beat.default(0).describe('Project start in quarter notes, zero-based.'),
  beats: duration.describe('Clip length in quarter notes.'),
  repeat: z.number().int().min(1).max(128).default(1).describe('Play the phrase this many times using a single looped clip.'),
  target: target.optional().describe('Copy target from project_observe tracks to append a clip without changing the instrument. Omit to create a playable track.'),
  bank: z.number().int().min(0).max(128).optional().describe('Bundled SoundFont bank, default 0. Use 128 for drums.'),
  program: z.number().int().min(0).max(127).optional().describe('Zero-based SoundFont program, default 0. Search aimuse_help presets.'),
  notes: z.array(note).min(1).max(2048),
}).strict().superRefine((value, ctx) => {
  if (value.target && (value.bank !== undefined || value.program !== undefined)) {
    ctx.addIssue({ code: 'custom', message: 'Existing tracks keep their devices. Omit bank and program.' });
  } else if (!value.target && !BUNDLED_SOUNDFONT.presets.some(p => p.bank === (value.bank ?? 0) && p.program === (value.program ?? 0))) {
    ctx.addIssue({ code: 'custom', message: 'Unknown bundled preset. Use aimuse_help presets.' });
  }
  const outside = value.notes.findIndex(([start, , length]) => ticks(start) + ticks(length) > ticks(value.beats));
  if (outside >= 0) ctx.addIssue({ code: 'custom', path: ['notes', outside], message: 'Note extends beyond the phrase. Increase beats or shorten the note.' });
});
export const ScoreSchema = z.array(part).min(1).max(32).superRefine((parts, ctx) => {
  if (parts.reduce((sum, p) => sum + p.notes.length, 0) > 4096) ctx.addIssue({ code: 'custom', message: 'A score accepts up to 4096 written notes.' });
  const targets = parts.flatMap(p => p.target ? [p.target.id] : []);
  if (new Set(targets).size !== targets.length) ctx.addIssue({ code: 'custom', message: 'Use one phrase per existing track in a score so each target has one revision guard.' });
}).describe('One atomic arrangement. Each part creates a track with a bundled instrument or adds a clip to one observed target. Times are quarter-note beats.');

/** Build ordinary operations. Only committed results may expose these freshly allocated IDs. */
export function compileScore(parts: z.infer<typeof ScoreSchema>, actor: Actor) {
  const operations: ProjectOperation[] = [];
  const created = parts.map(({ name, at, beats, repeat, bank = 0, program = 0, notes, target }, index) => {
    const color = colors[index % colors.length];
    let trackId: string;
    let deviceId: string | undefined;
    if (target) trackId = target.id;
    else {
      const track = createTrack('instrument', name, color, actor);
      trackId = track.id;
      const device = { ...entityBase('device', actor), ...builtinDeviceDefaults('soundfont'), trackId, soundfont: { ...DEFAULT_SOUNDFONT, bank, program } };
      deviceId = device.id;
      operations.push({ kind: 'track.add', track }, { kind: 'device.add', device, expectedDestinationOrder: [] });
    }
    const clip: MidiClip = {
      ...entityBase('clip', actor), kind: 'midi', name, color, trackId, startTick: ticks(at), durationTicks: ticks(beats) * repeat,
      muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' },
      loopEnabled: repeat > 1, ...(repeat > 1 ? { loopLengthTicks: ticks(beats) } : {}),
      notes: {}, noteOrder: [], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [],
    };
    for (const [start, pitch, length, velocity] of notes) {
      const note = { ...entityBase('note', actor), startTick: ticks(start), pitch, durationTicks: ticks(length),
        velocity: velocity / 127, releaseVelocity: 0.5, probability: 1, channel: 0 };
      clip.noteOrder.push(note.id);
      clip.notes[note.id] = note;
    }
    operations.push({ kind: 'clip.add', clip, ...(target ? { expectedTrackReference: {
      revision: target.revision, kind: target.kind, createdAt: target.createdAt, createdBy: target.createdBy,
    } } : {}) });
    return { name, trackId, deviceId, clipId: clip.id, notes: notes.length };
  });
  return { operations, created };
}
