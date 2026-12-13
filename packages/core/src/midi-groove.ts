import { z } from 'zod';
import type { MidiClip, MidiNote } from './model';

const GrooveNoteIdsSchema = z.array(z.string().min(1).max(240)).min(1).max(100_000).refine(ids => new Set(ids).size === ids.length, 'Groove source note IDs must be unique.');
export const MIDI_GROOVE_SCOPE_JSON_SCHEMA = {
  allOf: [
    { if: { properties: { scope: { const: 'selected' } }, required: ['scope'] }, then: { required: ['noteIds'] } },
    { if: { properties: { scope: { const: 'all' } }, required: ['scope'] }, then: { not: { required: ['noteIds'] } } },
  ],
  description: 'Explicit additive note timing pattern. The safe cycle is gridTicks times the 2–64 offset count. Clip-local nearest unshifted grid steps choose slots; original off-grid timing is preserved. All source/result arithmetic and changed-note/clip revision budgets must be safe. Whole no-change operations are refused before history.',
};
export const MidiGrooveInputSchema = z.object({
  scope: z.enum(['selected', 'all']),
  noteIds: GrooveNoteIdsSchema.optional(),
  gridTicks: z.number().int().positive().safe(),
  grooveOffsetsTicks: z.array(z.number().int().safe()).min(2).max(64),
  strength: z.number().finite().min(0).max(1),
}).strict().superRefine((value, context) => {
  if (value.scope === 'selected' && value.noteIds === undefined) context.addIssue({ code: 'custom', path: ['noteIds'], message: 'Choose explicit source note IDs for selected Groove scope.' });
  if (value.scope === 'all' && value.noteIds !== undefined) context.addIssue({ code: 'custom', path: ['noteIds'], message: 'All Groove scope uses the full recorded note order; omit noteIds.' });
  if (!Number.isSafeInteger(value.gridTicks * value.grooveOffsetsTicks.length)) context.addIssue({ code: 'custom', path: ['gridTicks'], message: 'The complete Groove cycle must fit within exact tick bounds.' });
}).meta(MIDI_GROOVE_SCOPE_JSON_SCHEMA);
export type MidiGrooveInput = z.infer<typeof MidiGrooveInputSchema>;

function musicalValues(note: MidiNote) {
  return { startTick: note.startTick, durationTicks: note.durationTicks, pitch: note.pitch, velocity: note.velocity, releaseVelocity: note.releaseVelocity, channel: note.channel, probability: note.probability };
}
function validRevision(value: number) { return Number.isSafeInteger(value) && value >= 0; }

/** Shared Core/Main/proposal math. This helper reads no clock, actor, transport or arrangement state. */
export function previewMidiGroove(clip: MidiClip, authored: MidiGrooveInput) {
  const input = MidiGrooveInputSchema.parse(authored);
  if (!clip || clip.kind !== 'midi' || !validRevision(clip.revision) || !Array.isArray(clip.noteOrder) || !clip.notes || Array.isArray(clip.notes)) throw new Error('Groove needs a complete recorded MIDI clip and safe revision.');
  const recordedIds = Object.keys(clip.notes);
  if (recordedIds.length !== clip.noteOrder.length || new Set(clip.noteOrder).size !== clip.noteOrder.length
    || clip.noteOrder.some(id => !Object.hasOwn(clip.notes, id) || clip.notes[id]?.id !== id)) throw new Error('Groove needs the complete recorded note identity and order binding.');
  const sourceNoteIds = input.scope === 'all' ? [...clip.noteOrder] : [...input.noteIds!], grid = BigInt(input.gridTicks), steps = BigInt(input.grooveOffsetsTicks.length);
  const notes = sourceNoteIds.map(sourceNoteId => {
    if (!Object.hasOwn(clip.notes, sourceNoteId)) throw new Error('A selected Groove note is unavailable.');
    const note = clip.notes[sourceNoteId];
    if (note.id !== sourceNoteId || !validRevision(note.revision) || !Number.isSafeInteger(note.startTick) || note.startTick < 0
      || !Number.isSafeInteger(note.durationTicks) || note.durationTicks < 1 || !Number.isSafeInteger(note.startTick + note.durationTicks)) throw new Error('Groove source note timing, identity or revision is unsafe.');
    // Integer phase stays exact near MAX. No rounded grid position replaces the recorded start.
    const tick = BigInt(note.startTick), quotient = tick / grid, remainder = tick % grid, nearest = quotient + (remainder * 2n >= grid ? 1n : 0n);
    const nearestGridStep = Number(nearest), patternIndex = Number(nearest % steps), offsetTicks = input.grooveOffsetsTicks[patternIndex], scaled = input.strength * offsetTicks;
    if (!Number.isSafeInteger(nearestGridStep) || !Number.isFinite(scaled) || Math.abs(scaled) > Number.MAX_SAFE_INTEGER) throw new Error('Groove phase or scaled offset exceeds exact arithmetic bounds.');
    const appliedDeltaTicks = Math.round(scaled), proposedStartTick = appliedDeltaTicks === 0 ? note.startTick : note.startTick + appliedDeltaTicks, proposedEndTick = proposedStartTick + note.durationTicks;
    if (!Number.isSafeInteger(appliedDeltaTicks) || !Number.isSafeInteger(proposedStartTick) || proposedStartTick < 0 || !Number.isSafeInteger(proposedEndTick)) throw new Error('Groove would create negative or unsafe full note timing. No notes were changed.');
    const source = musicalValues(note);
    return { sourceNoteId, sourceRevision: note.revision, source, proposed: { ...source, startTick: proposedStartTick }, sourceEndTick: note.startTick + note.durationTicks,
      proposedEndTick, nearestGridStep, patternIndex, offsetTicks, appliedDeltaTicks, changed: proposedStartTick !== note.startTick };
  });
  const changedNoteIds = notes.filter(note => note.changed).map(note => note.sourceNoteId);
  if (changedNoteIds.length && (!Number.isSafeInteger(clip.revision + 1) || changedNoteIds.some(id => !Number.isSafeInteger(clip.notes[id].revision + 1)))) throw new Error('The complete changed Groove note and clip revision budget is unavailable.');
  return { clipId: clip.id, sourceClipRevision: clip.revision, scope: input.scope, sourceNoteIds, settings: { gridTicks: input.gridTicks, grooveOffsetsTicks: [...input.grooveOffsetsTicks], strength: input.strength },
    cycleTicks: input.gridTicks * input.grooveOffsetsTicks.length, notes, changedNoteIds, changedCount: changedNoteIds.length, unchangedSelectedNoteCount: notes.length - changedNoteIds.length,
    unchangedClipNoteCount: recordedIds.length - changedNoteIds.length, resultNoteOrder: [...clip.noteOrder], canonicalTouchedNoteCount: changedNoteIds.length, canonicalClipRevisionIncrement: changedNoteIds.length ? 1 : 0 };
}
