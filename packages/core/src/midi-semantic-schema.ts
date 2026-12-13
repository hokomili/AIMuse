import { z } from 'zod';
import { MidiGrooveInputSchema, MIDI_GROOVE_SCOPE_JSON_SCHEMA } from './midi-groove';

/** Shared wire/direct-reducer admission; selection membership needs the live clip. */
const LegacyMidiSemanticOperationSchema = z.object({
  kind: z.literal('midi.semantic'),
  clipId: z.string().min(1).max(240),
  noteIds: z.array(z.string().min(1).max(240)).min(1).max(100_000).refine(ids => new Set(ids).size === ids.length, 'Selected MIDI note IDs must be unique.').describe('Omit for all clip notes. Explicit selections must be nonempty, unique and refer to existing notes.').optional(),
  action: z.enum(['quantize', 'humanize', 'transpose', 'legato', 'duplicate', 'arpeggiate']),
  gridTicks: z.number().int().positive().optional(),
  strength: z.number().min(0).max(1).optional(),
  seed: z.number().int().optional(),
  timingTicks: z.number().int().nonnegative().optional(),
  velocityAmount: z.number().min(0).max(1).optional(),
  semitones: z.number().int().min(-127).max(127).optional(),
  gapTicks: z.number().int().optional(),
  offsetTicks: z.number().int().optional(),
  stepTicks: z.number().int().positive().optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
}).strict();

const MidiGrooveOperationSchema = MidiGrooveInputSchema.safeExtend({
  kind: z.literal('midi.semantic'), clipId: z.string().min(1).max(240), action: z.literal('groove'),
  expectedRevision: z.number().int().nonnegative().optional(),
}).strict().meta(MIDI_GROOVE_SCOPE_JSON_SCHEMA);

/** Legacy six-action admission remains the original strict schema. Groove has its own authored contract. */
export const MidiSemanticOperationSchema = z.union([LegacyMidiSemanticOperationSchema, MidiGrooveOperationSchema]);
