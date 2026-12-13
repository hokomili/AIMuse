import { z } from 'zod';
import { entityBase } from '../../packages/core/src/defaults';
import type { Actor, SfxDeliverable } from '@aimuse/core';
import { builtinDeviceDefaults } from './builtin-device-defaults';
import { compileScore, ScoreSchema } from './musical-score';

export const starterKinds = ['chords', 'drums', 'pickup', 'confirm', 'impact', 'explore', 'chase'] as const;
export type StarterKind = typeof starterKinds[number];
export const starterNames: Record<StarterKind, string> = {
  chords: 'Electric keys', drums: 'Pocket drums', pickup: 'Crystal pickup', confirm: 'Confirm', impact: 'Low impact',
  explore: 'Exploration loop', chase: 'Chase loop',
};
export const StarterSchema = z.object({
  kind: z.enum(starterKinds),
  name: z.string().trim().min(1).max(70).optional().describe('Track label. WAV deliverables also include a short ID.'),
  at: z.number().min(0).max(1_000_000).default(0).describe('Placement in quarter notes.'),
  transpose: z.number().int().min(-12).max(12).default(0),
  variants: z.number().int().min(1).max(16).optional(),
}).strict().superRefine((value, ctx) => {
  if (Math.abs(value.at * 960 - Math.round(value.at * 960)) > 1e-6) ctx.addIssue({ code: 'custom', message: 'Use the 960 PPQ grid.' });
  if (value.kind === 'drums' && value.transpose) ctx.addIssue({ code: 'custom', message: 'Drum keys select instruments. Omit transpose.' });
  if (value.variants !== undefined && !['pickup', 'confirm', 'impact'].includes(value.kind)) ctx.addIssue({ code: 'custom', message: 'Only one-shot effects accept variants.' });
}).describe('Insert editable parts. Effects and game loops include WAV deliverables. Their ranges export the full mix.');

const drums = [[0, 36, .25, 108], [1, 38, .25, 96], [2, 36, .25, 98], [2.5, 36, .25, 82], [3, 38, .25, 98],
  ...Array.from({ length: 8 }, (_, i) => [i / 2, 42, .25, i % 2 ? 50 : 75])];
const cues = {
  pickup: [[0, 76, .125, 88], [.125, 83, .125, 80], [.25, 88, .375, 72]],
  confirm: [[0, 69, .175, 79], [.2, 76, .325, 70]],
  impact: [[0, 48, .0625, 108], [.0625, 40, .0875, 96], [.15, 33, .35, 85]],
};

export function compileStarter({ kind, name = starterNames[kind], at, transpose, variants }: z.infer<typeof StarterSchema>, actor: Actor) {
  const loop = kind === 'explore' || kind === 'chase';
  const effect = kind === 'pickup' || kind === 'confirm' || kind === 'impact';
  const parts: { name: string; beats: number; notes: number[][]; program?: number; bank?: number; repeat?: number }[] = [];
  if (kind === 'chords') {
    parts.push({ name, beats: 16, program: 4, notes: [[60, 64, 67, 71], [57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 69]]
      .flatMap((pitches, bar) => pitches.map((pitch, i) => [bar * 4, pitch, 3.75, 76 - i * 3])) });
  } else if (kind === 'drums') {
    parts.push({ name, beats: 4, repeat: 4, bank: 128, notes: drums });
  } else if (effect) {
    parts.push({ name, beats: 1, notes: cues[kind] });
  } else {
    // Matching key, harmony and length let a game switch intensity at a loop boundary.
    const roots = [50, 46, 53, 48];
    const fast = kind === 'chase';
    const pattern = fast ? [12, 19, 24, 26, 19, 24, 19, 14] : [12, 19, 26, 24];
    parts.push({ name, beats: 16, program: 10, notes: roots.flatMap((root, bar) =>
      pattern.map((interval, i) => [bar * 4 + i * 4 / pattern.length, root + interval, fast ? .35 : .8, i % 2 ? 56 : 75])) });
    parts.push({ name: name + ' · Bass', beats: 16, program: 33, notes: roots.flatMap((root, bar) =>
      (fast ? [0, 1.5, 2, 3] : [0]).map(offset => [bar * 4 + offset, root - 12, fast ? .45 : 3.6, 75])) });
    if (fast) parts.push({ name: name + ' · Beat', beats: 4, repeat: 4, bank: 128, notes: drums });
  }
  const result = compileScore(ScoreSchema.parse(parts.map(part => ({ ...part, at,
    notes: part.notes.map(([start, key, length, velocity]) => [start, key + (part.bank === 128 ? 0 : transpose), length, velocity]),
  }))), actor);
  if (effect) {
    const op = result.operations.find(op => op.kind === 'device.add')!;
    const synth = builtinDeviceDefaults('subtractive-synth');
    synth.parameters.waveform.value = kind === 'impact' ? 1 : 0;
    synth.parameters.cutoff.value = kind === 'impact' ? 650 : 7200;
    synth.parameters.attack.value = .002;
    synth.parameters.decay.value = .08;
    synth.parameters.sustain.value = .22;
    synth.parameters.release.value = .09;
    const device = { ...entityBase('device', actor), ...synth, trackId: op.device.trackId };
    op.device = device;
    result.created[0].deviceId = device.id;
  }
  const startTick = Math.round(at * 960), endTick = startTick + (effect ? 1 : 16) * 960;
  const section = loop ? { ...entityBase('section', actor), startTick, endTick, name,
    color: kind === 'chase' ? '#f0a55a' : '#21baa4', energy: kind === 'chase' ? .9 : .35 } : undefined;
  if (section) result.operations.push({ kind: 'section.add', section });
  let deliverable: SfxDeliverable | undefined;
  if (loop || effect) {
    const base = entityBase('sfx-deliverable', actor);
    deliverable = {
      ...base, name: name + ' ' + base.id.slice(-6), startTick, endTick, tags: [kind],
      variantCount: loop ? 1 : variants ?? 3, seamlessLoop: loop, tailMilliseconds: loop ? 0 : 160,
      variation: { seed: 1, pitchRangeSemitones: loop ? 0 : 1, gainRangeDb: loop ? 0 : 1, timingRangeMilliseconds: 0 },
      targetLufs: -16, namingTemplate: '{project}_{name}_{index}', exportFormat: 'wav',
    };
    result.operations.push({ kind: 'sfx-deliverable.add', deliverable });
  }
  return { ...result, range: { startTick, endTick }, sectionId: section?.id, deliverableId: deliverable?.id };
}
