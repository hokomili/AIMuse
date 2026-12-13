import { AIMuseProjectSchema, type Clip, type MidiControlEvent, type MidiNote, type MidiPitchBendEvent } from '@aimuse/core';
import { z } from 'zod';
import { HumanVariantOrderChangeSchema, type HumanVariantOrderEntry } from './human-variant-orders';

const recordedAudioFields = AIMuseProjectSchema.shape.clips.valueType.options[0].shape;
const recordedMidi = AIMuseProjectSchema.shape.clips.valueType.options[1].shape;
const recordedNoteValues = recordedMidi.notes.valueType.shape;
const recordedControlValues = recordedMidi.controls.valueType.shape;
const recordedBendValues = recordedMidi.pitchBends.valueType.shape;
const recordedWarpValues = recordedAudioFields.warpMarkers.element.shape;
function recordedFrames<Schema extends z.ZodTypeAny>(value: Schema) {
  return z.object({ base: value.nullable(), main: value.nullable(), variant: value.nullable() }).strict();
}
export const HumanVariantClipChangeKindSchema = z.enum(['unchanged', 'added', 'removed', 'changed']);
export type HumanVariantClipChangeKind = z.infer<typeof HumanVariantClipChangeKindSchema>;
export const HumanVariantClipValuesSchema = z.object({ name: z.string(), kind: z.enum(['audio', 'midi']), trackId: z.string(), startTick: recordedAudioFields.startTick, durationTicks: recordedAudioFields.durationTicks }).strict();
export type HumanVariantClipValues = z.infer<typeof HumanVariantClipValuesSchema>;
export const HumanVariantWarpMarkerValuesSchema = z.object({ id: z.string(), sourceSample: recordedWarpValues.sourceSample, projectTick: recordedWarpValues.projectTick }).strict();
export type HumanVariantWarpMarkerValues = z.infer<typeof HumanVariantWarpMarkerValuesSchema>;
export const HumanVariantWarpMarkerFrameSchema = z.discriminatedUnion('kind', [z.object({ kind: z.literal('audio'), markers: z.array(HumanVariantWarpMarkerValuesSchema) }).strict(), z.object({ kind: z.literal('midi') }).strict()]).nullable();
export type HumanVariantWarpMarkerFrame = z.infer<typeof HumanVariantWarpMarkerFrameSchema>;
export const HumanVariantWarpMarkerFramesSchema = recordedFrames(HumanVariantWarpMarkerFrameSchema);
export type HumanVariantWarpMarkerFrames = z.infer<typeof HumanVariantWarpMarkerFramesSchema>;
export const HumanVariantClipColorFramesSchema = recordedFrames(z.string());
export type HumanVariantClipColorFrames = z.infer<typeof HumanVariantClipColorFramesSchema>;
export const HumanVariantClipTakeLaneSchema = z.object({ takeLaneId: recordedAudioFields.takeLaneId }).strict();
export type HumanVariantClipTakeLane = z.infer<typeof HumanVariantClipTakeLaneSchema>;
export const HumanVariantClipTakeLaneFramesSchema = recordedFrames(HumanVariantClipTakeLaneSchema);
export type HumanVariantClipTakeLaneFrames = z.infer<typeof HumanVariantClipTakeLaneFramesSchema>;
export const HumanVariantClipMixSchema = z.object({ gainDb: recordedAudioFields.gainDb, muted: recordedAudioFields.muted }).strict();
export type HumanVariantClipMix = z.infer<typeof HumanVariantClipMixSchema>;
export const HumanVariantClipMixFramesSchema = recordedFrames(HumanVariantClipMixSchema);
export type HumanVariantClipMixFrames = z.infer<typeof HumanVariantClipMixFramesSchema>;
export const HumanVariantClipShapingSchema = z.object({ fadeIn: recordedAudioFields.fadeIn, fadeOut: recordedAudioFields.fadeOut, loopEnabled: recordedAudioFields.loopEnabled, loopLengthTicks: recordedAudioFields.loopLengthTicks }).strict();
export type HumanVariantClipShaping = z.infer<typeof HumanVariantClipShapingSchema>;
export const HumanVariantClipShapingFramesSchema = recordedFrames(HumanVariantClipShapingSchema);
export type HumanVariantClipShapingFrames = z.infer<typeof HumanVariantClipShapingFramesSchema>;
export const HumanVariantClipAudioValuesSchema = z.object({ kind: recordedAudioFields.kind, assetId: recordedAudioFields.assetId, sourceStartSample: recordedAudioFields.sourceStartSample, sourceDurationSamples: recordedAudioFields.sourceDurationSamples, transposeSemitones: recordedAudioFields.transposeSemitones, stretchMode: recordedAudioFields.stretchMode, reverse: recordedAudioFields.reverse }).strict();
export type HumanVariantClipAudioValues = z.infer<typeof HumanVariantClipAudioValuesSchema>;
export const HumanVariantClipAudioFrameSchema = z.discriminatedUnion('kind', [HumanVariantClipAudioValuesSchema, z.object({ kind: z.literal('midi') }).strict()]).nullable();
export type HumanVariantClipAudioFrame = z.infer<typeof HumanVariantClipAudioFrameSchema>;
export const HumanVariantClipAudioFramesSchema = recordedFrames(HumanVariantClipAudioFrameSchema);
export type HumanVariantClipAudioFrames = z.infer<typeof HumanVariantClipAudioFramesSchema>;
const midiCount = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const HumanVariantClipMidiCountFrameSchema = z.discriminatedUnion('kind', [z.object({ kind: z.literal('midi'), notes: midiCount, controls: midiCount, pitchBends: midiCount }).strict(), z.object({ kind: z.literal('audio') }).strict()]).nullable();
export type HumanVariantClipMidiCountFrame = z.infer<typeof HumanVariantClipMidiCountFrameSchema>;
export const HumanVariantClipMidiCountFramesSchema = recordedFrames(HumanVariantClipMidiCountFrameSchema);
export type HumanVariantClipMidiCountFrames = z.infer<typeof HumanVariantClipMidiCountFramesSchema>;
export const HumanVariantMidiNoteValuesSchema = z.object({ startTick: recordedNoteValues.startTick, durationTicks: recordedNoteValues.durationTicks, pitch: recordedNoteValues.pitch, velocity: recordedNoteValues.velocity, releaseVelocity: recordedNoteValues.releaseVelocity, channel: recordedNoteValues.channel, probability: recordedNoteValues.probability }).strict();
export type HumanVariantMidiNoteValues = z.infer<typeof HumanVariantMidiNoteValuesSchema>;
export const HumanVariantMidiNoteChangeSchema = z.object({ noteId: z.string(), values: recordedFrames(HumanVariantMidiNoteValuesSchema) }).strict();
export type HumanVariantMidiNoteChange = z.infer<typeof HumanVariantMidiNoteChangeSchema>;
const clipKinds = recordedFrames(z.enum(['audio', 'midi']));
export const HumanVariantClipMidiNotesSchema = z.object({ kinds: clipKinds, notes: z.array(HumanVariantMidiNoteChangeSchema) }).strict();
export type HumanVariantClipMidiNotes = z.infer<typeof HumanVariantClipMidiNotesSchema>;
export const HumanVariantMidiControlValuesSchema = z.object({ tick: recordedControlValues.tick, controller: recordedControlValues.controller, value: recordedControlValues.value, channel: recordedControlValues.channel }).strict();
export type HumanVariantMidiControlValues = z.infer<typeof HumanVariantMidiControlValuesSchema>;
export const HumanVariantMidiControlChangeSchema = z.object({ eventId: z.string(), values: recordedFrames(HumanVariantMidiControlValuesSchema) }).strict();
export type HumanVariantMidiControlChange = z.infer<typeof HumanVariantMidiControlChangeSchema>;
export const HumanVariantClipMidiControlsSchema = z.object({ kinds: clipKinds, events: z.array(HumanVariantMidiControlChangeSchema) }).strict();
export type HumanVariantClipMidiControls = z.infer<typeof HumanVariantClipMidiControlsSchema>;
export const HumanVariantMidiBendValuesSchema = z.object({ tick: recordedBendValues.tick, value: recordedBendValues.value, channel: recordedBendValues.channel }).strict();
export type HumanVariantMidiBendValues = z.infer<typeof HumanVariantMidiBendValuesSchema>;
export const HumanVariantMidiBendChangeSchema = z.object({ eventId: z.string(), values: recordedFrames(HumanVariantMidiBendValuesSchema) }).strict();
export type HumanVariantMidiBendChange = z.infer<typeof HumanVariantMidiBendChangeSchema>;
export const HumanVariantClipMidiBendsSchema = z.object({ kinds: clipKinds, events: z.array(HumanVariantMidiBendChangeSchema) }).strict();
export type HumanVariantClipMidiBends = z.infer<typeof HumanVariantClipMidiBendsSchema>;
export const HUMAN_VARIANT_MIDI_ORDER_FIELDS = ['noteOrder', 'controlOrder', 'pitchBendOrder'] as const;
export type HumanVariantMidiOrderField = typeof HUMAN_VARIANT_MIDI_ORDER_FIELDS[number];
export const HumanVariantClipMidiOrdersSchema = z.object({ kinds: clipKinds, orders: z.object({ noteOrder: HumanVariantOrderChangeSchema.optional(), controlOrder: HumanVariantOrderChangeSchema.optional(), pitchBendOrder: HumanVariantOrderChangeSchema.optional() }).strict() }).strict();
export type HumanVariantClipMidiOrders = z.infer<typeof HumanVariantClipMidiOrdersSchema>;
export const HumanVariantClipChangeSchema = z.object({
  clipId: z.string(), branchChange: HumanVariantClipChangeKindSchema, mainChange: HumanVariantClipChangeKindSchema, conflict: z.boolean(),
  values: recordedFrames(HumanVariantClipValuesSchema),
  mix: HumanVariantClipMixFramesSchema.optional(), shaping: HumanVariantClipShapingFramesSchema.optional(), audio: HumanVariantClipAudioFramesSchema.optional(),
  midiCounts: HumanVariantClipMidiCountFramesSchema.optional(), midiNotes: HumanVariantClipMidiNotesSchema.optional(), midiControls: HumanVariantClipMidiControlsSchema.optional(),
  midiPitchBends: HumanVariantClipMidiBendsSchema.optional(), midiOrders: HumanVariantClipMidiOrdersSchema.optional(), takeLane: HumanVariantClipTakeLaneFramesSchema.optional(),
  color: HumanVariantClipColorFramesSchema.optional(), warpMarkers: HumanVariantWarpMarkerFramesSchema.optional(),
}).strict();
export type HumanVariantClipChange = z.infer<typeof HumanVariantClipChangeSchema>;

function ownClip(clips: Record<string, Clip>, id: string): Clip | undefined {
  return Object.prototype.hasOwnProperty.call(clips, id) ? clips[id] : undefined;
}

function recordedValues(clip: Clip | undefined): HumanVariantClipValues | null {
  return clip ? { name: clip.name, kind: clip.kind, trackId: clip.trackId, startTick: clip.startTick, durationTicks: clip.durationTicks } : null;
}

function recordedTakeLane(clip: Clip | undefined): HumanVariantClipTakeLane | null {
  return clip ? { ...(clip.takeLaneId === undefined ? {} : { takeLaneId: clip.takeLaneId }) } : null;
}

function recordedWarpMarkers(clip: Clip | undefined): HumanVariantWarpMarkerFrame {
  if (!clip) return null;
  return clip.kind === 'midi' ? { kind: 'midi' } : { kind: 'audio', markers: clip.warpMarkers.map(({ id, sourceSample, projectTick }) => ({ id, sourceSample, projectTick })) };
}

function recordedMix(clip: Clip | undefined): HumanVariantClipMix | null {
  return clip ? { gainDb: clip.gainDb, muted: clip.muted } : null;
}

function recordedShaping(clip: Clip | undefined): HumanVariantClipShaping | null {
  return clip ? { fadeIn: { durationTicks: clip.fadeIn.durationTicks, curve: clip.fadeIn.curve }, fadeOut: { durationTicks: clip.fadeOut.durationTicks, curve: clip.fadeOut.curve }, loopEnabled: clip.loopEnabled, ...(clip.loopLengthTicks === undefined ? {} : { loopLengthTicks: clip.loopLengthTicks }) } : null;
}

function recordedAudio(clip: Clip | undefined): HumanVariantClipAudioFrame {
  if (!clip) return null;
  return clip.kind === 'midi' ? { kind: 'midi' } : { kind: 'audio', assetId: clip.assetId, sourceStartSample: clip.sourceStartSample, sourceDurationSamples: clip.sourceDurationSamples, transposeSemitones: clip.transposeSemitones, stretchMode: clip.stretchMode, reverse: clip.reverse };
}

function recordedMidiCounts(clip: Clip | undefined): HumanVariantClipMidiCountFrame {
  if (!clip) return null;
  return clip.kind === 'audio' ? { kind: 'audio' } : { kind: 'midi', notes: Object.keys(clip.notes).length, controls: Object.keys(clip.controls).length, pitchBends: Object.keys(clip.pitchBends).length };
}

function recordedNote(notes: Record<string, MidiNote>, id: string): HumanVariantMidiNoteValues | null {
  const note = Object.prototype.hasOwnProperty.call(notes, id) ? notes[id] : undefined;
  return note ? { startTick: note.startTick, durationTicks: note.durationTicks, pitch: note.pitch, velocity: note.velocity, releaseVelocity: note.releaseVelocity, channel: note.channel, probability: note.probability } : null;
}

function recordedMidiNotes(original: Clip | undefined, current: Clip | undefined, proposed: Clip | undefined, sameContent: (left: unknown, right: unknown) => boolean): HumanVariantClipMidiNotes | undefined {
  if (original?.kind !== 'midi' && current?.kind !== 'midi' && proposed?.kind !== 'midi') return undefined;
  const base = original?.kind === 'midi' ? original.notes : {}; const main = current?.kind === 'midi' ? current.notes : {}; const variant = proposed?.kind === 'midi' ? proposed.notes : {};
  const kinds = { base: original?.kind ?? null, main: current?.kind ?? null, variant: proposed?.kind ?? null };
  const notes: HumanVariantMidiNoteChange[] = [];
  for (const noteId of new Set([...Object.keys(base), ...Object.keys(main), ...Object.keys(variant)])) {
    const values = { base: recordedNote(base, noteId), main: recordedNote(main, noteId), variant: recordedNote(variant, noteId) };
    if (!sameContent(values.base, values.main) || !sameContent(values.base, values.variant)) notes.push({ noteId, values });
  }
  return notes.length > 0 || kinds.base !== kinds.main || kinds.base !== kinds.variant ? { kinds, notes } : undefined;
}

function recordedControl(events: Record<string, MidiControlEvent>, id: string): HumanVariantMidiControlValues | null {
  const event = Object.prototype.hasOwnProperty.call(events, id) ? events[id] : undefined;
  return event ? { tick: event.tick, controller: event.controller, value: event.value, channel: event.channel } : null;
}

function recordedMidiControls(original: Clip | undefined, current: Clip | undefined, proposed: Clip | undefined, sameContent: (left: unknown, right: unknown) => boolean): HumanVariantClipMidiControls | undefined {
  if (original?.kind !== 'midi' && current?.kind !== 'midi' && proposed?.kind !== 'midi') return undefined;
  const base = original?.kind === 'midi' ? original.controls : {}; const main = current?.kind === 'midi' ? current.controls : {}; const variant = proposed?.kind === 'midi' ? proposed.controls : {};
  const kinds = { base: original?.kind ?? null, main: current?.kind ?? null, variant: proposed?.kind ?? null };
  const events: HumanVariantMidiControlChange[] = [];
  for (const eventId of new Set([...Object.keys(base), ...Object.keys(main), ...Object.keys(variant)])) {
    const values = { base: recordedControl(base, eventId), main: recordedControl(main, eventId), variant: recordedControl(variant, eventId) };
    if (!sameContent(values.base, values.main) || !sameContent(values.base, values.variant)) events.push({ eventId, values });
  }
  return events.length > 0 || kinds.base !== kinds.main || kinds.base !== kinds.variant ? { kinds, events } : undefined;
}

function recordedBend(events: Record<string, MidiPitchBendEvent>, id: string): HumanVariantMidiBendValues | null {
  const event = Object.prototype.hasOwnProperty.call(events, id) ? events[id] : undefined;
  return event ? { tick: event.tick, value: event.value, channel: event.channel } : null;
}

function recordedMidiBends(original: Clip | undefined, current: Clip | undefined, proposed: Clip | undefined, sameContent: (left: unknown, right: unknown) => boolean): HumanVariantClipMidiBends | undefined {
  if (original?.kind !== 'midi' && current?.kind !== 'midi' && proposed?.kind !== 'midi') return undefined;
  const base = original?.kind === 'midi' ? original.pitchBends : {}; const main = current?.kind === 'midi' ? current.pitchBends : {}; const variant = proposed?.kind === 'midi' ? proposed.pitchBends : {};
  const kinds = { base: original?.kind ?? null, main: current?.kind ?? null, variant: proposed?.kind ?? null };
  const events: HumanVariantMidiBendChange[] = [];
  for (const eventId of new Set([...Object.keys(base), ...Object.keys(main), ...Object.keys(variant)])) {
    const values = { base: recordedBend(base, eventId), main: recordedBend(main, eventId), variant: recordedBend(variant, eventId) };
    if (!sameContent(values.base, values.main) || !sameContent(values.base, values.variant)) events.push({ eventId, values });
  }
  return events.length > 0 || kinds.base !== kinds.main || kinds.base !== kinds.variant ? { kinds, events } : undefined;
}

function orderNumber(value: number): string { return Object.is(value, -0) ? '-0' : String(value); }

function recordedMidiOrderEntries(clip: Clip | undefined, field: HumanVariantMidiOrderField): HumanVariantOrderEntry[] {
  if (clip?.kind !== 'midi') return [];
  return clip[field].map(id => {
    let label = 'Unavailable event';
    if (field === 'noteOrder') {
      const note = Object.prototype.hasOwnProperty.call(clip.notes, id) ? clip.notes[id] : undefined;
      if (note) label = `Pitch ${orderNumber(note.pitch)} · Start ${orderNumber(note.startTick)} ticks`;
    } else if (field === 'controlOrder') {
      const event = Object.prototype.hasOwnProperty.call(clip.controls, id) ? clip.controls[id] : undefined;
      if (event) label = `CC ${orderNumber(event.controller)} · Tick ${orderNumber(event.tick)} · Channel ${orderNumber(event.channel)}`;
    } else {
      const event = Object.prototype.hasOwnProperty.call(clip.pitchBends, id) ? clip.pitchBends[id] : undefined;
      if (event) label = `Bend ${orderNumber(event.value)} · Tick ${orderNumber(event.tick)} · Channel ${orderNumber(event.channel)}`;
    }
    return { id, label };
  });
}

function recordedMidiOrders(original: Clip | undefined, current: Clip | undefined, proposed: Clip | undefined, sameContent: (left: unknown, right: unknown) => boolean): HumanVariantClipMidiOrders | undefined {
  if (original?.kind !== 'midi' && current?.kind !== 'midi' && proposed?.kind !== 'midi') return undefined;
  const kinds = { base: original?.kind ?? null, main: current?.kind ?? null, variant: proposed?.kind ?? null };
  const orders: HumanVariantClipMidiOrders['orders'] = {};
  for (const field of HUMAN_VARIANT_MIDI_ORDER_FIELDS) {
    const base = original?.kind === 'midi' ? original[field] : undefined; const main = current?.kind === 'midi' ? current[field] : undefined; const variant = proposed?.kind === 'midi' ? proposed[field] : undefined;
    if (!sameContent(base, main) || !sameContent(base, variant)) orders[field] = { base: recordedMidiOrderEntries(original, field), main: recordedMidiOrderEntries(current, field), variant: recordedMidiOrderEntries(proposed, field) };
  }
  return Object.keys(orders).length ? { kinds, orders } : undefined;
}

/** Whole-clip descriptors use the service's canonical comparator; values do not choose merge rules. */
export function buildHumanVariantClipChanges(base: Record<string, Clip>, main: Record<string, Clip>, variant: Record<string, Clip>, sameContent: (left: unknown, right: unknown) => boolean): HumanVariantClipChange[] {
  const change = (before: Clip | undefined, after: Clip | undefined): HumanVariantClipChangeKind => sameContent(before, after) ? 'unchanged' : before === undefined ? 'added' : after === undefined ? 'removed' : 'changed';
  const rows: HumanVariantClipChange[] = [];
  for (const clipId of new Set([...Object.keys(base), ...Object.keys(main), ...Object.keys(variant)])) {
    const original = ownClip(base, clipId); const current = ownClip(main, clipId); const proposed = ownClip(variant, clipId);
    const branchChange = change(original, proposed); const mainChange = change(original, current);
    if (branchChange === 'unchanged' && mainChange === 'unchanged') continue;
    const mix = { base: recordedMix(original), main: recordedMix(current), variant: recordedMix(proposed) };
    const mixChanged = !sameContent(mix.base, mix.main) || !sameContent(mix.base, mix.variant);
    const shaping = { base: recordedShaping(original), main: recordedShaping(current), variant: recordedShaping(proposed) };
    const shapingChanged = !sameContent(shaping.base, shaping.main) || !sameContent(shaping.base, shaping.variant);
    const audio = original?.kind === 'audio' || current?.kind === 'audio' || proposed?.kind === 'audio' ? { base: recordedAudio(original), main: recordedAudio(current), variant: recordedAudio(proposed) } : undefined;
    const audioChanged = audio !== undefined && (!sameContent(audio.base, audio.main) || !sameContent(audio.base, audio.variant));
    const midiCounts = original?.kind === 'midi' || current?.kind === 'midi' || proposed?.kind === 'midi' ? { base: recordedMidiCounts(original), main: recordedMidiCounts(current), variant: recordedMidiCounts(proposed) } : undefined;
    const midiCountsChanged = midiCounts !== undefined && (!sameContent(midiCounts.base, midiCounts.main) || !sameContent(midiCounts.base, midiCounts.variant));
    const midiNotes = recordedMidiNotes(original, current, proposed, sameContent);
    const midiControls = recordedMidiControls(original, current, proposed, sameContent);
    const midiPitchBends = recordedMidiBends(original, current, proposed, sameContent);
    const midiOrders = recordedMidiOrders(original, current, proposed, sameContent);
    const warpMarkers = { base: recordedWarpMarkers(original), main: recordedWarpMarkers(current), variant: recordedWarpMarkers(proposed) };
    const warpMarkersChanged = !sameContent(warpMarkers.base, warpMarkers.main) || !sameContent(warpMarkers.base, warpMarkers.variant);
    const color = { base: original?.color ?? null, main: current?.color ?? null, variant: proposed?.color ?? null };
    const colorChanged = !sameContent(color.base, color.main) || !sameContent(color.base, color.variant);
    const takeLane = { base: recordedTakeLane(original), main: recordedTakeLane(current), variant: recordedTakeLane(proposed) };
    const takeLaneChanged = !sameContent(takeLane.base, takeLane.main) || !sameContent(takeLane.base, takeLane.variant);
    rows.push({ clipId, branchChange, mainChange, conflict: branchChange !== 'unchanged' && mainChange !== 'unchanged' && !sameContent(current, proposed), values: { base: recordedValues(original), main: recordedValues(current), variant: recordedValues(proposed) }, ...(mixChanged ? { mix } : {}), ...(shapingChanged ? { shaping } : {}), ...(audioChanged ? { audio } : {}), ...(midiCountsChanged ? { midiCounts } : {}), ...(midiNotes ? { midiNotes } : {}), ...(midiControls ? { midiControls } : {}), ...(midiPitchBends ? { midiPitchBends } : {}), ...(midiOrders ? { midiOrders } : {}), ...(takeLaneChanged ? { takeLane } : {}), ...(colorChanged ? { color } : {}), ...(warpMarkersChanged ? { warpMarkers } : {}) });
  }
  return rows;
}
