import { MidiGrooveInputSchema, previewMidiGroove } from '@aimuse/core';
import { validateAutomationClipboard, validateDeviceClipboardParameter, type AutomationClipboard } from './automation-clipboard';
import { DEVICE_AUTOMATION_CONTROLS } from './device-automation-parameters';
import { validateMidiEventClipboard } from './midi-event-clipboard';
import { musicalNoteValues } from './midi-note-clipboard';
import { isBuiltinInstrumentKind } from './builtin-device-defaults';
import { z } from 'zod';
import { VariantMergeSelectionSchema } from './variant-selective-merge';
import type { SelectiveVariantMergeChoices } from './variant-selective-merge-choices';
import { ticksToSamples } from '../../packages/core/src/time';
import { captureAudioCompPlayback, audioCompPlaybackSegments, captureDrumSourceReference, DrumSourceReferenceSchema, AIMuseProjectSchema, DrumRackPadSchema, DrumRackVelocityLayerSchema, MAX_DRUM_VELOCITY_LAYERS, MAX_SAMPLER_KEY_ZONES, SamplerKeyZoneSchema, SAMPLER_ZONE_GAIN_RANGE } from '@aimuse/core';
import { SoundFontPresetSchema } from '../../packages/core/src/soundfont-schema';
import { BUNDLED_SOUNDFONT } from './soundfont-library';
import { optionalSynthParameter } from '../../packages/core/src/synth-parameters';
import { optionalSamplerParameter } from '../../packages/core/src/sampler-parameters';
import { SOUNDFONT_GAIN_PARAMETER } from '../../packages/core/src/soundfont-parameters';
import { DRUM_RACK_GAIN_PARAMETER } from '../../packages/core/src/drum-rack-parameters';
import type { AIMuseProject, ProjectSettings, TempoEvent, TimeSignatureEvent } from '@aimuse/core';
import { VariantComparisonCaptureSchema } from './variant-comparison';
import { HumanVariantOrderChangesSchema } from './human-variant-orders';
import { HumanVariantTrackChangeSchema } from './human-variant-tracks';
import { HumanVariantClipChangeSchema } from './human-variant-clips';
import { HumanVariantTakeLaneChangeSchema } from './human-variant-take-lanes';
import { HumanVariantCompSegmentChangeSchema } from './human-variant-comp-segments';
import { HumanVariantDeviceChangeSchema } from './human-variant-devices';
import { HumanVariantRoutingChangeSchema } from './human-variant-routing';
import { HumanVariantAutomationChangeSchema } from './human-variant-automation';
import { HumanVariantSfxChangeSchema } from './human-variant-sfx';
import { HumanVariantMarkerChangeSchema } from './human-variant-markers';
import { HumanVariantSectionChangeSchema } from './human-variant-sections';
import { HumanVariantTimingChangeSchema } from './human-variant-timing';

const Id = z.string().min(1).max(240);
const Revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const Name = z.string().min(1).max(200).refine(value => Boolean(value.trim()), 'A variant needs a name.').transform(value => value.trim());

export const HumanVariantProjectFrameSchema = z.object({
  projectId: Id, createdAt: z.string().datetime({ offset: true }), revision: Revision,
}).strict();


export const HumanInactiveVariantOriginalSchema = AIMuseProjectSchema.shape.variants.valueType.extend({ status: z.enum(['merged', 'discarded']) }).strict();
export type HumanInactiveVariantOriginal = z.infer<typeof HumanInactiveVariantOriginalSchema>;
export function humanInactiveVariantRemovalOriginal(project: AIMuseProject, variantId: string): HumanInactiveVariantOriginal | undefined {
  if (!Object.hasOwn(project.variants, variantId)) return undefined;
  const parsed = HumanInactiveVariantOriginalSchema.safeParse(project.variants[variantId]);
  if (!parsed.success || parsed.data.id !== variantId) return undefined;
  const original = parsed.data;
  const checkpoint = Object.hasOwn(project.checkpoints, original.baseCheckpointId) ? project.checkpoints[original.baseCheckpointId] : undefined;
  if (!checkpoint || !Object.hasOwn(project.assets, checkpoint.snapshotAssetId) || (original.snapshotAssetId !== undefined && !Object.hasOwn(project.assets, original.snapshotAssetId))) return undefined;
  return original;
}

const VariantFrame = z.object({
  variantId: Id, createdAt: z.string().datetime({ offset: true }), revision: Revision,
  status: z.literal('active'), baseCheckpointId: Id, snapshotAssetId: Id.optional(), projectRevision: Revision,
}).strict();

const VariantTrackFrame = z.object({ trackId: Id, createdAt: z.string().datetime({ offset: true }), revision: Revision }).strict();
export const HumanVariantTrackNameSchema = VariantTrackFrame.extend({ name: z.string().min(1).max(200) }).strict();
export type HumanVariantTrackName = z.infer<typeof HumanVariantTrackNameSchema>;
export const HumanVariantTrackCreationTrackSchema = HumanVariantTrackNameSchema.extend({ kind: z.enum(['audio', 'instrument', 'midi', 'folder', 'aux', 'master']) }).strict();
export const HumanVariantTrackCreationContextSchema = z.object({
  trackOrder: z.array(HumanVariantTrackCreationTrackSchema).max(100_000),
  master: HumanVariantTrackCreationTrackSchema.extend({ kind: z.literal('master') }).strict(),
}).strict().refine(context => {
  const masters = context.trackOrder.filter(track => track.kind === 'master');
  return new Set(context.trackOrder.map(track => track.trackId)).size === context.trackOrder.length
    && masters.length === 1 && JSON.stringify(masters[0]) === JSON.stringify(context.master);
}, 'Track creation needs a complete unique top-level order and its original master.');
export type HumanVariantTrackCreationContext = z.infer<typeof HumanVariantTrackCreationContextSchema>;
export const HumanVariantTrackRemovalOriginalSchema = HumanVariantTrackCreationTrackSchema.extend({ empty: z.boolean(), unreferenced: z.boolean() }).strict();
export type HumanVariantTrackRemovalOriginal = z.infer<typeof HumanVariantTrackRemovalOriginalSchema>;
export const HumanVariantTrackRemovalContextSchema = z.object({
  destination: HumanVariantTrackCreationContextSchema,
  tracks: z.array(HumanVariantTrackRemovalOriginalSchema).max(100_000),
}).strict().refine(context => context.tracks.length === context.destination.trackOrder.length && context.tracks.every((track, index) => {
  const original = { trackId: track.trackId, createdAt: track.createdAt, revision: track.revision, name: track.name, kind: track.kind };
  return JSON.stringify(original) === JSON.stringify(context.destination.trackOrder[index]);
}), 'Track removal needs every original top-level record in the complete destination order.');
export type HumanVariantTrackRemovalContext = z.infer<typeof HumanVariantTrackRemovalContextSchema>;
export const HumanVariantTakeLaneCreationTrackSchema = HumanVariantTrackNameSchema.extend({ kind: z.enum(['audio', 'instrument']) }).strict();
export type HumanVariantTakeLaneCreationTrack = z.infer<typeof HumanVariantTakeLaneCreationTrackSchema>;
export const HumanVariantTrackColorSchema = HumanVariantTrackNameSchema.extend({ color: z.string().max(40).refine(value => value.length <= 40, 'Color exceeds 40 UTF-16 code units.') }).strict();
export type HumanVariantTrackColor = z.infer<typeof HumanVariantTrackColorSchema>;
export const HumanVariantTrackGainSchema = HumanVariantTrackNameSchema.extend({ gainDb: z.number().finite().min(-120).max(24) }).strict();
export type HumanVariantTrackGain = z.infer<typeof HumanVariantTrackGainSchema>;
export const HumanVariantTrackPanSchema = HumanVariantTrackNameSchema.extend({ pan: z.number().finite().min(-1).max(1) }).strict();
export type HumanVariantTrackPan = z.infer<typeof HumanVariantTrackPanSchema>;
export const HumanVariantTrackMuteSchema = HumanVariantTrackNameSchema.extend({ mute: z.boolean() }).strict();
export type HumanVariantTrackMute = z.infer<typeof HumanVariantTrackMuteSchema>;
export const HumanVariantTrackSoloSchema = HumanVariantTrackNameSchema.extend({ solo: z.boolean() }).strict();
export type HumanVariantTrackSolo = z.infer<typeof HumanVariantTrackSoloSchema>;
const VariantCompSegmentFrame = z.object({ segmentId: Id, createdAt: z.string().datetime({ offset: true }), revision: Revision }).strict();
const VariantCompSegmentTick = z.number().int().nonnegative().safe();
export const HumanVariantCompSegmentSchema = VariantCompSegmentFrame.extend({ trackId: Id, takeLaneId: Id, startTick: VariantCompSegmentTick, endTick: VariantCompSegmentTick }).strict().refine(segment => segment.endTick > segment.startTick, 'A comp segment end must follow its start.');
export type HumanVariantCompSegment = z.infer<typeof HumanVariantCompSegmentSchema>;
const VariantTakeLaneFrame = z.object({ takeLaneId: Id, createdAt: z.string().datetime({ offset: true }), revision: Revision }).strict();
export const HumanVariantTakeLaneNameSchema = VariantTakeLaneFrame.extend({ name: z.string().min(1).max(200), trackId: Id, active: z.boolean(), clipIds: z.array(Id).max(100_000) }).strict();
export type HumanVariantTakeLaneName = z.infer<typeof HumanVariantTakeLaneNameSchema>;
export const HumanVariantTakeLaneRemovalSchema = HumanVariantTakeLaneNameSchema.extend({
  track: HumanVariantTakeLaneCreationTrackSchema, clipReferenceCount: Revision, compReferenceCount: Revision,
}).strict().refine(lane => lane.trackId === lane.track.trackId, 'A removable take lane must belong to its captured supported track.');
export type HumanVariantTakeLaneRemoval = z.infer<typeof HumanVariantTakeLaneRemovalSchema>;
export const HumanVariantAudioCompTakeLaneSchema = HumanVariantTakeLaneNameSchema.extend({
  track: HumanVariantTrackNameSchema.extend({ kind: z.literal('audio') }).strict(),
}).strict().refine(lane => lane.trackId === lane.track.trackId, 'An audio comp take lane must belong to its captured audio track.');
export type HumanVariantAudioCompTakeLane = z.infer<typeof HumanVariantAudioCompTakeLaneSchema>;
const VariantClipFrame = z.object({ clipId: Id, createdAt: z.string().datetime({ offset: true }), revision: Revision }).strict();
export const HumanVariantClipNameSchema = VariantClipFrame.extend({ name: z.string().min(1).max(200), kind: z.enum(['midi', 'audio']), trackId: Id }).strict();
export type HumanVariantClipName = z.infer<typeof HumanVariantClipNameSchema>;
export const HumanVariantClipRemovalTrackSchema = HumanVariantTrackCreationTrackSchema.extend({
  parentId: Id.nullable(), clipIds: z.array(Id).max(100_000),
}).strict();
export type HumanVariantClipRemovalTrack = z.infer<typeof HumanVariantClipRemovalTrackSchema>;
export const HumanVariantClipRemovalOriginalSchema = HumanVariantClipNameSchema.extend({
  startTick: z.number().int().nonnegative().safe(), durationTicks: z.number().int().positive().safe(),
  assetId: Id.nullable(), takeLaneId: Id.nullable(),
  referencingTakeLaneIds: z.array(Id).max(100_000).refine(ids => new Set(ids).size === ids.length, 'Take-lane references must be unique.'),
}).strict().refine(clip => clip.kind === 'audio' ? clip.assetId !== null : clip.assetId === null, 'Audio clips need their original asset ID; MIDI clips have no audio asset.');
export type HumanVariantClipRemovalOriginal = z.infer<typeof HumanVariantClipRemovalOriginalSchema>;
export const HumanVariantClipRemovalContextSchema = z.object({
  destination: HumanVariantTrackCreationContextSchema,
  tracks: z.array(HumanVariantClipRemovalTrackSchema).max(100_000),
  clips: z.array(HumanVariantClipRemovalOriginalSchema).max(100_000),
}).strict().refine(context => {
  const tracks = new Map(context.tracks.map(track => [track.trackId, track]));
  const roots = context.tracks.filter(track => track.parentId === null).map(track => ({ trackId: track.trackId, createdAt: track.createdAt, revision: track.revision, name: track.name, kind: track.kind }));
  return tracks.size === context.tracks.length && new Set(context.clips.map(clip => clip.clipId)).size === context.clips.length
    && JSON.stringify(roots) === JSON.stringify(context.destination.trackOrder)
    && context.tracks.every(track => track.parentId === null || tracks.get(track.parentId)?.kind === 'folder')
    && context.clips.every(clip => tracks.has(clip.trackId));
}, 'Clip removal needs every unique original clip and track, the complete top-level order and its original master.');
export type HumanVariantClipRemovalContext = z.infer<typeof HumanVariantClipRemovalContextSchema>;
export function isHumanVariantClipRemovalEligible(context: HumanVariantClipRemovalContext, clip: HumanVariantClipRemovalOriginal): boolean {
  const track = context.tracks.find(row => row.trackId === clip.trackId);
  return Boolean(track && (track.kind === 'audio' || track.kind === 'instrument' || track.kind === 'midi')
    && clip.takeLaneId === null && clip.referencingTakeLaneIds.length === 0
    && track.clipIds.filter(id => id === clip.clipId).length === 1
    && context.tracks.every(row => row.trackId === track.trackId || !row.clipIds.includes(clip.clipId)));
}
export const HumanVariantMidiClipCreationTrackSchema = HumanVariantClipRemovalTrackSchema.extend({ createdBy: Id }).strict();
export type HumanVariantMidiClipCreationTrack = z.infer<typeof HumanVariantMidiClipCreationTrackSchema>;
export const HumanVariantMidiClipCreationContextSchema = z.object({
  destination: HumanVariantTrackCreationContextSchema,
  tracks: z.array(HumanVariantMidiClipCreationTrackSchema).max(100_000),
  clips: z.array(HumanVariantClipRemovalOriginalSchema).max(100_000),
}).strict().refine(context => {
  if (!HumanVariantClipRemovalContextSchema.safeParse({
    destination: context.destination, tracks: context.tracks.map(track => ({ trackId: track.trackId, createdAt: track.createdAt, revision: track.revision, name: track.name, kind: track.kind, parentId: track.parentId, clipIds: track.clipIds })), clips: context.clips,
  }).success) return false;
  const clips = new Map(context.clips.map(clip => [clip.clipId, clip])), tracks = new Map(context.tracks.map(track => [track.trackId, { original: track, members: new Set(track.clipIds) }]));
  return context.tracks.every(track => new Set(track.clipIds).size === track.clipIds.length && track.clipIds.every(id => clips.get(id)?.trackId === track.trackId))
    && context.clips.every(clip => { const owner = tracks.get(clip.trackId); return Boolean(owner && owner.members.has(clip.clipId) && (clip.kind === 'audio' ? owner.original.kind === 'audio' : owner.original.kind === 'instrument' || owner.original.kind === 'midi')); });
}, 'MIDI clip creation needs every complete clip and owner original, the root order and its original master.');
export type HumanVariantMidiClipCreationContext = z.infer<typeof HumanVariantMidiClipCreationContextSchema>;
export const HumanVariantMidiClipCreationRangeSchema = z.object({
  startTick: z.number().int().nonnegative().safe(), durationTicks: z.number().int().positive().safe(),
}).strict().refine(range => Number.isSafeInteger(range.startTick + range.durationTicks), 'The MIDI clip end must be a safe tick.');
export function isHumanVariantMidiClipCreationEligible(context: HumanVariantMidiClipCreationContext, track: HumanVariantMidiClipCreationTrack): boolean {
  const original = context.tracks.find(row => row.trackId === track.trackId);
  return Boolean(original && (track.kind === 'instrument' || track.kind === 'midi') && JSON.stringify(original) === JSON.stringify(track));
}
const HumanVariantMidiNoteValueShape = {
  startTick: z.number().int().nonnegative().safe(), durationTicks: z.number().int().positive().safe(),
  pitch: z.number().int().min(0).max(127), velocity: z.number().finite().min(0).max(1),
  releaseVelocity: z.number().finite().min(0).max(1), channel: z.number().int().min(0).max(15), probability: z.number().finite().min(0).max(1),
};
export const HumanVariantMidiNoteCreationValueSchema = z.object(HumanVariantMidiNoteValueShape).strict()
  .refine(note => Number.isSafeInteger(note.startTick + note.durationTicks), 'A MIDI note end must be a safe tick.');
export type HumanVariantMidiNoteCreationValue = z.infer<typeof HumanVariantMidiNoteCreationValueSchema>;
export function sameHumanVariantMidiNoteValue(left: HumanVariantMidiNoteCreationValue, right: HumanVariantMidiNoteCreationValue): boolean {
  return left.startTick === right.startTick && left.durationTicks === right.durationTicks && left.pitch === right.pitch
    && left.velocity === right.velocity && left.releaseVelocity === right.releaseVelocity && left.channel === right.channel && left.probability === right.probability;
}
const HumanVariantMidiEntityShape = {
  id: Id, createdAt: z.string().datetime({ offset: true }), updatedAt: z.string().datetime({ offset: true }),
  revision: Revision, createdBy: Id, updatedBy: Id,
};
export const HumanVariantMidiNoteOriginalSchema = z.object({ ...HumanVariantMidiEntityShape, ...HumanVariantMidiNoteValueShape }).strict()
  .refine(note => Number.isSafeInteger(note.startTick + note.durationTicks), 'An original MIDI note end must be a safe tick.');
export type HumanVariantMidiNoteOriginal = z.infer<typeof HumanVariantMidiNoteOriginalSchema>;
export const HumanVariantMidiControlOriginalSchema = z.object({ ...HumanVariantMidiEntityShape, tick: z.number().int().nonnegative().safe(),
  controller: z.number().int().min(0).max(127), value: z.number().finite().min(0).max(1), channel: z.number().int().min(0).max(15) }).strict();
export const HumanVariantMidiControlCreationValueSchema = HumanVariantMidiControlOriginalSchema.pick({ tick: true, controller: true, value: true, channel: true }).strict();
export type HumanVariantMidiControlCreationValue = z.infer<typeof HumanVariantMidiControlCreationValueSchema>;
export type HumanVariantMidiControlOriginal = z.infer<typeof HumanVariantMidiControlOriginalSchema>;
export function sameHumanVariantMidiControlValue(left: HumanVariantMidiControlCreationValue, right: HumanVariantMidiControlCreationValue): boolean {
  return left.tick === right.tick && left.controller === right.controller && left.value === right.value && left.channel === right.channel;
}
export const HumanVariantMidiPitchBendOriginalSchema = z.object({ ...HumanVariantMidiEntityShape, tick: z.number().int().nonnegative().safe(),
  value: z.number().finite().min(-1).max(1), channel: z.number().int().min(0).max(15) }).strict();
export const HumanVariantMidiPitchBendCreationValueSchema = HumanVariantMidiPitchBendOriginalSchema.pick({ tick: true, value: true, channel: true }).strict();
export type HumanVariantMidiPitchBendCreationValue = z.infer<typeof HumanVariantMidiPitchBendCreationValueSchema>;
export type HumanVariantMidiPitchBendOriginal = z.infer<typeof HumanVariantMidiPitchBendOriginalSchema>;
export function sameHumanVariantMidiPitchBendValue(left: HumanVariantMidiPitchBendCreationValue, right: HumanVariantMidiPitchBendCreationValue): boolean {
  return left.tick === right.tick && left.value === right.value && left.channel === right.channel;
}
const HumanVariantMidiFadeSchema = z.object({ durationTicks: z.number().int().nonnegative().safe(), curve: z.enum(['linear', 'equal-power', 's-curve']) }).strict();
export const HumanVariantMidiNoteCreationClipSchema = z.object({
  original: HumanVariantClipRemovalOriginalSchema, createdBy: Id, updatedAt: z.string().datetime({ offset: true }), updatedBy: Id,
  color: z.string().max(40).refine(value => value.length <= 40, 'Color exceeds 40 UTF-16 code units.'), muted: z.boolean(), gainDb: z.number().finite().min(-120).max(24),
  fadeIn: HumanVariantMidiFadeSchema, fadeOut: HumanVariantMidiFadeSchema, loopEnabled: z.boolean(), loopLengthTicks: z.number().int().positive().safe().nullable(),
  notes: z.array(HumanVariantMidiNoteOriginalSchema).max(1_000_000), noteOrder: z.array(Id).max(1_000_000),
  controls: z.array(HumanVariantMidiControlOriginalSchema).max(1_000_000), controlOrder: z.array(Id).max(1_000_000),
  pitchBends: z.array(HumanVariantMidiPitchBendOriginalSchema).max(1_000_000), pitchBendOrder: z.array(Id).max(1_000_000),
}).strict().refine(clip => {
  const complete = (values: { id: string }[], order: string[]) => {
    const ids = new Set(values.map(value => value.id));
    return ids.size === values.length && order.length === values.length && new Set(order).size === order.length && order.every(id => ids.has(id));
  };
  return clip.original.kind === 'midi' && clip.original.assetId === null
    && complete(clip.notes, clip.noteOrder) && complete(clip.controls, clip.controlOrder) && complete(clip.pitchBends, clip.pitchBendOrder);
}, 'A MIDI note target needs every original note, control, pitch bend and complete unique order.');
export type HumanVariantMidiNoteCreationClip = z.infer<typeof HumanVariantMidiNoteCreationClipSchema>;
export const HumanVariantMidiNoteCreationContextSchema = z.object({
  originals: HumanVariantMidiClipCreationContextSchema, clips: z.array(HumanVariantMidiNoteCreationClipSchema).max(100_000),
}).strict().refine(context => {
  const originals = new Map(context.originals.clips.filter(clip => clip.kind === 'midi').map(clip => [clip.clipId, clip]));
  return context.clips.length === originals.size && new Set(context.clips.map(clip => clip.original.clipId)).size === context.clips.length
    && context.clips.every(clip => JSON.stringify(originals.get(clip.original.clipId)) === JSON.stringify(clip.original));
}, 'MIDI note creation needs every original MIDI clip and complete owner membership.');
export type HumanVariantMidiNoteCreationContext = z.infer<typeof HumanVariantMidiNoteCreationContextSchema>;
export function isHumanVariantMidiNoteCreationEligible(context: HumanVariantMidiNoteCreationContext, clip: HumanVariantMidiNoteCreationClip): boolean {
  const original = context.clips.find(row => row.original.clipId === clip.original.clipId), owner = context.originals.tracks.find(track => track.trackId === clip.original.trackId);
  return Boolean(original && owner && (owner.kind === 'instrument' || owner.kind === 'midi') && JSON.stringify(original) === JSON.stringify(clip));
}
export const HumanVariantClipColorSchema = HumanVariantClipNameSchema.extend({ color: z.string().max(40).refine(value => value.length <= 40, 'Color exceeds 40 UTF-16 code units.') }).strict();
export type HumanVariantClipColor = z.infer<typeof HumanVariantClipColorSchema>;
export const HumanVariantClipGainSchema = HumanVariantClipNameSchema.extend({ gainDb: z.number().finite().min(-120).max(24) }).strict();
export type HumanVariantClipGain = z.infer<typeof HumanVariantClipGainSchema>;
export const HumanVariantClipMuteSchema = HumanVariantClipNameSchema.extend({ muted: z.boolean() }).strict();
export type HumanVariantClipMute = z.infer<typeof HumanVariantClipMuteSchema>;
export const HumanVariantClipStartSchema = HumanVariantClipNameSchema.extend({ startTick: z.number().int().nonnegative().safe() }).strict();
export type HumanVariantClipStart = z.infer<typeof HumanVariantClipStartSchema>;
export const HumanVariantClipDurationSchema = HumanVariantClipNameSchema.extend({ durationTicks: z.number().int().positive().safe() }).strict();
export type HumanVariantClipDuration = z.infer<typeof HumanVariantClipDurationSchema>;
export const HumanVariantClipLoopSchema = HumanVariantClipNameSchema.extend({ loopEnabled: z.boolean() }).strict();
export type HumanVariantClipLoop = z.infer<typeof HumanVariantClipLoopSchema>;
export const HumanVariantClipLoopLengthSchema = HumanVariantClipNameSchema.extend({ loopLengthTicks: z.number().int().positive().safe().optional() }).strict();
export type HumanVariantClipLoopLength = z.infer<typeof HumanVariantClipLoopLengthSchema>;
export const HumanVariantClipFadeInSchema = HumanVariantClipNameSchema.extend({ fadeInDurationTicks: z.number().int().nonnegative().safe() }).strict();
export type HumanVariantClipFadeIn = z.infer<typeof HumanVariantClipFadeInSchema>;
export const HumanVariantClipFadeOutSchema = HumanVariantClipNameSchema.extend({ fadeOutDurationTicks: z.number().int().nonnegative().safe() }).strict();
export type HumanVariantClipFadeOut = z.infer<typeof HumanVariantClipFadeOutSchema>;
export const HumanVariantClipFadeOutCurveSchema = HumanVariantClipNameSchema.extend({ fadeOutCurve: z.enum(['linear', 'equal-power', 's-curve']) }).strict();
export type HumanVariantClipFadeOutCurve = z.infer<typeof HumanVariantClipFadeOutCurveSchema>;
export const HumanVariantClipReverseSchema = HumanVariantClipNameSchema.extend({ kind: z.literal('audio'), reverse: z.boolean() }).strict();
export type HumanVariantClipReverse = z.infer<typeof HumanVariantClipReverseSchema>;
export const HumanVariantClipTransposeSchema = HumanVariantClipNameSchema.extend({ kind: z.literal('audio'), transposeSemitones: z.number().finite().min(-48).max(48) }).strict();
export type HumanVariantClipTranspose = z.infer<typeof HumanVariantClipTransposeSchema>;
export const HumanVariantClipStretchModeSchema = HumanVariantClipNameSchema.extend({ kind: z.literal('audio'), stretchMode: z.enum(['repitch', 'stretch']) }).strict();
export type HumanVariantClipStretchMode = z.infer<typeof HumanVariantClipStretchModeSchema>;
export const HumanVariantClipSourceStartSchema = HumanVariantClipNameSchema.extend({ kind: z.literal('audio'), sourceStartSample: z.number().int().nonnegative().safe() }).strict();
export type HumanVariantClipSourceStart = z.infer<typeof HumanVariantClipSourceStartSchema>;
export const HumanVariantClipSourceDurationSchema = HumanVariantClipNameSchema.extend({ kind: z.literal('audio'), sourceDurationSamples: z.number().int().positive().safe() }).strict();
export type HumanVariantClipSourceDuration = z.infer<typeof HumanVariantClipSourceDurationSchema>;

const VariantWarpMarkerFrame = z.object({ warpMarkerId: Id, createdAt: z.string().datetime({ offset: true }), revision: Revision }).strict();
export const HumanVariantWarpMarkerSchema = VariantWarpMarkerFrame.extend({ sourceSample: z.number().int().nonnegative().safe(), projectTick: z.number().int().nonnegative().safe() }).strict();
export type HumanVariantWarpMarker = z.infer<typeof HumanVariantWarpMarkerSchema>;
export const HumanVariantClipWarpMarkersSchema = HumanVariantClipNameSchema.extend({
  kind: z.literal('audio'), warpMarkers: z.array(HumanVariantWarpMarkerSchema).max(100_000).refine(markers => new Set(markers.map(marker => marker.warpMarkerId)).size === markers.length, 'Warp marker identities must be unique.'),
}).strict();
export type HumanVariantClipWarpMarkers = z.infer<typeof HumanVariantClipWarpMarkersSchema>;

export const HumanVariantClipFadeInCurveSchema = HumanVariantClipNameSchema.extend({ fadeInCurve: z.enum(['linear', 'equal-power', 's-curve']) }).strict();
export type HumanVariantClipFadeInCurve = z.infer<typeof HumanVariantClipFadeInCurveSchema>;

const VariantTempoEventFrame = z.object({ eventId: Id, createdAt: z.string().datetime({ offset: true }), revision: Revision }).strict();

const VariantMeterEventFrame = VariantTempoEventFrame;

const VariantMarkerFrame = z.object({ markerId: Id, createdAt: z.string().datetime({ offset: true }), revision: Revision }).strict();
const VariantMarkerTick = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const HumanVariantMarkerSchema = VariantMarkerFrame.extend({
  name: z.string().min(1).max(200), color: z.string().max(40).refine(value => value.length <= 40, 'Color exceeds 40 UTF-16 code units.'), kind: z.enum(['marker', 'region', 'cue']), tick: VariantMarkerTick, endTick: VariantMarkerTick.optional(),
}).strict().refine(marker => marker.endTick === undefined || marker.endTick > marker.tick, 'A marker needs a supported range.');
export type HumanVariantMarker = z.infer<typeof HumanVariantMarkerSchema>;


const VariantSectionFrame = z.object({ sectionId: Id, createdAt: z.string().datetime({ offset: true }), revision: Revision }).strict();
const VariantSectionTick = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const HumanVariantSectionSchema = VariantSectionFrame.extend({
  name: z.string().min(1).max(200), color: z.string().max(40).refine(value => value.length <= 40, 'Color exceeds 40 UTF-16 code units.'), startTick: VariantSectionTick, endTick: VariantSectionTick,
  energy: z.number().finite().min(0).max(1).optional(), prompt: z.string().max(10_000).optional(),
}).strict().refine(section => section.endTick > section.startTick, 'A section needs a supported range.');
export type HumanVariantSection = z.infer<typeof HumanVariantSectionSchema>;

export const HumanVariantProjectSettingsSchema = AIMuseProjectSchema.shape.settings.extend({ defaultCrossfadeTicks: z.number().int().nonnegative().max(960 * 16) });

const HumanVariantAutomationEntitySchema = z.object({
  id: Id, revision: Revision, createdAt: z.string().datetime({ offset: true }), updatedAt: z.string().datetime({ offset: true }), createdBy: Id, updatedBy: Id,
}).strict();
export const HumanVariantAutomationPointValueSchema = z.object({
  tick: z.number().int().nonnegative().safe(), value: z.number().finite(), curve: z.enum(['hold', 'linear', 'bezier']), tension: z.number().finite().min(-1).max(1).optional(),
}).strict();
export type HumanVariantAutomationPointValue = z.infer<typeof HumanVariantAutomationPointValueSchema>;
export const HumanVariantAutomationPointOriginalSchema = HumanVariantAutomationEntitySchema.extend(HumanVariantAutomationPointValueSchema.shape).strict();
export type HumanVariantAutomationPointOriginal = z.infer<typeof HumanVariantAutomationPointOriginalSchema>;
const HumanVariantAutomationTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('track'), parameter: z.enum(['gainDb', 'pan']) }).strict(),
  z.object({ kind: z.literal('device'), deviceId: Id, parameterId: z.string().min(1).max(500), samplerZoneId: Id.optional() }).strict(),
]);
export const HumanVariantAutomationLaneOriginalSchema = HumanVariantAutomationEntitySchema.extend({
  trackId: Id, target: HumanVariantAutomationTargetSchema, armed: z.boolean(), visible: z.boolean(), bypassed: z.boolean().optional(),
  points: z.array(HumanVariantAutomationPointOriginalSchema).max(100_000), pointOrder: z.array(Id).max(100_000),
}).strict().refine(lane => {
  const ids = new Set(lane.points.map(point => point.id));
  return ids.size === lane.points.length && lane.pointOrder.length === ids.size && new Set(lane.pointOrder).size === ids.size && lane.pointOrder.every(id => ids.has(id));
}, 'Automation editing needs every original point and its complete unique order.');
export type HumanVariantAutomationLaneOriginal = z.infer<typeof HumanVariantAutomationLaneOriginalSchema>;
const HumanVariantAutomationOwnerSchema = HumanVariantAutomationEntitySchema.extend({
  name: z.string().min(1).max(200), kind: z.enum(['audio', 'instrument', 'midi', 'folder', 'aux', 'master']), parentId: Id.nullable(),
  childTrackIds: z.array(Id).max(100_000), deviceIds: z.array(Id).max(100_000), automationLaneIds: z.array(Id).max(100_000),
}).strict();
const HumanVariantAutomationParameterSchema = z.object({
  id: z.string().min(1).max(500), name: z.string().min(1).max(500), value: z.number().finite(), defaultValue: z.number().finite(),
  min: z.number().finite(), max: z.number().finite(), unit: z.string().max(80).optional(), automatable: z.boolean(),
}).strict();
const HumanVariantAutomationDeviceSchema = HumanVariantAutomationEntitySchema.extend({
  name: z.string().min(1).max(500), trackId: Id, format: z.enum(['builtin', 'vst3', 'clap', 'missing']), bypassed: z.boolean(), degraded: z.boolean(),
  parameters: z.array(z.object({ key: z.string(), parameter: HumanVariantAutomationParameterSchema }).strict()).max(100_000),
}).strict().refine(device => new Set(device.parameters.map(row => row.key)).size === device.parameters.length, 'Device parameter keys must be unique.');

function sameRecordedAutomationDevice(device: AIMuseProject['devices'][string], recorded: z.infer<typeof HumanVariantAutomationDeviceSchema> | undefined): boolean {
  if (!recorded) return false;
  const projected = HumanVariantAutomationDeviceSchema.safeParse({
    id: device.id, revision: device.revision, createdAt: device.createdAt, updatedAt: device.updatedAt, createdBy: device.createdBy, updatedBy: device.updatedBy,
    name: device.name, trackId: device.trackId, format: device.format, bypassed: device.bypassed, degraded: device.degraded,
    parameters: Object.entries(device.parameters).map(([key, parameter]) => ({ key, parameter: { ...parameter } })),
  });
  return projected.success && JSON.stringify(projected.data) === JSON.stringify(recorded);
}

export const HumanVariantAutomationPointEditContextSchema = z.object({
  lanes: z.array(HumanVariantAutomationLaneOriginalSchema).max(100_000), tracks: z.array(HumanVariantAutomationOwnerSchema).max(100_000),
  devices: z.array(HumanVariantAutomationDeviceSchema).max(100_000), trackOrder: z.array(Id).max(100_000), masterId: Id,
  samplerZoneDevices: z.array(AIMuseProjectSchema.shape.devices.valueType).max(100_000).optional(),
}).strict().refine(context => {
  const tracks = new Map(context.tracks.map(track => [track.id, track])), lanes = new Map(context.lanes.map(lane => [lane.id, lane])), devices = new Map(context.devices.map(device => [device.id, device]));
  const unique = (ids: string[]) => new Set(ids).size === ids.length;
  return tracks.size === context.tracks.length && lanes.size === context.lanes.length && devices.size === context.devices.length
    && unique(context.trackOrder) && JSON.stringify(context.tracks.filter(track => track.parentId === null).map(track => track.id)) === JSON.stringify(context.trackOrder)
    && context.tracks.filter(track => track.kind === 'master').length === 1 && tracks.get(context.masterId)?.kind === 'master' && context.trackOrder.includes(context.masterId)
    && context.tracks.every(track => unique(track.childTrackIds) && unique(track.deviceIds) && unique(track.automationLaneIds)
      && (track.parentId === null || tracks.get(track.parentId)?.kind === 'folder' && tracks.get(track.parentId)?.childTrackIds.filter(id => id === track.id).length === 1)
      && track.childTrackIds.every(id => tracks.get(id)?.parentId === track.id)
      && track.deviceIds.every(id => devices.get(id)?.trackId === track.id) && track.automationLaneIds.every(id => lanes.get(id)?.trackId === track.id))
    && context.tracks.every(track => { const seen = new Set<string>(); let ancestor: typeof track | undefined = track; while (ancestor) { if (seen.has(ancestor.id)) return false; seen.add(ancestor.id); ancestor = ancestor.parentId === null ? undefined : tracks.get(ancestor.parentId); } return true; })
    && context.devices.every(device => tracks.get(device.trackId)?.deviceIds.filter(id => id === device.id).length === 1)
    && context.lanes.every(lane => tracks.get(lane.trackId)?.automationLaneIds.filter(id => id === lane.id).length === 1)
    && (context.samplerZoneDevices === undefined || new Set(context.samplerZoneDevices.map(device => device.id)).size === context.samplerZoneDevices.length
      && context.samplerZoneDevices.every(device => device.format === 'builtin' && device.builtinKind === 'sampler' && device.sampler?.keyZones?.some(zone => zone.automation !== undefined)
        && sameRecordedAutomationDevice(device, devices.get(device.id))));
}, 'Automation editing needs complete unique lane, owner, device and root membership.');
export type HumanVariantAutomationPointEditContext = z.infer<typeof HumanVariantAutomationPointEditContextSchema>;
export function isHumanVariantAutomationPointEditEligible(context: HumanVariantAutomationPointEditContext, lane: HumanVariantAutomationLaneOriginal): boolean {
  if (lane.target.kind === 'device' && lane.target.samplerZoneId !== undefined) return false;
  if (!context.tracks.some(track => track.id === lane.trackId) || !context.lanes.some(row => JSON.stringify(row) === JSON.stringify(lane))) return false;
  if (lane.target.kind === 'track') return true;
  const target = lane.target, device = context.devices.find(row => row.id === target.deviceId), parameter = device?.parameters.find(row => row.key === target.parameterId)?.parameter;
  return Boolean(device && device.trackId === lane.trackId && parameter?.id === target.parameterId && parameter.automatable);
}

/** Complete optional Sampler originals are requested only by existing-point editing. */
export function humanVariantSamplerZoneGainParameter(context: HumanVariantAutomationPointEditContext, trackId: string, target: HumanVariantAutomationLaneOriginal['target']) {
  if (target.kind !== 'device' || target.samplerZoneId === undefined || target.parameterId !== 'gain' || !Array.isArray(context.samplerZoneDevices)) return;
  const matches = context.samplerZoneDevices.filter(device => device.id === target.deviceId), recorded = context.devices.filter(device => device.id === target.deviceId), owners = context.tracks.filter(track => track.id === trackId);
  if (matches.length !== 1 || recorded.length !== 1 || owners.length !== 1 || owners[0].kind === 'folder' || owners[0].deviceIds.filter(id => id === target.deviceId).length !== 1) return;
  const parsed = AIMuseProjectSchema.shape.devices.valueType.safeParse(matches[0]);
  if (!parsed.success) return;
  const device = parsed.data;
  if (!sameRecordedAutomationDevice(device, recorded[0]) || device.trackId !== trackId || device.format !== 'builtin' || device.builtinKind !== 'sampler' || !device.sampler
    || device.degraded || device.latencySamples !== 0 || device.stateAssetId !== undefined) return;
  const zones = device.sampler.keyZones ?? [], matchingZones = zones.filter(zone => zone.automation?.id === target.samplerZoneId);
  if (matchingZones.length !== 1 || matchingZones[0].automation?.gain !== true) return;
  const zone = matchingZones[0], zoneIndex = zones.indexOf(zone);
  return { ...SAMPLER_ZONE_GAIN_RANGE, unit: 'dB' as const, current: zone.gainDb ?? 0, device, zone, zoneIndex,
    label: device.name + ' · Zone ' + (zoneIndex + 1) + (zone.name === undefined ? '' : ' · ' + zone.name) + ' · Level' };
}
export function isHumanVariantSamplerZonePointEditEligible(context: HumanVariantAutomationPointEditContext, lane: HumanVariantAutomationLaneOriginal): boolean {
  return lane.target.kind === 'device' && lane.target.samplerZoneId !== undefined
    && context.lanes.some(row => JSON.stringify(row) === JSON.stringify(lane))
    && lane.points.every(point => Number.isFinite(point.value) && point.value >= 0 && point.value <= 1)
    && humanVariantSamplerZoneGainParameter(context, lane.trackId, lane.target) !== undefined;
}

export function sameHumanVariantAutomationPointValue(left: HumanVariantAutomationPointValue, right: HumanVariantAutomationPointValue): boolean {
  return left.tick === right.tick && left.value === right.value && left.curve === right.curve && left.tension === right.tension;
}
/** Detached stored originals only; no device loading, parameter application or playback. */
export function buildHumanVariantAutomationPointEditContext(project: AIMuseProject, includeSamplerZoneGain = false): HumanVariantAutomationPointEditContext | undefined {
  for (const record of [project.tracks, project.devices, project.automationLanes]) if (Object.entries(record).some(([id, value]) => value.id !== id)) return undefined;
  if (project.trackOrder.some(id => !Object.hasOwn(project.tracks, id))) return undefined;
  const roots = new Set(project.trackOrder), trackIds = [...project.trackOrder, ...Object.keys(project.tracks).filter(id => !roots.has(id)).sort()];
  const entity = (row: { id: string; revision: number; createdAt: string; updatedAt: string; createdBy: string; updatedBy: string }) => ({ id: row.id, revision: row.revision, createdAt: row.createdAt, updatedAt: row.updatedAt, createdBy: row.createdBy, updatedBy: row.updatedBy });
  for (const lane of Object.values(project.automationLanes)) if (Object.entries(lane.points).some(([id, point]) => point.id !== id)) return undefined;
  const parsed = HumanVariantAutomationPointEditContextSchema.safeParse({
    lanes: Object.values(project.automationLanes).map(lane => ({ ...entity(lane), trackId: lane.trackId, target: { ...lane.target }, armed: lane.armed, visible: lane.visible,
      ...(lane.bypassed === undefined ? {} : { bypassed: lane.bypassed }), points: Object.values(lane.points).map(point => ({ ...entity(point), tick: point.tick, value: point.value, curve: point.curve, ...(point.tension === undefined ? {} : { tension: point.tension }) })), pointOrder: [...lane.pointOrder] })),
    tracks: trackIds.map(id => { const track = project.tracks[id]; return { ...entity(track), name: track.name, kind: track.kind, parentId: track.parentId ?? null, childTrackIds: [...track.childTrackIds], deviceIds: [...track.deviceIds], automationLaneIds: [...track.automationLaneIds] }; }),
    devices: Object.values(project.devices).map(device => ({ ...entity(device), name: device.name, trackId: device.trackId, format: device.format, bypassed: device.bypassed, degraded: device.degraded, parameters: Object.entries(device.parameters).map(([key, parameter]) => ({ key, parameter: { ...parameter } })) })),
    trackOrder: [...project.trackOrder], masterId: Object.values(project.tracks).find(track => track.kind === 'master')?.id,
    ...(includeSamplerZoneGain ? { samplerZoneDevices: Object.values(project.devices).filter(device => device.format === 'builtin' && device.builtinKind === 'sampler' && device.sampler?.keyZones?.some(zone => zone.automation !== undefined)) } : {}),
  });
  return parsed.success ? parsed.data : undefined;
}

/** Legacy comparisons omit the extra capture until an explicit opt-in exists. */
export function buildHumanVariantSamplerZonePointEditComparison(project: AIMuseProject) {
  const context = buildHumanVariantAutomationPointEditContext(project, true);
  return context?.samplerZoneDevices?.length ? { variantSamplerZoneAutomationPointEditContext: context } : {};
}

/** Explicit creation mode only; the generic lane predicate keeps scoped targets gated. */
export function isHumanVariantSamplerZoneLaneCreationEligible(context: HumanVariantAutomationPointEditContext, trackId: string, target: HumanVariantAutomationLaneOriginal['target']): boolean {
  if (!target || target.kind !== 'device' || target.samplerZoneId === undefined || !humanVariantSamplerZoneGainParameter(context, trackId, target)) return false;
  return !context.lanes.some(lane => lane.trackId === trackId && lane.target.kind === 'device'
    && lane.target.deviceId === target.deviceId && lane.target.parameterId === target.parameterId && lane.target.samplerZoneId === target.samplerZoneId);
}

export const HumanVariantAutomationLaneBypassSchema = z.boolean();
export function sameHumanVariantAutomationLaneBypass(lane: HumanVariantAutomationLaneOriginal, bypassed: boolean): boolean { return (lane.bypassed === true) === bypassed; }

export const HumanVariantAutomationLaneFlagsSchema = z.object({ armed: z.boolean(), visible: z.boolean() }).strict();
export type HumanVariantAutomationLaneFlags = z.infer<typeof HumanVariantAutomationLaneFlagsSchema>;
export function sameHumanVariantAutomationLaneFlags(left: HumanVariantAutomationLaneFlags, right: HumanVariantAutomationLaneFlags): boolean { return left.armed === right.armed && left.visible === right.visible; }


export const HumanVariantDeviceOriginalSchema = AIMuseProjectSchema.shape.devices.valueType;
export type HumanVariantDeviceOriginal = z.infer<typeof HumanVariantDeviceOriginalSchema>;
export const HumanVariantDeviceBypassSchema = z.boolean();
export const HumanVariantDeviceBypassEditContextSchema = z.object({
  devices: z.array(HumanVariantDeviceOriginalSchema).max(100_000), tracks: z.array(HumanVariantAutomationOwnerSchema).max(100_000),
  trackOrder: z.array(Id).max(100_000), masterId: Id,
}).strict().refine(context => {
  const tracks = new Map(context.tracks.map(track => [track.id, track])), devices = new Map(context.devices.map(device => [device.id, device]));
  const unique = (ids: string[]) => new Set(ids).size === ids.length;
  return tracks.size === context.tracks.length && devices.size === context.devices.length
    && unique(context.trackOrder) && JSON.stringify(context.tracks.filter(track => track.parentId === null).map(track => track.id)) === JSON.stringify(context.trackOrder)
    && context.tracks.filter(track => track.kind === 'master').length === 1 && tracks.get(context.masterId)?.kind === 'master' && context.trackOrder.includes(context.masterId)
    && context.tracks.every(track => unique(track.childTrackIds) && unique(track.deviceIds) && unique(track.automationLaneIds)
      && (track.parentId === null || tracks.get(track.parentId)?.kind === 'folder' && tracks.get(track.parentId)?.childTrackIds.filter(id => id === track.id).length === 1)
      && track.childTrackIds.every(id => tracks.get(id)?.parentId === track.id) && track.deviceIds.every(id => devices.get(id)?.trackId === track.id))
    && context.tracks.every(track => { const seen = new Set<string>(); let ancestor: typeof track | undefined = track; while (ancestor) { if (seen.has(ancestor.id)) return false; seen.add(ancestor.id); ancestor = ancestor.parentId === null ? undefined : tracks.get(ancestor.parentId); } return true; })
    && context.devices.every(device => tracks.get(device.trackId)?.deviceIds.filter(id => id === device.id).length === 1 && Object.entries(device.parameters).every(([key, parameter]) => key === parameter.id));
}, 'Device editing needs complete unique recorded devices, owners, parameter keys and root membership.');
export type HumanVariantDeviceBypassEditContext = z.infer<typeof HumanVariantDeviceBypassEditContextSchema>;
export function isHumanVariantDeviceBypassEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal): boolean {
  const owner = context.tracks.find(track => track.id === device.trackId);
  return Boolean(owner && !['folder', 'midi'].includes(owner.kind) && owner.deviceIds.includes(device.id) && context.devices.some(row => JSON.stringify(row) === JSON.stringify(device)));
}
/** Detached complete stored device records; no device loading, parameter application or asset reads. */
export function buildHumanVariantDeviceBypassEditContext(project: AIMuseProject): HumanVariantDeviceBypassEditContext | undefined {
  for (const record of [project.tracks, project.devices]) if (Object.entries(record).some(([id, value]) => value.id !== id)) return undefined;
  if (project.trackOrder.some(id => !Object.hasOwn(project.tracks, id))) return undefined;
  const roots = new Set(project.trackOrder), trackIds = [...project.trackOrder, ...Object.keys(project.tracks).filter(id => !roots.has(id)).sort()];
  const entity = (row: { id: string; revision: number; createdAt: string; updatedAt: string; createdBy: string; updatedBy: string }) => ({ id: row.id, revision: row.revision, createdAt: row.createdAt, updatedAt: row.updatedAt, createdBy: row.createdBy, updatedBy: row.updatedBy });
  const parsed = HumanVariantDeviceBypassEditContextSchema.safeParse({
    devices: Object.values(project.devices),
    tracks: trackIds.map(id => { const track = project.tracks[id]; return { ...entity(track), name: track.name, kind: track.kind, parentId: track.parentId ?? null, childTrackIds: [...track.childTrackIds], deviceIds: [...track.deviceIds], automationLaneIds: [...track.automationLaneIds] }; }),
    trackOrder: [...project.trackOrder], masterId: Object.values(project.tracks).find(track => track.kind === 'master')?.id,
  });
  return parsed.success ? parsed.data : undefined;
}



export const HumanVariantSoundFontBankSchema = SoundFontPresetSchema.shape.bank;
export const HumanVariantSoundFontProgramSchema = SoundFontPresetSchema.shape.program;
export const HumanVariantSoundFontPresetOriginalSchema = SoundFontPresetSchema;
export type HumanVariantSoundFontPresetOriginal = z.infer<typeof HumanVariantSoundFontPresetOriginalSchema>;
const HumanVariantBundledSoundFontLibrarySchema = z.object({
  id: z.literal(BUNDLED_SOUNDFONT.id), name: z.string().min(1).max(500), filename: z.string().min(1).max(2_000),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i), byteLength: z.number().int().nonnegative().safe(),
  presets: z.array(HumanVariantSoundFontPresetOriginalSchema).min(1).max(16_512),
}).strict().refine(library => new Set(library.presets.map(preset => preset.bank + ':' + preset.program)).size === library.presets.length, 'Bundled presets need unique bank/program pairs.');
export const HumanVariantSoundFontPresetEditContextSchema = z.object({
  deviceContext: HumanVariantDeviceBypassEditContextSchema, library: HumanVariantBundledSoundFontLibrarySchema,
}).strict();
export type HumanVariantSoundFontPresetEditContext = z.infer<typeof HumanVariantSoundFontPresetEditContextSchema>;
/** Detached recorded devices plus the fixed Source catalog; no library loading or asset reads. */
export function buildHumanVariantSoundFontPresetEditContext(deviceContext: HumanVariantDeviceBypassEditContext): HumanVariantSoundFontPresetEditContext | undefined {
  const parsed = HumanVariantSoundFontPresetEditContextSchema.safeParse({ deviceContext, library: {
    id: BUNDLED_SOUNDFONT.id, name: BUNDLED_SOUNDFONT.name, filename: BUNDLED_SOUNDFONT.filename,
    sha256: BUNDLED_SOUNDFONT.sha256, byteLength: BUNDLED_SOUNDFONT.byteLength, presets: BUNDLED_SOUNDFONT.presets,
  } });
  return parsed.success ? parsed.data : undefined;
}
export function isHumanVariantSoundFontPresetEditEligible(context: HumanVariantSoundFontPresetEditContext, device: HumanVariantDeviceOriginal): boolean {
  return isHumanVariantDeviceBypassEditEligible(context.deviceContext, device) && device.format === 'builtin'
    && device.builtinKind === 'soundfont' && device.soundfont?.source === BUNDLED_SOUNDFONT.id;
}
export function isHumanVariantSoundFontPresetValid(context: HumanVariantSoundFontPresetEditContext, device: HumanVariantDeviceOriginal, preset: HumanVariantSoundFontPresetOriginal): boolean {
  return isHumanVariantSoundFontPresetEditEligible(context, device) && context.library.presets.some(original => JSON.stringify(original) === JSON.stringify(preset))
    && HumanVariantDeviceOriginalSchema.safeParse({ ...device, soundfont: { ...device.soundfont!, bank: preset.bank, program: preset.program }, presetName: preset.name }).success;
}

/** Complete recorded WAV descriptor; file verification remains with the source producer. */
const HumanVariantSamplerAssetSchema = AIMuseProjectSchema.shape.assets.valueType;
export const HumanVariantSamplerSourceOriginalSchema = z.object({
  assetId: HumanVariantSamplerAssetSchema.shape.id, name: HumanVariantSamplerAssetSchema.shape.name,
  mimeType: HumanVariantSamplerAssetSchema.shape.mimeType.refine(value => ['audio/wav', 'audio/x-wav', 'audio/wave'].includes(value.toLowerCase()), 'Choose a recorded WAV source.'),
  reference: z.object({
    revision: HumanVariantSamplerAssetSchema.shape.revision.max(Number.MAX_SAFE_INTEGER), kind: z.enum(['audio', 'audition']),
    createdAt: HumanVariantSamplerAssetSchema.shape.createdAt, createdBy: HumanVariantSamplerAssetSchema.shape.createdBy,
    sha256: HumanVariantSamplerAssetSchema.shape.sha256, byteLength: HumanVariantSamplerAssetSchema.shape.byteLength.max(Number.MAX_SAFE_INTEGER),
    sampleRate: z.number().int().positive().safe(), channels: z.number().int().min(1).max(64),
    durationSamples: z.number().int().positive().safe(),
  }).strict(),
}).strict();
export type HumanVariantSamplerSourceOriginal = z.infer<typeof HumanVariantSamplerSourceOriginalSchema>;
function humanVariantSamplerSourceIds(context: HumanVariantDeviceBypassEditContext): string[] {
  return [...new Set(context.devices.flatMap(device => device.format === 'builtin' && device.builtinKind === 'sampler' && device.sampler
    ? [device.sampler.assetId, ...(device.sampler.keyZones ?? []).map(zone => zone.assetId)] : []))];
}
export const HumanVariantSamplerSourceContextSchema = z.object({
  deviceContext: HumanVariantDeviceBypassEditContextSchema, sources: z.array(HumanVariantSamplerSourceOriginalSchema).max(100_000),
}).strict().refine(context => JSON.stringify(context.sources.map(source => source.assetId)) === JSON.stringify(humanVariantSamplerSourceIds(context.deviceContext)),
  'Sampler source capture needs each distinct configured base and zone WAV in recorded reference order.');
export type HumanVariantSamplerSourceContext = z.infer<typeof HumanVariantSamplerSourceContextSchema>;
export function buildHumanVariantSamplerSourceContext(project: AIMuseProject): HumanVariantSamplerSourceContext | undefined {
  const deviceContext = buildHumanVariantDeviceBypassEditContext(project);
  if (!deviceContext) return undefined;
  const sources: HumanVariantSamplerSourceOriginal[] = [];
  for (const id of humanVariantSamplerSourceIds(deviceContext)) {
    if (!Object.hasOwn(project.assets, id)) return undefined;
    const parsed = HumanVariantSamplerAssetSchema.safeParse(project.assets[id]);
    if (!parsed.success || parsed.data.id !== id) return undefined;
    const asset = parsed.data, { revision, kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples } = asset;
    const source = HumanVariantSamplerSourceOriginalSchema.safeParse({ assetId: id, name: asset.name, mimeType: asset.mimeType,
      reference: { revision, kind, createdAt, createdBy, sha256, byteLength, sampleRate, channels, durationSamples } });
    if (!source.success) return undefined;
    sources.push(source.data);
  }
  const parsed = HumanVariantSamplerSourceContextSchema.safeParse({ deviceContext, sources });
  return parsed.success ? parsed.data : undefined;
}


/** Detached existing project WAV choices; this capture grants no file or media authority. */
export const HumanVariantDrumSourceOriginalSchema = DrumSourceReferenceSchema.extend({
  name: AIMuseProjectSchema.shape.assets.valueType.shape.name,
  mimeType: AIMuseProjectSchema.shape.assets.valueType.shape.mimeType.refine(value => ['audio/wav', 'audio/x-wav', 'audio/wave'].includes(value.toLowerCase()), 'Choose a recorded WAV source.'),
}).strict();
export type HumanVariantDrumSourceOriginal = z.infer<typeof HumanVariantDrumSourceOriginalSchema>;
export const HumanVariantDrumSourceContextSchema = z.object({
  deviceContext: HumanVariantDeviceBypassEditContextSchema, sources: z.array(HumanVariantDrumSourceOriginalSchema).max(100_000),
}).strict().refine(context => new Set(context.sources.map(source => source.assetId)).size === context.sources.length, 'Drum Rack source choices need unique recorded asset identities.');
export type HumanVariantDrumSourceContext = z.infer<typeof HumanVariantDrumSourceContextSchema>;
export function buildHumanVariantDrumSourceContext(project: AIMuseProject): HumanVariantDrumSourceContext | undefined {
  const deviceContext = buildHumanVariantDeviceBypassEditContext(project);
  if (!deviceContext || Object.entries(project.assets).some(([id, asset]) => asset.id !== id)) return undefined;
  const sources: HumanVariantDrumSourceOriginal[] = [];
  for (const asset of Object.values(project.assets)) {
    if (!['audio', 'audition'].includes(asset.kind) || typeof asset.mimeType !== 'string' || !['audio/wav', 'audio/x-wav', 'audio/wave'].includes(asset.mimeType.toLowerCase())) continue;
    const parsed = AIMuseProjectSchema.shape.assets.valueType.safeParse(asset);
    if (!parsed.success) return undefined;
    try {
      const source = HumanVariantDrumSourceOriginalSchema.safeParse({ ...captureDrumSourceReference(parsed.data), name: parsed.data.name, mimeType: parsed.data.mimeType });
      if (!source.success) return undefined;
      sources.push(source.data);
    } catch { return undefined; }
  }
  const parsed = HumanVariantDrumSourceContextSchema.safeParse({ deviceContext, sources });
  return parsed.success ? parsed.data : undefined;
}
export const HumanVariantDrumPadSourceAssetIdSchema = DrumSourceReferenceSchema.shape.assetId;
export function isHumanVariantDrumPadSourceEditEligible(context: HumanVariantDrumSourceContext, device: HumanVariantDeviceOriginal, padNote: number): boolean {
  return isHumanVariantDrumPadGainEditEligible(context.deviceContext, device, padNote)
    && context.sources.some(source => source.assetId === device.drumRack!.pads.find(pad => pad.note === padNote)!.assetId);
}
export function isHumanVariantDrumPadSourceValid(context: HumanVariantDrumSourceContext, device: HumanVariantDeviceOriginal, padNote: number, assetId: string): boolean {
  if (!isHumanVariantDrumPadSourceEditEligible(context, device, padNote) || !HumanVariantDrumPadSourceAssetIdSchema.safeParse(assetId).success || !context.sources.some(source => source.assetId === assetId)) return false;
  const pad = device.drumRack!.pads.find(pad => pad.note === padNote)!;
  return pad.assetId !== assetId && HumanVariantDeviceOriginalSchema.safeParse({ ...device, drumRack: { pads: device.drumRack!.pads.map(original => original.note === padNote ? { ...original, assetId } : original) } }).success;
}


/** Existing saved layer WAV choices use the same detached catalog and Core read guard. */
export function isHumanVariantDrumLayerSourceEditEligible(context: HumanVariantDrumSourceContext, device: HumanVariantDeviceOriginal, padNote: number, layerIndex: number): boolean {
  return isHumanVariantDrumLayerGainEditEligible(context.deviceContext, device, padNote, layerIndex)
    && context.sources.some(source => source.assetId === device.drumRack!.pads.find(pad => pad.note === padNote)!.velocityLayers![layerIndex].assetId);
}
export function isHumanVariantDrumLayerSourceValid(context: HumanVariantDrumSourceContext, device: HumanVariantDeviceOriginal, padNote: number, layerIndex: number, assetId: string): boolean {
  if (!isHumanVariantDrumLayerSourceEditEligible(context, device, padNote, layerIndex) || !HumanVariantDrumPadSourceAssetIdSchema.safeParse(assetId).success || !context.sources.some(source => source.assetId === assetId)) return false;
  const pad = device.drumRack!.pads.find(pad => pad.note === padNote)!;
  return pad.velocityLayers![layerIndex].assetId !== assetId && HumanVariantDeviceOriginalSchema.safeParse({ ...device, drumRack: { pads: device.drumRack!.pads.map(original => original.note === padNote ? { ...original, velocityLayers: original.velocityLayers!.map((layer, slot) => slot === layerIndex ? { ...layer, assetId } : layer) } : original) } }).success;
}


/** A new layer appends to one existing saved pad; existing bands and order stay exact. */
export function isHumanVariantDrumLayerCreationEligible(context: HumanVariantDrumSourceContext, device: HumanVariantDeviceOriginal, padNote: number): boolean {
  return isHumanVariantDrumPadGainEditEligible(context.deviceContext, device, padNote)
    && (device.drumRack!.pads.find(pad => pad.note === padNote)!.velocityLayers?.length ?? 0) < MAX_DRUM_VELOCITY_LAYERS && context.sources.length > 0;
}
export function isHumanVariantDrumLayerCreationValid(context: HumanVariantDrumSourceContext, device: HumanVariantDeviceOriginal, padNote: number, layer: HumanVariantDrumLayerOriginal): boolean {
  const parsed = HumanVariantDrumLayerOriginalSchema.safeParse(layer);
  if (!parsed.success || !isHumanVariantDrumLayerCreationEligible(context, device, padNote) || !context.sources.some(source => source.assetId === parsed.data.assetId)) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...device, drumRack: { pads: device.drumRack!.pads.map(original => original.note === padNote ? { ...original, velocityLayers: [...(original.velocityLayers ?? []), parsed.data] } : original) } }).success;
}


/** Assign an existing WAV to an empty recorded note using normal pad defaults and order. */
export function isHumanVariantDrumPadCreationEligible(context: HumanVariantDrumSourceContext, device: HumanVariantDeviceOriginal, padNote: number): boolean {
  return isHumanVariantDeviceBypassEditEligible(context.deviceContext, device) && device.format === 'builtin' && device.builtinKind === 'drum-rack'
    && HumanVariantDrumPadNoteSchema.safeParse(padNote).success
    && !(device.drumRack?.pads ?? []).some(pad => pad.note === padNote) && context.sources.length > 0;
}
export function isHumanVariantDrumPadCreationValid(context: HumanVariantDrumSourceContext, device: HumanVariantDeviceOriginal, padNote: number, assetId: string): boolean {
  if (!isHumanVariantDrumPadCreationEligible(context, device, padNote) || !HumanVariantDrumPadSourceAssetIdSchema.safeParse(assetId).success || !context.sources.some(source => source.assetId === assetId)) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...device, drumRack: { pads: [...(device.drumRack?.pads ?? []), { note: padNote, assetId, gainDb: 0 }].sort((a, b) => a.note - b.note) } }).success;
}
export const HumanVariantDeviceParameterOriginalSchema = HumanVariantDeviceOriginalSchema.shape.parameters.valueType;
export type HumanVariantDeviceParameterOriginal = z.infer<typeof HumanVariantDeviceParameterOriginalSchema>;

/** Complete recorded imported SoundFont assets and catalogs; no media loading or file authority. */
export const HumanVariantImportedSoundFontLibraryOriginalSchema = AIMuseProjectSchema.shape.assets.valueType.extend({
  kind: z.literal('soundfont'),
  soundfontPresets: z.array(HumanVariantSoundFontPresetOriginalSchema).min(1).max(16_512)
    .refine(presets => new Set(presets.map(preset => preset.bank + ':' + preset.program)).size === presets.length, 'Imported presets need unique bank/program pairs.'),
}).strict();
export type HumanVariantImportedSoundFontLibraryOriginal = z.infer<typeof HumanVariantImportedSoundFontLibraryOriginalSchema>;
function humanVariantImportedSoundFontLibraryIds(context: HumanVariantDeviceBypassEditContext): string[] {
  return [...new Set(context.devices.flatMap(device => device.format === 'builtin' && device.builtinKind === 'soundfont' && device.soundfont?.source === 'asset' ? [device.soundfont.assetId!] : []))];
}
export const HumanVariantImportedSoundFontPresetEditContextSchema = z.object({
  deviceContext: HumanVariantDeviceBypassEditContextSchema, libraries: z.array(HumanVariantImportedSoundFontLibraryOriginalSchema).max(100_000),
}).strict().refine(context => JSON.stringify(context.libraries.map(library => library.id)) === JSON.stringify(humanVariantImportedSoundFontLibraryIds(context.deviceContext)),
  'Imported SoundFont preset capture needs each distinct configured library in recorded reference order.');
export type HumanVariantImportedSoundFontPresetEditContext = z.infer<typeof HumanVariantImportedSoundFontPresetEditContextSchema>;
export function buildHumanVariantImportedSoundFontPresetEditContext(project: AIMuseProject): HumanVariantImportedSoundFontPresetEditContext | undefined {
  const deviceContext = buildHumanVariantDeviceBypassEditContext(project);
  if (!deviceContext) return undefined;
  const libraries: HumanVariantImportedSoundFontLibraryOriginal[] = [];
  for (const id of humanVariantImportedSoundFontLibraryIds(deviceContext)) {
    if (!Object.hasOwn(project.assets, id)) return undefined;
    const parsed = HumanVariantImportedSoundFontLibraryOriginalSchema.safeParse(project.assets[id]);
    if (!parsed.success || parsed.data.id !== id) return undefined;
    libraries.push(parsed.data);
  }
  const parsed = HumanVariantImportedSoundFontPresetEditContextSchema.safeParse({ deviceContext, libraries });
  return parsed.success ? parsed.data : undefined;
}
export function isHumanVariantImportedSoundFontPresetEditEligible(context: HumanVariantImportedSoundFontPresetEditContext, device: HumanVariantDeviceOriginal): boolean {
  return isHumanVariantDeviceBypassEditEligible(context.deviceContext, device) && device.format === 'builtin' && device.builtinKind === 'soundfont'
    && device.soundfont?.source === 'asset' && context.libraries.some(library => library.id === device.soundfont!.assetId);
}
export function isHumanVariantImportedSoundFontPresetValid(context: HumanVariantImportedSoundFontPresetEditContext, device: HumanVariantDeviceOriginal, preset: HumanVariantSoundFontPresetOriginal): boolean {
  const library = context.libraries.find(original => original.id === device.soundfont?.assetId);
  return isHumanVariantImportedSoundFontPresetEditEligible(context, device) && Boolean(library?.soundfontPresets.some(original => JSON.stringify(original) === JSON.stringify(preset)))
    && HumanVariantDeviceOriginalSchema.safeParse({ ...device, soundfont: { ...device.soundfont!, bank: preset.bank, program: preset.program }, presetName: preset.name }).success;
}


/** Existing eligible libraries only, in recorded asset order; never loads or imports media. */

/** Complete recorded sends in own-map order; gain authoring preserves every other field. */
export const HumanVariantSendOriginalSchema = AIMuseProjectSchema.shape.sends.valueType;
export type HumanVariantSendOriginal = z.infer<typeof HumanVariantSendOriginalSchema>;
export const HumanVariantSendEnabledSchema = HumanVariantSendOriginalSchema.shape.enabled;
export const HumanVariantSendPreFaderSchema = HumanVariantSendOriginalSchema.shape.preFader;
export const HumanVariantSendGainSchema = HumanVariantSendOriginalSchema.shape.gainDb;
export const HumanVariantSendEditContextSchema = z.object({ sends: z.array(HumanVariantSendOriginalSchema).max(100_000) }).strict()
  .refine(context => new Set(context.sends.map(send => send.id)).size === context.sends.length, 'Recorded send identities must be distinct.');
export type HumanVariantSendEditContext = z.infer<typeof HumanVariantSendEditContextSchema>;
export function buildHumanVariantSendEditContext(project: AIMuseProject): HumanVariantSendEditContext | undefined {
  const sends: HumanVariantSendOriginal[] = [];
  for (const [id, original] of Object.entries(project.sends)) {
    const parsed = HumanVariantSendOriginalSchema.safeParse(original);
    if (!parsed.success || parsed.data.id !== id) return undefined;
    sends.push(parsed.data);
  }
  const parsed = HumanVariantSendEditContextSchema.safeParse({ sends });
  return parsed.success ? structuredClone(parsed.data) : undefined;
}

/** Matches the Main send editor: aux targets and no return path, including enabled detector routes. */
export function canEnableHumanVariantSend(project: Pick<AIMuseProject, 'tracks' | 'trackOrder' | 'devices' | 'sends' | 'sidechains'>, send: Pick<HumanVariantSendOriginal, 'sourceTrackId' | 'destinationTrackId'>): boolean {
  const source = project.tracks[send.sourceTrackId], destination = project.tracks[send.destinationTrackId];
  if (!source || source.id !== send.sourceTrackId || ['folder', 'master'].includes(source.kind)
    || !destination || destination.id !== send.destinationTrackId || destination.kind !== 'aux') return false;
  const outputs = new Map<string, Set<string>>();
  const connect = (from: string, to: string | undefined) => {
    if (!to) return;
    const destinations = outputs.get(from) ?? new Set<string>(); destinations.add(to); outputs.set(from, destinations);
  };
  const masterId = project.trackOrder.find(id => project.tracks[id]?.kind === 'master');
  for (const track of Object.values(project.tracks)) if (track.kind !== 'master') connect(track.id, track.routing.outputTrackId ?? masterId);
  for (const route of Object.values(project.sends)) if (route.enabled) connect(route.sourceTrackId, route.destinationTrackId);
  // Bypassed destinations stay in the dependency graph, as in Main, so re-enabling an insert remains safe.
  for (const route of Object.values(project.sidechains)) if (route.enabled) connect(route.sourceTrackId, project.devices[route.destinationDeviceId]?.trackId);
  const pending = [destination.id], visited = new Set<string>();
  while (pending.length) {
    const id = pending.pop()!;
    if (id === source.id) return false;
    if (visited.has(id) || !project.tracks[id] || project.tracks[id].kind === 'master') continue;
    visited.add(id);
    for (const next of outputs.get(id) ?? []) pending.push(next);
  }
  return true;
}

/** Complete branch routing originals for one new send; no media loading or endpoint mutation. */
export const HumanVariantSendEndpointSchema = AIMuseProjectSchema.shape.tracks.valueType;
export type HumanVariantSendEndpoint = z.infer<typeof HumanVariantSendEndpointSchema>;
export const HumanVariantSendCreationContextSchema = AIMuseProjectSchema.pick({ tracks: true, trackOrder: true, devices: true, sends: true, sidechains: true }).strict().refine(context => {
  const maps = [context.tracks, context.devices, context.sends, context.sidechains];
  if (maps.some(map => Object.keys(map).length > 100_000 || Object.entries(map).some(([id, row]) => id !== row.id))) return false;
  const roots = new Set(context.trackOrder), tracks = Object.values(context.tracks), devices = Object.values(context.devices);
  const unique = (ids: string[]) => new Set(ids).size === ids.length;
  if (roots.size !== context.trackOrder.length || context.trackOrder.some(id => !context.tracks[id]) || tracks.filter(track => track.kind === 'master').length !== 1
    || !tracks.some(track => track.kind === 'master' && roots.has(track.id))) return false;
  if (!tracks.every(track => unique(track.childTrackIds) && unique(track.deviceIds)
    && (track.parentId === undefined ? roots.has(track.id) : !roots.has(track.id) && context.tracks[track.parentId]?.kind === 'folder' && context.tracks[track.parentId].childTrackIds.filter(id => id === track.id).length === 1)
    && track.childTrackIds.every(id => context.tracks[id]?.parentId === track.id)
    && track.deviceIds.every(id => context.devices[id]?.trackId === track.id)
    && (track.routing.outputTrackId === undefined || Boolean(context.tracks[track.routing.outputTrackId])))) return false;
  const reachable = new Set<string>(), pending = [...context.trackOrder];
  while (pending.length) { const id = pending.pop()!; if (reachable.has(id)) return false; reachable.add(id); pending.push(...context.tracks[id].childTrackIds); }
  return reachable.size === tracks.length && devices.every(device => context.tracks[device.trackId]?.deviceIds.filter(id => id === device.id).length === 1 && Object.entries(device.parameters).every(([id, row]) => id === row.id))
    && Object.values(context.sends).every(send => Boolean(context.tracks[send.sourceTrackId] && context.tracks[send.destinationTrackId]))
    && Object.values(context.sidechains).every(route => Boolean(context.tracks[route.sourceTrackId] && context.devices[route.destinationDeviceId]));
}, 'New sends require complete consistent routing originals, track membership and device ownership.');
export type HumanVariantSendCreationContext = z.infer<typeof HumanVariantSendCreationContextSchema>;
export function buildHumanVariantSendCreationContext(project: AIMuseProject): HumanVariantSendCreationContext | undefined {
  const parsed = HumanVariantSendCreationContextSchema.safeParse({ tracks: project.tracks, trackOrder: project.trackOrder, devices: project.devices, sends: project.sends, sidechains: project.sidechains });
  return parsed.success ? structuredClone(parsed.data) : undefined;
}
export function isHumanVariantSendCreationEligible(context: HumanVariantSendCreationContext, source: HumanVariantSendEndpoint, destination: HumanVariantSendEndpoint): boolean {
  return JSON.stringify(context.tracks[source.id]) === JSON.stringify(source) && JSON.stringify(context.tracks[destination.id]) === JSON.stringify(destination)
    && !Object.values(context.sends).some(send => send.sourceTrackId === source.id && send.destinationTrackId === destination.id)
    && canEnableHumanVariantSend(context, { sourceTrackId: source.id, destinationTrackId: destination.id });
}

/** Destination editing follows Main: keep the complete send, choose a different valid aux, allow existing peers. */
export function isHumanVariantSendDestinationEditEligible(context: HumanVariantSendCreationContext, send: HumanVariantSendOriginal, destination: HumanVariantSendEndpoint): boolean {
  return JSON.stringify(context.sends[send.id]) === JSON.stringify(send) && JSON.stringify(context.tracks[destination.id]) === JSON.stringify(destination)
    && send.destinationTrackId !== destination.id && canEnableHumanVariantSend(context, { sourceTrackId: send.sourceTrackId, destinationTrackId: destination.id });
}

export const HumanVariantReturnSendCreationDefaultsSchema = z.object({ name: z.string().min(1).max(200), color: z.string().max(40).refine(value => value.length <= 40, 'Color exceeds 40 UTF-16 code units.'), master: HumanVariantSendEndpointSchema }).strict();
export type HumanVariantReturnSendCreationDefaults = z.infer<typeof HumanVariantReturnSendCreationDefaultsSchema>;
/** Fixed Main New return defaults from the complete captured branch; no authored IDs or device/media work. */
export function buildHumanVariantReturnSendCreationDefaults(context: HumanVariantSendCreationContext): HumanVariantReturnSendCreationDefaults | undefined {
  const master = Object.values(context.tracks).find(track => track.kind === 'master');
  const colors = ['#8b5cf6', '#18b6a4', '#ef6f91', '#f59e0b', '#4f8cff', '#c084fc', '#66c27c'];
  if (!master || !context.trackOrder.includes(master.id)) return undefined;
  return { name: 'Return ' + (Object.values(context.tracks).filter(track => track.kind === 'aux').length + 1), color: colors[context.trackOrder.length % colors.length], master: structuredClone(master) };
}
export function isHumanVariantReturnSendCreationEligible(context: HumanVariantSendCreationContext, source: HumanVariantSendEndpoint): boolean {
  return JSON.stringify(context.tracks[source.id]) === JSON.stringify(source) && !['folder', 'master'].includes(source.kind) && Boolean(buildHumanVariantReturnSendCreationDefaults(context));
}

export const HumanVariantSidechainEnabledSchema = z.boolean();
/** Review complete recorded Compressor key routes, including unsafe routes that can be disabled. */
export function isHumanVariantSidechainEnabledEditEligible(context: HumanVariantSendCreationContext, route: HumanVariantSidechainOriginal): boolean {
  const device = context.devices[route.destinationDeviceId], owner = device && context.tracks[device.trackId];
  return JSON.stringify(context.sidechains[route.id]) === JSON.stringify(route) && Boolean(device && owner && device.format === 'builtin' && device.builtinKind === 'compressor'
    && owner.kind !== 'folder' && owner.deviceIds.includes(device.id));
}
/** Match Main Compressor key eligibility; exclude only the edited route from feedback traversal. */
export function canEnableHumanVariantSidechain(context: HumanVariantSendCreationContext, route: HumanVariantSidechainOriginal): boolean {
  if (!isHumanVariantSidechainEnabledEditEligible(context, route) || route.busIndex !== 0) return false;
  const source = context.tracks[route.sourceTrackId], device = context.devices[route.destinationDeviceId];
  if (!source || ['folder', 'master'].includes(source.kind) || Object.values(context.sidechains).some(other => other.id !== route.id && other.destinationDeviceId === device.id && other.enabled)) return false;
  const masterId = context.trackOrder.find(id => context.tracks[id]?.kind === 'master'), edges = new Map<string, string[]>();
  const connect = (sourceId: string, destinationId?: string) => { if (destinationId) edges.set(sourceId, [...(edges.get(sourceId) ?? []), destinationId]); };
  for (const track of Object.values(context.tracks)) if (track.kind !== 'master') connect(track.id, track.routing.outputTrackId ?? masterId);
  for (const send of Object.values(context.sends)) if (send.enabled) connect(send.sourceTrackId, send.destinationTrackId);
  for (const other of Object.values(context.sidechains)) if (other.enabled && other.id !== route.id) connect(other.sourceTrackId, context.devices[other.destinationDeviceId]?.trackId);
  const pending = [device.trackId], seen = new Set<string>();
  while (pending.length) {
    const id = pending.pop()!;
    if (id === source.id) return false;
    if (seen.has(id) || !context.tracks[id] || context.tracks[id].kind === 'master') continue;
    seen.add(id); pending.push(...(edges.get(id) ?? []));
  }
  return true;
}

/** Main bus-0 key source selection keeps enabled state and peers, and excludes only the edited detector edge. */
export function isHumanVariantSidechainSourceEditEligible(context: HumanVariantSendCreationContext, route: HumanVariantSidechainOriginal, source: HumanVariantSendEndpoint): boolean {
  if (!isHumanVariantSidechainEnabledEditEligible(context, route) || route.busIndex !== 0 || JSON.stringify(context.tracks[source.id]) !== JSON.stringify(source)
    || source.id === route.sourceTrackId || ['folder', 'master'].includes(source.kind)) return false;
  const device = context.devices[route.destinationDeviceId], masterId = context.trackOrder.find(id => context.tracks[id]?.kind === 'master'), edges = new Map<string, string[]>();
  const connect = (sourceId: string, destinationId?: string) => { if (destinationId) edges.set(sourceId, [...(edges.get(sourceId) ?? []), destinationId]); };
  for (const track of Object.values(context.tracks)) if (track.kind !== 'master') connect(track.id, track.routing.outputTrackId ?? masterId);
  for (const send of Object.values(context.sends)) if (send.enabled) connect(send.sourceTrackId, send.destinationTrackId);
  for (const other of Object.values(context.sidechains)) if (other.enabled && other.id !== route.id) connect(other.sourceTrackId, context.devices[other.destinationDeviceId]?.trackId);
  const pending = [device.trackId], seen = new Set<string>();
  while (pending.length) {
    const id = pending.pop()!;
    if (id === source.id) return false;
    if (seen.has(id) || !context.tracks[id] || context.tracks[id].kind === 'master') continue;
    seen.add(id); pending.push(...(edges.get(id) ?? []));
  }
  return true;
}

/** Main Add key requires an empty bus 0 and no enabled key on this owned Compressor. */
export function isHumanVariantSidechainCreationEligible(context: HumanVariantSendCreationContext, device: HumanVariantDeviceOriginal, source: HumanVariantSendEndpoint): boolean {
  const owner = context.tracks[device.trackId];
  if (JSON.stringify(context.devices[device.id]) !== JSON.stringify(device) || JSON.stringify(context.tracks[source.id]) !== JSON.stringify(source)
    || device.format !== 'builtin' || device.builtinKind !== 'compressor' || !owner || owner.kind === 'folder' || !owner.deviceIds.includes(device.id)
    || ['folder', 'master'].includes(source.kind) || Object.values(context.sidechains).some(route => route.destinationDeviceId === device.id && (route.busIndex === 0 || route.enabled))) return false;
  const masterId = context.trackOrder.find(id => context.tracks[id]?.kind === 'master'), edges = new Map<string, string[]>();
  const connect = (sourceId: string, destinationId?: string) => { if (destinationId) edges.set(sourceId, [...(edges.get(sourceId) ?? []), destinationId]); };
  for (const track of Object.values(context.tracks)) if (track.kind !== 'master') connect(track.id, track.routing.outputTrackId ?? masterId);
  for (const send of Object.values(context.sends)) if (send.enabled) connect(send.sourceTrackId, send.destinationTrackId);
  for (const route of Object.values(context.sidechains)) if (route.enabled) connect(route.sourceTrackId, context.devices[route.destinationDeviceId]?.trackId);
  const pending = [device.trackId], seen = new Set<string>();
  while (pending.length) {
    const id = pending.pop()!;
    if (id === source.id) return false;
    if (seen.has(id) || !context.tracks[id] || context.tracks[id].kind === 'master') continue;
    seen.add(id); pending.push(...(edges.get(id) ?? []));
  }
  return true;
}

/** Match Main Output selection, keeping other source routing fields and rejecting an unchanged effective destination. */
export function isHumanVariantTrackOutputEditEligible(context: HumanVariantSendCreationContext, source: HumanVariantSendEndpoint, destination: HumanVariantSendEndpoint): boolean {
  const masterId = context.trackOrder.find(id => context.tracks[id]?.kind === 'master');
  if (JSON.stringify(context.tracks[source.id]) !== JSON.stringify(source) || JSON.stringify(context.tracks[destination.id]) !== JSON.stringify(destination)
    || ['folder', 'master'].includes(source.kind) || !['aux', 'master'].includes(destination.kind) || destination.id === (source.routing.outputTrackId ?? masterId)) return false;
  const edges = new Map<string, string[]>();
  const connect = (sourceId: string, destinationId?: string) => { if (destinationId) edges.set(sourceId, [...(edges.get(sourceId) ?? []), destinationId]); };
  for (const track of Object.values(context.tracks)) if (track.kind !== 'master') connect(track.id, track.routing.outputTrackId ?? masterId);
  for (const send of Object.values(context.sends)) if (send.enabled) connect(send.sourceTrackId, send.destinationTrackId);
  for (const route of Object.values(context.sidechains)) if (route.enabled) connect(route.sourceTrackId, context.devices[route.destinationDeviceId]?.trackId);
  const pending = [destination.id], seen = new Set<string>();
  while (pending.length) {
    const id = pending.pop()!;
    if (id === source.id) return false;
    if (seen.has(id) || !context.tracks[id] || context.tracks[id].kind === 'master') continue;
    seen.add(id); pending.push(...(edges.get(id) ?? []));
  }
  return true;
}

export const HumanVariantTrackCollapsedSchema = HumanVariantSendEndpointSchema.shape.collapsed;
/** Main fold controls change only the saved Boolean, on any recorded track kind. */
export function isHumanVariantTrackCollapsedEditEligible(context: HumanVariantSendCreationContext, track: HumanVariantSendEndpoint): boolean {
  return JSON.stringify(context.tracks[track.id]) === JSON.stringify(track);
}

/** Main Parent folder chooses another folder or explicit Top level, preserving the subtree. */
export function isHumanVariantTrackParentEditEligible(context: HumanVariantSendCreationContext, track: HumanVariantSendEndpoint, parent: HumanVariantSendEndpoint | null): boolean {
  if (JSON.stringify(context.tracks[track.id]) !== JSON.stringify(track) || track.kind === 'master') return false;
  if (parent === null) return track.parentId !== undefined;
  if (JSON.stringify(context.tracks[parent.id]) !== JSON.stringify(parent) || parent.kind !== 'folder' || parent.id === track.parentId) return false;
  const excluded = new Set<string>(), pending = [track.id];
  while (pending.length) {
    const id = pending.pop()!; if (excluded.has(id)) continue; excluded.add(id);
    if (id === parent.id) return false;
    for (const childId of context.tracks[id]?.childTrackIds ?? []) pending.push(childId);
  }
  return true;
}

export const HumanVariantTrackSiblingDirectionSchema = z.enum(['earlier', 'later']);
export type HumanVariantTrackSiblingDirection = z.infer<typeof HumanVariantTrackSiblingDirectionSchema>;
/** Main Earlier/Later controls move one position within the same recorded sibling order. */
export function isHumanVariantTrackSiblingEditEligible(context: HumanVariantSendCreationContext, track: HumanVariantSendEndpoint, direction: HumanVariantTrackSiblingDirection): boolean {
  if (!HumanVariantTrackSiblingDirectionSchema.safeParse(direction).success || JSON.stringify(context.tracks[track.id]) !== JSON.stringify(track)) return false;
  const siblings = track.parentId ? context.tracks[track.parentId]?.childTrackIds ?? [] : context.trackOrder;
  const index = siblings.indexOf(track.id), next = index + (direction === 'earlier' ? -1 : 1);
  return index >= 0 && next >= 0 && next < siblings.length;
}

/** Full recorded comp-mode originals; legacy invalid ranges/references remain reviewable for disable. */
export const HumanVariantAudioCompPlaybackContextSchema = AIMuseProjectSchema.pick({
  id: true, createdAt: true, tracks: true, clips: true, takeLanes: true, compSegments: true,
}).strict().refine(context => (['tracks', 'clips', 'takeLanes', 'compSegments'] as const)
  .every(key => Object.entries(context[key]).every(([id, original]) => original.id === id)),
'Comp playback needs complete own-map originals with their recorded identities.');
export type HumanVariantAudioCompPlaybackContext = z.infer<typeof HumanVariantAudioCompPlaybackContextSchema>;
export const HumanVariantAudioCompPlaybackEnabledSchema = z.boolean();
export function buildHumanVariantAudioCompPlaybackContext(project: AIMuseProject): HumanVariantAudioCompPlaybackContext | undefined {
  const parsed = HumanVariantAudioCompPlaybackContextSchema.safeParse({
    id: project.id, createdAt: project.createdAt, tracks: project.tracks, clips: project.clips, takeLanes: project.takeLanes, compSegments: project.compSegments,
  });
  return parsed.success ? structuredClone(parsed.data) : undefined;
}
/** Main parity: enabling validates the entire same-track subject; disabling never repairs old comp records. */
export function isHumanVariantAudioCompPlaybackEditEligible(context: HumanVariantAudioCompPlaybackContext, track: HumanVariantSendEndpoint, enabled: boolean): boolean {
  if (!HumanVariantAudioCompPlaybackEnabledSchema.safeParse(enabled).success || track.kind !== 'audio'
    || JSON.stringify(context.tracks[track.id]) !== JSON.stringify(track) || enabled === (track.compPlaybackEnabled === true)) return false;
  try {
    captureAudioCompPlayback(context, track.id);
    if (enabled) audioCompPlaybackSegments(context, track.id);
    return true;
  } catch { return false; }
}

export const HumanVariantTrackArmedSchema = HumanVariantSendEndpointSchema.shape.armed;
/** Main Arm controls change the saved Boolean on every recorded non-Master track. */
export function isHumanVariantTrackArmedEditEligible(context: HumanVariantSendCreationContext, track: HumanVariantSendEndpoint): boolean {
  return track.kind !== 'master' && JSON.stringify(context.tracks[track.id]) === JSON.stringify(track);
}

/** Complete saved take-selection originals; shares the recorded track/clip/lane/comp subject shape. */
export const HumanVariantTakeLaneSelectionContextSchema = HumanVariantAudioCompPlaybackContextSchema;
export type HumanVariantTakeLaneSelectionContext = z.infer<typeof HumanVariantTakeLaneSelectionContextSchema>;
export const HumanVariantTakeLaneSelectionOriginalSchema = AIMuseProjectSchema.shape.takeLanes.valueType;
export type HumanVariantTakeLaneSelectionOriginal = z.infer<typeof HumanVariantTakeLaneSelectionOriginalSchema>;
export const buildHumanVariantTakeLaneSelectionContext = buildHumanVariantAudioCompPlaybackContext;
export function isHumanVariantTakeLaneSelectionEligible(context: HumanVariantTakeLaneSelectionContext, track: HumanVariantSendEndpoint, lane: HumanVariantTakeLaneSelectionOriginal | null): boolean {
  if ((track.kind !== 'audio' && track.kind !== 'instrument') || JSON.stringify(context.tracks[track.id]) !== JSON.stringify(track)) return false;
  if (lane !== null && (!lane || lane.trackId !== track.id || JSON.stringify(context.takeLanes[lane.id]) !== JSON.stringify(lane))) return false;
  return Object.values(context.takeLanes).filter(row => row.trackId === track.id).some(row => row.active !== (lane !== null && row.id === lane.id));
}

/** Complete recorded clip/take assignment originals, including unchanged comp ranges. */
export const HumanVariantClipTakeLaneAssignmentContextSchema = HumanVariantTakeLaneSelectionContextSchema;
export type HumanVariantClipTakeLaneAssignmentContext = z.infer<typeof HumanVariantClipTakeLaneAssignmentContextSchema>;
export const HumanVariantClipTakeLaneAssignmentOriginalSchema = AIMuseProjectSchema.shape.clips.valueType;
export type HumanVariantClipTakeLaneAssignmentOriginal = z.infer<typeof HumanVariantClipTakeLaneAssignmentOriginalSchema>;
export const HumanVariantClipTakeLaneAssignmentLaneSchema = HumanVariantTakeLaneSelectionOriginalSchema;
export type HumanVariantClipTakeLaneAssignmentLane = z.infer<typeof HumanVariantClipTakeLaneAssignmentLaneSchema>;
export const buildHumanVariantClipTakeLaneAssignmentContext = buildHumanVariantTakeLaneSelectionContext;
export function isHumanVariantClipTakeLaneAssignmentEligible(context: HumanVariantClipTakeLaneAssignmentContext, track: HumanVariantSendEndpoint, clip: HumanVariantClipTakeLaneAssignmentOriginal, lane: HumanVariantClipTakeLaneAssignmentLane | null): boolean {
  if ((track.kind !== 'audio' && track.kind !== 'instrument') || JSON.stringify(context.tracks[track.id]) !== JSON.stringify(track)
    || clip.trackId !== track.id || JSON.stringify(context.clips[clip.id]) !== JSON.stringify(clip)
    || (track.kind === 'audio' ? clip.kind !== 'audio' : clip.kind !== 'midi') || track.clipIds.filter(id => id === clip.id).length !== 1) return false;
  if (lane !== null && (!lane || lane.trackId !== track.id || JSON.stringify(context.takeLanes[lane.id]) !== JSON.stringify(lane))) return false;
  const current = clip.takeLaneId ?? null, lanes = Object.values(context.takeLanes).filter(row => row.trackId === track.id), memberships = lanes.filter(row => row.clipIds.includes(clip.id));
  if (current === (lane?.id ?? null)) return false;
  if (current === null) return memberships.length === 0;
  const source = lanes.find(row => row.id === current);
  return Boolean(source && memberships.length === 1 && memberships[0].id === current && source.clipIds.filter(id => id === clip.id).length === 1);
}

/** Audio-only midpoint split captures every source and tempo dependency used by Core. */
export const HumanVariantAudioClipMidpointSplitContextSchema = AIMuseProjectSchema.pick({
  id: true, createdAt: true, tracks: true, clips: true, takeLanes: true, compSegments: true,
  assets: true, settings: true, tempoEvents: true, tempoOrder: true,
}).strict().refine(context => (['tracks', 'clips', 'takeLanes', 'compSegments', 'assets', 'tempoEvents'] as const)
  .every(key => Object.entries(context[key]).every(([id, original]) => original.id === id)),
'Audio midpoint splitting needs complete own-map originals and recorded identities.');
export type HumanVariantAudioClipMidpointSplitContext = z.infer<typeof HumanVariantAudioClipMidpointSplitContextSchema>;
export const HumanVariantAudioClipMidpointSplitOriginalSchema = AIMuseProjectSchema.shape.clips.valueType.options[0];
export type HumanVariantAudioClipMidpointSplitOriginal = z.infer<typeof HumanVariantAudioClipMidpointSplitOriginalSchema>;
export function buildHumanVariantAudioClipMidpointSplitContext(project: AIMuseProject): HumanVariantAudioClipMidpointSplitContext | undefined {
  const parsed = HumanVariantAudioClipMidpointSplitContextSchema.safeParse({
    id: project.id, createdAt: project.createdAt, tracks: project.tracks, clips: project.clips, takeLanes: project.takeLanes, compSegments: project.compSegments,
    assets: project.assets, settings: project.settings, tempoEvents: project.tempoEvents, tempoOrder: project.tempoOrder,
  });
  return parsed.success ? structuredClone(parsed.data) : undefined;
}
/** Derived review values for an eligible capture; the request never supplies source cuts. */
export function humanVariantAudioClipMidpointSplitSourcePreview(context: HumanVariantAudioClipMidpointSplitContext, clip: HumanVariantAudioClipMidpointSplitOriginal) {
  const leftDurationTicks = Math.floor(clip.durationTicks / 2), splitTick = clip.startTick + leftDurationTicks;
  const frames = ticksToSamples(context, splitTick) - ticksToSamples(context, clip.startTick);
  const sourceFramesConsumed = Math.round(frames * (context.assets[clip.assetId]?.sampleRate ?? 0) / context.settings.sampleRate * 2 ** (clip.transposeSemitones / 12));
  return { clipId: clip.id, splitTick, leftDurationTicks, rightDurationTicks: clip.durationTicks - leftDurationTicks,
    sourceFramesConsumed, leftSourceStartSample: clip.reverse ? clip.sourceStartSample + clip.sourceDurationSamples - sourceFramesConsumed : clip.sourceStartSample,
    leftSourceDurationSamples: sourceFramesConsumed, rightSourceStartSample: clip.reverse ? clip.sourceStartSample : clip.sourceStartSample + sourceFramesConsumed,
    rightSourceDurationSamples: clip.sourceDurationSamples - sourceFramesConsumed, rightClipName: clip.name + ' (right)' };
}
export function isHumanVariantAudioClipMidpointSplitEligible(context: HumanVariantAudioClipMidpointSplitContext, track: HumanVariantSendEndpoint, clip: HumanVariantAudioClipMidpointSplitOriginal): boolean {
  if (track.kind !== 'audio' || clip.kind !== 'audio' || clip.trackId !== track.id
    || JSON.stringify(context.tracks[track.id]) !== JSON.stringify(track) || JSON.stringify(context.clips[clip.id]) !== JSON.stringify(clip)
    || track.clipIds.filter(id => id === clip.id).length !== 1 || clip.loopEnabled || clip.warpMarkers.length || clip.stretchMode !== 'repitch' || clip.durationTicks < 2
    || !Number.isSafeInteger(clip.startTick) || !Number.isSafeInteger(clip.durationTicks) || !Number.isSafeInteger(clip.startTick + clip.durationTicks)
    || !Number.isSafeInteger(clip.sourceStartSample) || !Number.isSafeInteger(clip.sourceDurationSamples) || !Number.isSafeInteger(clip.sourceStartSample + clip.sourceDurationSamples)
    || clip.name.length + ' (right)'.length > 200) return false;
  const left = Math.floor(clip.durationTicks / 2), right = clip.durationTicks - left, asset = context.assets[clip.assetId], rate = asset?.sampleRate;
  if (left < clip.fadeIn.durationTicks || right < clip.fadeOut.durationTicks || asset?.kind !== 'audio' || asset.mimeType !== 'audio/wav'
    || !rate || !Number.isFinite(rate) || rate < 8000 || rate > 192000
    || (asset.durationSamples !== undefined && (!Number.isSafeInteger(asset.durationSamples) || clip.sourceStartSample + clip.sourceDurationSamples > asset.durationSamples))) return false;
  if (context.tempoOrder.length !== Object.keys(context.tempoEvents).length || new Set(context.tempoOrder).size !== context.tempoOrder.length
    || context.tempoOrder.some(id => !Object.hasOwn(context.tempoEvents, id)) || Object.values(context.tempoEvents).some(row => !Number.isSafeInteger(row.tick))) return false;
  const startFrame = ticksToSamples(context, clip.startTick), cutFrame = ticksToSamples(context, clip.startTick + left);
  if (!Number.isSafeInteger(startFrame) || !Number.isSafeInteger(cutFrame)) return false;
  const { sourceFramesConsumed } = humanVariantAudioClipMidpointSplitSourcePreview(context, clip);
  if (!Number.isSafeInteger(sourceFramesConsumed) || sourceFramesConsumed <= 0 || sourceFramesConsumed >= clip.sourceDurationSamples) return false;
  const binding = clip.takeLaneId, memberships = Object.values(context.takeLanes).filter(row => row.clipIds.includes(clip.id));
  if (binding === undefined) return memberships.length === 0;
  const lane = context.takeLanes[binding];
  return Boolean(lane && lane.trackId === track.id && memberships.length === 1 && memberships[0].id === binding && lane.clipIds.filter(id => id === clip.id).length === 1);
}

/** MIDI-only midpoint split uses complete recorded track/clip/take/comp originals. */
export const HumanVariantMidiClipMidpointSplitContextSchema = HumanVariantClipTakeLaneAssignmentContextSchema;
export type HumanVariantMidiClipMidpointSplitContext = z.infer<typeof HumanVariantMidiClipMidpointSplitContextSchema>;
export const HumanVariantMidiClipMidpointSplitOriginalSchema = AIMuseProjectSchema.shape.clips.valueType.options[1];
export type HumanVariantMidiClipMidpointSplitOriginal = z.infer<typeof HumanVariantMidiClipMidpointSplitOriginalSchema>;
export const buildHumanVariantMidiClipMidpointSplitContext = buildHumanVariantClipTakeLaneAssignmentContext;
// A captured order must be a complete permutation of its own map. The
// controller-only path below deliberately makes no claim about notes.
function ordered(values: Record<string, { id: string }>, order: string[]) {
  return Object.entries(values).every(([id, row]) => row.id === id)
    && order.length === Object.keys(values).length && new Set(order).size === order.length && order.every(id => Object.hasOwn(values, id));
}

function completeMidiOrder(clip: Pick<HumanVariantMidiClipMidpointSplitOriginal,
  'notes' | 'noteOrder' | 'controls' | 'controlOrder' | 'pitchBends' | 'pitchBendOrder'>) {
  return ordered(clip.notes, clip.noteOrder) && ordered(clip.controls, clip.controlOrder)
    && ordered(clip.pitchBends, clip.pitchBendOrder);
}

export function isHumanVariantMidiClipMidpointSplitEligible(context: HumanVariantMidiClipMidpointSplitContext, track: HumanVariantSendEndpoint, clip: HumanVariantMidiClipMidpointSplitOriginal): boolean {
  if ((track.kind !== 'midi' && track.kind !== 'instrument') || clip.kind !== 'midi' || clip.trackId !== track.id
    || JSON.stringify(context.tracks[track.id]) !== JSON.stringify(track) || JSON.stringify(context.clips[clip.id]) !== JSON.stringify(clip)
    || track.clipIds.filter(id => id === clip.id).length !== 1 || clip.loopEnabled || clip.durationTicks < 2
    || !Number.isSafeInteger(clip.startTick) || !Number.isSafeInteger(clip.durationTicks) || !Number.isSafeInteger(clip.startTick + clip.durationTicks)
    || clip.name.length + ' (right)'.length > 200) return false;
  const left = Math.floor(clip.durationTicks / 2), right = clip.durationTicks - left;
  if (left < clip.fadeIn.durationTicks || right < clip.fadeOut.durationTicks) return false;
  if (!completeMidiOrder(clip)) return false;
  if (Object.values(clip.notes).some(row => !Number.isSafeInteger(row.startTick) || !Number.isSafeInteger(row.durationTicks) || !Number.isSafeInteger(row.startTick + row.durationTicks))
    || Object.values(clip.controls).some(row => !Number.isSafeInteger(row.tick)) || Object.values(clip.pitchBends).some(row => !Number.isSafeInteger(row.tick))) return false;
  const binding = clip.takeLaneId, memberships = Object.values(context.takeLanes).filter(row => row.clipIds.includes(clip.id));
  if (binding === undefined) return memberships.length === 0;
  const lane = context.takeLanes[binding];
  return track.kind === 'instrument' && Boolean(lane && lane.trackId === track.id && memberships.length === 1 && memberships[0].id === binding && lane.clipIds.filter(id => id === clip.id).length === 1);
}

/** Same-clip event duplication captures complete recorded originals; external clipboard data is outside this action. */
export const HumanVariantMidiEventPhraseDuplicationContextSchema = HumanVariantMidiClipMidpointSplitContextSchema;
export type HumanVariantMidiEventPhraseDuplicationContext = z.infer<typeof HumanVariantMidiEventPhraseDuplicationContextSchema>;
export const HumanVariantMidiEventPhraseDuplicationOriginalSchema = HumanVariantMidiClipMidpointSplitOriginalSchema;
export type HumanVariantMidiEventPhraseDuplicationOriginal = z.infer<typeof HumanVariantMidiEventPhraseDuplicationOriginalSchema>;
export const buildHumanVariantMidiEventPhraseDuplicationContext = buildHumanVariantMidiClipMidpointSplitContext;
export const HumanVariantMidiEventPhraseDuplicationKindSchema = z.enum(['control', 'bend']);
export type HumanVariantMidiEventPhraseDuplicationKind = z.infer<typeof HumanVariantMidiEventPhraseDuplicationKindSchema>;
export const HumanVariantMidiEventPhraseDuplicationEventIdsSchema = z.array(Id).min(1).max(512).refine(ids => new Set(ids).size === ids.length, 'Choose unique recorded MIDI events.');
export const HumanVariantMidiEventPhraseDuplicationDestinationSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
/** Recorded order, including equal-tick precedence, is authoritative rather than caller selection order. */
export function humanVariantMidiEventPhraseDuplicationEvents(clip: HumanVariantMidiEventPhraseDuplicationOriginal, eventKind: HumanVariantMidiEventPhraseDuplicationKind, eventIds: string[]) {
  if (!HumanVariantMidiEventPhraseDuplicationKindSchema.safeParse(eventKind).success || !HumanVariantMidiEventPhraseDuplicationEventIdsSchema.safeParse(eventIds).success) throw new Error('Choose an explicit recorded MIDI event kind and one to 512 unique event IDs.');
  const order = eventKind === 'control' ? clip.controlOrder : clip.pitchBendOrder, values = eventKind === 'control' ? clip.controls : clip.pitchBends, chosen = new Set(eventIds);
  if (order.length !== Object.keys(values).length || new Set(order).size !== order.length || !order.every(id => Object.hasOwn(values, id)) || Object.entries(values).some(([id, row]) => row.id !== id)
    || eventIds.some(id => !Object.hasOwn(values, id))) throw new Error('Recorded MIDI event order and originals must be complete.');
  const selected = order.filter(id => chosen.has(id)).map(id => values[id]);
  if (selected.length !== eventIds.length || selected.some(event => !Number.isSafeInteger(event.tick) || event.tick < 0)) throw new Error('Recorded MIDI event timing must stay within exact bounds.');
  return selected;
}
export function isHumanVariantMidiEventPhraseDuplicationEligible(context: HumanVariantMidiEventPhraseDuplicationContext, track: HumanVariantSendEndpoint, clip: HumanVariantMidiEventPhraseDuplicationOriginal, eventKind: HumanVariantMidiEventPhraseDuplicationKind, eventIds: string[]): boolean {
  if (!HumanVariantMidiEventPhraseDuplicationKindSchema.safeParse(eventKind).success || !HumanVariantMidiEventPhraseDuplicationEventIdsSchema.safeParse(eventIds).success
    || (track.kind !== 'midi' && track.kind !== 'instrument') || clip.kind !== 'midi' || clip.trackId !== track.id
    || JSON.stringify(context.tracks[track.id]) !== JSON.stringify(track) || JSON.stringify(context.clips[clip.id]) !== JSON.stringify(clip) || track.clipIds.filter(id => id === clip.id).length !== 1
    || !Number.isSafeInteger(clip.startTick) || !Number.isSafeInteger(clip.durationTicks) || !Number.isSafeInteger(clip.startTick + clip.durationTicks)
    || !Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + eventIds.length) || (eventKind === 'control' ? clip.controlOrder : clip.pitchBendOrder).length + eventIds.length > 1_000_000) return false;
  if (!completeMidiOrder(clip)) return false;
  try { humanVariantMidiEventPhraseDuplicationEvents(clip, eventKind, eventIds); } catch { return false; }
  if (Object.values(clip.notes).some(row => !Number.isSafeInteger(row.startTick) || !Number.isSafeInteger(row.durationTicks) || !Number.isSafeInteger(row.startTick + row.durationTicks))
    || Object.values(clip.controls).some(row => !Number.isSafeInteger(row.tick)) || Object.values(clip.pitchBends).some(row => !Number.isSafeInteger(row.tick))) return false;
  const binding = clip.takeLaneId, memberships = Object.values(context.takeLanes).filter(row => row.clipIds.includes(clip.id));
  if (binding === undefined) return memberships.length === 0;
  const lane = context.takeLanes[binding];
  return track.kind === 'instrument' && Boolean(lane && lane.trackId === track.id && memberships.length === 1 && memberships[0].id === binding && lane.clipIds.filter(id => id === clip.id).length === 1);
}
export function isHumanVariantMidiEventPhraseDuplicationDestinationValid(clip: HumanVariantMidiEventPhraseDuplicationOriginal, eventKind: HumanVariantMidiEventPhraseDuplicationKind, eventIds: string[], destinationTick: number): boolean {
  if (!HumanVariantMidiEventPhraseDuplicationDestinationSchema.safeParse(destinationTick).success) return false;
  try {
    const events = humanVariantMidiEventPhraseDuplicationEvents(clip, eventKind, eventIds), first = Math.min(...events.map(event => event.tick)), last = Math.max(...events.map(event => event.tick));
    return Number.isSafeInteger(destinationTick + (last - first));
  } catch { return false; }
}
/** Musical proposal values only; fresh event identities and attribution are assigned by Main. */
export function humanVariantMidiEventPhraseDuplicationPreview(clip: HumanVariantMidiEventPhraseDuplicationOriginal, eventKind: HumanVariantMidiEventPhraseDuplicationKind, eventIds: string[], destinationTick: number) {
  if (!isHumanVariantMidiEventPhraseDuplicationDestinationValid(clip, eventKind, eventIds, destinationTick)) throw new Error('Choose recorded MIDI events and a whole destination within exact phrase timing bounds.');
  const events = humanVariantMidiEventPhraseDuplicationEvents(clip, eventKind, eventIds), sourceStartTick = Math.min(...events.map(event => event.tick)), sourceLastTick = Math.max(...events.map(event => event.tick));
  const phrase = validateMidiEventClipboard({ format: 'aimuse-midi-events', version: 1, ppq: 960, kind: eventKind,
    events: events.map(event => ({ tick: event.tick - sourceStartTick, value: event.value, channel: event.channel, ...(eventKind === 'control' ? { controller: clip.controls[event.id].controller } : {}) })) });
  const scope = { clipId: clip.id, sourceEventIds: events.map(event => event.id), sourceStartTick, sourceLastTick, phraseSpanTicks: sourceLastTick - sourceStartTick, destinationTick, destinationLastTick: destinationTick + (sourceLastTick - sourceStartTick) };
  return phrase.kind === 'control' ? { ...scope, eventKind: 'control' as const, proposedEvents: phrase.events.map(event => ({ ...event, tick: destinationTick + event.tick })) }
    : { ...scope, eventKind: 'bend' as const, proposedEvents: phrase.events.map(event => ({ ...event, tick: destinationTick + event.tick })) };
}

/** Transform captured recorded events in place; clipboard values and caller operations are outside this action. */
export const HumanVariantMidiEventPhraseTransformContextSchema = HumanVariantMidiEventPhraseDuplicationContextSchema;
export type HumanVariantMidiEventPhraseTransformContext = z.infer<typeof HumanVariantMidiEventPhraseTransformContextSchema>;
export const HumanVariantMidiEventPhraseTransformOriginalSchema = HumanVariantMidiEventPhraseDuplicationOriginalSchema;
export type HumanVariantMidiEventPhraseTransformOriginal = z.infer<typeof HumanVariantMidiEventPhraseTransformOriginalSchema>;
export const HumanVariantMidiEventPhraseTransformKindSchema = HumanVariantMidiEventPhraseDuplicationKindSchema;
export type HumanVariantMidiEventPhraseTransformKind = z.infer<typeof HumanVariantMidiEventPhraseTransformKindSchema>;
export const HumanVariantMidiEventPhraseTransformEventIdsSchema = HumanVariantMidiEventPhraseDuplicationEventIdsSchema;
export const humanVariantMidiEventPhraseTransformEvents = humanVariantMidiEventPhraseDuplicationEvents;
export const buildHumanVariantMidiEventPhraseTransformContext = buildHumanVariantMidiEventPhraseDuplicationContext;
export const HumanVariantMidiEventPhraseTransformSettingsSchema = z.object({
  startTick: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  timeScale: z.number().finite().positive(), valueScale: z.number().finite(), valueCenter: z.number().finite(),
}).strict();
export type HumanVariantMidiEventPhraseTransformSettings = z.infer<typeof HumanVariantMidiEventPhraseTransformSettingsSchema>;
export function isHumanVariantMidiEventPhraseTransformEligible(context: HumanVariantMidiEventPhraseTransformContext, track: HumanVariantSendEndpoint, clip: HumanVariantMidiEventPhraseTransformOriginal, eventKind: HumanVariantMidiEventPhraseTransformKind, eventIds: string[]): boolean {
  if (!HumanVariantMidiEventPhraseTransformKindSchema.safeParse(eventKind).success || !HumanVariantMidiEventPhraseTransformEventIdsSchema.safeParse(eventIds).success
    || (track.kind !== 'midi' && track.kind !== 'instrument') || clip.kind !== 'midi' || clip.trackId !== track.id
    || JSON.stringify(context.tracks[track.id]) !== JSON.stringify(track) || JSON.stringify(context.clips[clip.id]) !== JSON.stringify(clip) || track.clipIds.filter(id => id === clip.id).length !== 1
    || !Number.isSafeInteger(clip.startTick) || !Number.isSafeInteger(clip.durationTicks) || !Number.isSafeInteger(clip.startTick + clip.durationTicks) || !Number.isSafeInteger(clip.revision)) return false;
  if (!completeMidiOrder(clip)) return false;
  try { humanVariantMidiEventPhraseTransformEvents(clip, eventKind, eventIds); } catch { return false; }
  if (Object.values(clip.notes).some(row => !Number.isSafeInteger(row.startTick) || !Number.isSafeInteger(row.durationTicks) || !Number.isSafeInteger(row.startTick + row.durationTicks))
    || Object.values(clip.controls).some(row => !Number.isSafeInteger(row.tick)) || Object.values(clip.pitchBends).some(row => !Number.isSafeInteger(row.tick))) return false;
  const binding = clip.takeLaneId, memberships = Object.values(context.takeLanes).filter(row => row.clipIds.includes(clip.id));
  if (binding === undefined) return memberships.length === 0;
  const lane = context.takeLanes[binding];
  return track.kind === 'instrument' && Boolean(lane && lane.trackId === track.id && memberships.length === 1 && memberships[0].id === binding && lane.clipIds.filter(id => id === clip.id).length === 1);
}
/** Musical values associated with existing source identities; unchanged metadata remains in the complete originals. */
export function humanVariantMidiEventPhraseTransformPreview(clip: HumanVariantMidiEventPhraseTransformOriginal, eventKind: HumanVariantMidiEventPhraseTransformKind, eventIds: string[], settings: HumanVariantMidiEventPhraseTransformSettings) {
  const parsed = HumanVariantMidiEventPhraseTransformSettingsSchema.parse(settings), events = humanVariantMidiEventPhraseTransformEvents(clip, eventKind, eventIds);
  const sourceStartTick = Math.min(...events.map(event => event.tick)), sourceLastTick = Math.max(...events.map(event => event.tick)), min = eventKind === 'control' ? 0 : -1, centerMax = eventKind === 'control' ? 127 : 1;
  if (parsed.valueCenter < min || parsed.valueCenter > centerMax) throw new Error('Choose a value center within the recorded event kind range.');
  const origin = eventKind === 'control' ? parsed.valueCenter / 127 : parsed.valueCenter, changedEventIds: string[] = [];
  const proposedEvents = events.map(event => {
    const distance = (event.tick - sourceStartTick) * parsed.timeScale;
    if (!Number.isFinite(distance) || distance > Number.MAX_SAFE_INTEGER || Math.round(distance) > Number.MAX_SAFE_INTEGER - parsed.startTick) throw new Error('Transformed timing exceeds exact tick bounds.');
    const tick = parsed.startTick + Math.round(distance), value = parsed.valueScale === 1 ? event.value : origin + (event.value - origin) * parsed.valueScale;
    if (!Number.isFinite(value) || value < min || value > 1) throw new Error('Transformed values must stay within the recorded event kind bounds.');
    if (tick !== event.tick || value !== event.value) {
      if (!Number.isSafeInteger(event.revision) || !Number.isSafeInteger(event.revision + 1)) throw new Error('Transformed event revisions exceed exact bounds.');
      changedEventIds.push(event.id);
    }
    return { sourceEventId: event.id, tick, value, channel: event.channel, ...(eventKind === 'control' ? { controller: clip.controls[event.id].controller } : {}) };
  });
  if (!Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + changedEventIds.length)) throw new Error('Transformed clip revisions exceed exact bounds.');
  return { clipId: clip.id, eventKind, sourceEventIds: events.map(event => event.id), sourceStartTick, sourceLastTick, settings: { ...parsed }, destinationLastTick: Math.max(...proposedEvents.map(event => event.tick)), proposedEvents, changedEventIds, changedCount: changedEventIds.length };
}

/** Same-clip note duplication captures complete source originals; clipboard data is outside this action. */
export const HumanVariantMidiNotePhraseDuplicationContextSchema = HumanVariantMidiClipMidpointSplitContextSchema;
export type HumanVariantMidiNotePhraseDuplicationContext = z.infer<typeof HumanVariantMidiNotePhraseDuplicationContextSchema>;
export const HumanVariantMidiNotePhraseDuplicationOriginalSchema = HumanVariantMidiClipMidpointSplitOriginalSchema;
export type HumanVariantMidiNotePhraseDuplicationOriginal = z.infer<typeof HumanVariantMidiNotePhraseDuplicationOriginalSchema>;
export const buildHumanVariantMidiNotePhraseDuplicationContext = buildHumanVariantMidiClipMidpointSplitContext;
export const HumanVariantMidiNotePhraseDuplicationNoteIdsSchema = z.array(Id).min(1).max(512).refine(ids => new Set(ids).size === ids.length, 'Choose unique recorded MIDI notes.');
export const HumanVariantMidiNotePhraseDuplicationDestinationSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export function isHumanVariantMidiNotePhraseDuplicationEligible(context: HumanVariantMidiNotePhraseDuplicationContext, track: HumanVariantSendEndpoint, clip: HumanVariantMidiNotePhraseDuplicationOriginal, noteIds: string[]): boolean {
  if (!HumanVariantMidiNotePhraseDuplicationNoteIdsSchema.safeParse(noteIds).success || (track.kind !== 'midi' && track.kind !== 'instrument') || clip.kind !== 'midi' || clip.trackId !== track.id
    || JSON.stringify(context.tracks[track.id]) !== JSON.stringify(track) || JSON.stringify(context.clips[clip.id]) !== JSON.stringify(clip) || track.clipIds.filter(id => id === clip.id).length !== 1
    || !Number.isSafeInteger(clip.startTick) || !Number.isSafeInteger(clip.durationTicks) || !Number.isSafeInteger(clip.startTick + clip.durationTicks)
    || !Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + noteIds.length) || clip.noteOrder.length + noteIds.length > 1_000_000) return false;
  if (!completeMidiOrder(clip)
    || noteIds.some(id => !Object.hasOwn(clip.notes, id))) return false;
  if (Object.values(clip.notes).some(row => !Number.isSafeInteger(row.startTick) || !Number.isSafeInteger(row.durationTicks) || !Number.isSafeInteger(row.startTick + row.durationTicks))
    || Object.values(clip.controls).some(row => !Number.isSafeInteger(row.tick)) || Object.values(clip.pitchBends).some(row => !Number.isSafeInteger(row.tick))) return false;
  const binding = clip.takeLaneId, memberships = Object.values(context.takeLanes).filter(row => row.clipIds.includes(clip.id));
  if (binding === undefined) return memberships.length === 0;
  const lane = context.takeLanes[binding];
  return track.kind === 'instrument' && Boolean(lane && lane.trackId === track.id && memberships.length === 1 && memberships[0].id === binding && lane.clipIds.filter(id => id === clip.id).length === 1);
}
export function isHumanVariantMidiNotePhraseDuplicationDestinationValid(clip: HumanVariantMidiNotePhraseDuplicationOriginal, noteIds: string[], destinationTick: number): boolean {
  if (!HumanVariantMidiNotePhraseDuplicationDestinationSchema.safeParse(destinationTick).success || !HumanVariantMidiNotePhraseDuplicationNoteIdsSchema.safeParse(noteIds).success
    || noteIds.some(id => !Object.hasOwn(clip.notes, id))) return false;
  const notes = noteIds.map(id => clip.notes[id]);
  if (notes.some(note => !Number.isSafeInteger(note.startTick) || note.startTick < 0 || !Number.isSafeInteger(note.durationTicks) || note.durationTicks < 1 || !Number.isSafeInteger(note.startTick + note.durationTicks))) return false;
  const start = Math.min(...notes.map(note => note.startTick)), end = Math.max(...notes.map(note => note.startTick + note.durationTicks));
  return Number.isSafeInteger(destinationTick + (end - start));
}
/** Musical proposal values only; fresh note identities and attribution are assigned by Main. */
export function humanVariantMidiNotePhraseDuplicationPreview(clip: HumanVariantMidiNotePhraseDuplicationOriginal, noteIds: string[], destinationTick: number) {
  if (!isHumanVariantMidiNotePhraseDuplicationDestinationValid(clip, noteIds, destinationTick)) throw new Error('Choose recorded MIDI notes and a whole destination within exact phrase timing bounds.');
  const notes = noteIds.map(id => clip.notes[id]), sourceStartTick = Math.min(...notes.map(note => note.startTick)), sourceEndTick = Math.max(...notes.map(note => note.startTick + note.durationTicks));
  return { clipId: clip.id, sourceNoteIds: [...noteIds], sourceStartTick, sourceEndTick, destinationTick, destinationEndTick: destinationTick + (sourceEndTick - sourceStartTick),
    proposedNotes: notes.map(note => ({ ...musicalNoteValues(note), startTick: destinationTick + (note.startTick - sourceStartTick) })) };
}

/** Quantize recorded note starts through the canonical Main semantic action; complete originals stay separate. */
export const HumanVariantMidiNoteQuantizationContextSchema = HumanVariantMidiNotePhraseDuplicationContextSchema;
export type HumanVariantMidiNoteQuantizationContext = z.infer<typeof HumanVariantMidiNoteQuantizationContextSchema>;
export const HumanVariantMidiNoteQuantizationOriginalSchema = HumanVariantMidiNotePhraseDuplicationOriginalSchema;
export type HumanVariantMidiNoteQuantizationOriginal = z.infer<typeof HumanVariantMidiNoteQuantizationOriginalSchema>;
export const buildHumanVariantMidiNoteQuantizationContext = buildHumanVariantMidiNotePhraseDuplicationContext;
export const HumanVariantMidiNoteQuantizationNoteIdsSchema = HumanVariantMidiNotePhraseDuplicationNoteIdsSchema;
export const HumanVariantMidiNoteQuantizationSettingsSchema = z.object({
  gridTicks: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  strength: z.number().finite().min(0).max(1),
}).strict();
export type HumanVariantMidiNoteQuantizationSettings = z.infer<typeof HumanVariantMidiNoteQuantizationSettingsSchema>;
export function isHumanVariantMidiNoteQuantizationEligible(context: HumanVariantMidiNoteQuantizationContext, track: HumanVariantSendEndpoint, clip: HumanVariantMidiNoteQuantizationOriginal, noteIds: string[]): boolean {
  if (!HumanVariantMidiNoteQuantizationNoteIdsSchema.safeParse(noteIds).success || (track.kind !== 'midi' && track.kind !== 'instrument') || clip.kind !== 'midi' || clip.trackId !== track.id
    || !Object.hasOwn(context.tracks, track.id) || !Object.hasOwn(context.clips, clip.id) || JSON.stringify(context.tracks[track.id]) !== JSON.stringify(track) || JSON.stringify(context.clips[clip.id]) !== JSON.stringify(clip) || track.clipIds.filter(id => id === clip.id).length !== 1
    || !Number.isSafeInteger(clip.startTick) || clip.startTick < 0 || !Number.isSafeInteger(clip.durationTicks) || clip.durationTicks < 1 || !Number.isSafeInteger(clip.startTick + clip.durationTicks)
    || !Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + 1)) return false;
  if (!completeMidiOrder(clip)
    || noteIds.some(id => !Object.hasOwn(clip.notes, id) || !Number.isSafeInteger(clip.notes[id].revision) || !Number.isSafeInteger(clip.notes[id].revision + 1))) return false;
  if (Object.values(clip.notes).some(row => !Number.isSafeInteger(row.startTick) || row.startTick < 0 || !Number.isSafeInteger(row.durationTicks) || row.durationTicks < 1 || !Number.isSafeInteger(row.startTick + row.durationTicks))
    || Object.values(clip.controls).some(row => !Number.isSafeInteger(row.tick) || row.tick < 0) || Object.values(clip.pitchBends).some(row => !Number.isSafeInteger(row.tick) || row.tick < 0)) return false;
  const binding = clip.takeLaneId, memberships = Object.values(context.takeLanes).filter(row => row.clipIds.includes(clip.id));
  if (binding === undefined) return memberships.length === 0;
  const lane = context.takeLanes[binding];
  return track.kind === 'instrument' && Object.hasOwn(context.takeLanes, binding) && Boolean(lane && lane.trackId === track.id && memberships.length === 1 && memberships[0].id === binding && lane.clipIds.filter(id => id === clip.id).length === 1);
}
/** Match Main/Core rounding exactly. Every selected note is touched by the canonical operation, including unchanged starts. */
export function humanVariantMidiNoteQuantizationPreview(clip: HumanVariantMidiNoteQuantizationOriginal, noteIds: string[], settings: HumanVariantMidiNoteQuantizationSettings) {
  const parsed = HumanVariantMidiNoteQuantizationSettingsSchema.parse(settings), ids = HumanVariantMidiNoteQuantizationNoteIdsSchema.parse(noteIds);
  if (!Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + 1) || ids.some(id => !Object.hasOwn(clip.notes, id))) throw new Error('Choose recorded notes with safe canonical clip revisions.');
  const notes = ids.map(id => clip.notes[id]), changedNoteIds: string[] = [];
  const proposedNotes = notes.map((note, index) => {
    if (note.id !== ids[index] || !Number.isSafeInteger(note.startTick) || note.startTick < 0 || !Number.isSafeInteger(note.durationTicks) || note.durationTicks < 1 || !Number.isSafeInteger(note.startTick + note.durationTicks)
      || !Number.isSafeInteger(note.revision) || !Number.isSafeInteger(note.revision + 1)) throw new Error('Selected note timing and canonical metadata revisions must remain exact.');
    const startTick = Math.max(0, Math.round(note.startTick + (Math.round(note.startTick / parsed.gridTicks) * parsed.gridTicks - note.startTick) * parsed.strength));
    if (!Number.isSafeInteger(startTick) || !Number.isSafeInteger(startTick + note.durationTicks)) throw new Error('Quantized note timing exceeds exact tick bounds.');
    if (startTick !== note.startTick) changedNoteIds.push(note.id);
    return { sourceNoteId: note.id, ...musicalNoteValues(note), startTick };
  });
  return { clipId: clip.id, sourceNoteIds: [...ids], sourceStartTick: Math.min(...notes.map(note => note.startTick)), sourceEndTick: Math.max(...notes.map(note => note.startTick + note.durationTicks)),
    settings: { ...parsed }, proposedStartTick: Math.min(...proposedNotes.map(note => note.startTick)), proposedEndTick: Math.max(...proposedNotes.map(note => note.startTick + note.durationTicks)),
    proposedNotes, changedNoteIds, changedCount: changedNoteIds.length, canonicalTouchedNoteCount: ids.length };
}


/** Groove reuses the complete recorded MIDI source context and carries the branch revision budget. */
export const HumanVariantMidiGrooveContextSchema = HumanVariantMidiNoteQuantizationContextSchema.safeExtend({ revision: Revision });
export type HumanVariantMidiGrooveContext = z.infer<typeof HumanVariantMidiGrooveContextSchema>;
export const HumanVariantMidiGrooveOriginalSchema = HumanVariantMidiNoteQuantizationOriginalSchema;
export type HumanVariantMidiGrooveOriginal = z.infer<typeof HumanVariantMidiGrooveOriginalSchema>;
export function buildHumanVariantMidiGrooveContext(project: AIMuseProject): HumanVariantMidiGrooveContext | undefined {
  const source = buildHumanVariantMidiNoteQuantizationContext(project);
  const parsed = source && HumanVariantMidiGrooveContextSchema.safeParse({ ...source, revision: project.revision });
  return parsed?.success ? structuredClone(parsed.data) : undefined;
}
export const HumanVariantMidiGrooveScopeSchema = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('selected'), noteIds: MidiGrooveInputSchema.shape.noteIds.unwrap() }).strict(),
  z.object({ scope: z.literal('all') }).strict(),
]);
export type HumanVariantMidiGrooveScope = z.infer<typeof HumanVariantMidiGrooveScopeSchema>;
export const HumanVariantMidiGrooveSettingsSchema = z.object({
  gridTicks: MidiGrooveInputSchema.shape.gridTicks,
  grooveOffsetsTicks: MidiGrooveInputSchema.shape.grooveOffsetsTicks,
  strength: MidiGrooveInputSchema.shape.strength,
}).strict().refine(value => MidiGrooveInputSchema.safeParse({ ...value, scope: 'all' }).success, 'Author a safe complete Groove cycle.');
export type HumanVariantMidiGrooveSettings = z.infer<typeof HumanVariantMidiGrooveSettingsSchema>;
export function isHumanVariantMidiGrooveEligible(context: HumanVariantMidiGrooveContext, track: HumanVariantSendEndpoint, clip: HumanVariantMidiGrooveOriginal, scope: HumanVariantMidiGrooveScope): boolean {
  const selection = HumanVariantMidiGrooveScopeSchema.safeParse(scope);
  if (!selection.success || !Object.hasOwn(context.tracks, track.id) || !Object.hasOwn(context.clips, clip.id)
    || (track.kind !== 'midi' && track.kind !== 'instrument') || clip.kind !== 'midi' || clip.trackId !== track.id
    || JSON.stringify(context.tracks[track.id]) !== JSON.stringify(track) || JSON.stringify(context.clips[clip.id]) !== JSON.stringify(clip)
    || track.clipIds.filter(id => id === clip.id).length !== 1 || !Number.isSafeInteger(context.revision)
    || !Number.isSafeInteger(clip.startTick) || clip.startTick < 0 || !Number.isSafeInteger(clip.durationTicks) || clip.durationTicks < 1 || !Number.isSafeInteger(clip.startTick + clip.durationTicks)) return false;
  if (!ordered(clip.controls, clip.controlOrder) || !ordered(clip.pitchBends, clip.pitchBendOrder)
    || Object.values(clip.notes).some(note => !Number.isSafeInteger(note.startTick) || note.startTick < 0 || !Number.isSafeInteger(note.durationTicks) || note.durationTicks < 1 || !Number.isSafeInteger(note.startTick + note.durationTicks))
    || Object.values(clip.controls).some(row => !Number.isSafeInteger(row.tick) || row.tick < 0) || Object.values(clip.pitchBends).some(row => !Number.isSafeInteger(row.tick) || row.tick < 0)) return false;
  // An internal zero-effect validation plan checks source binding only; no authored settings are stored.
  try { previewMidiGroove(clip, { ...selection.data, gridTicks: 1, grooveOffsetsTicks: [0, 0], strength: 0 }); } catch { return false; }
  const binding = clip.takeLaneId, memberships = Object.values(context.takeLanes).filter(row => row.clipIds.includes(clip.id));
  if (binding === undefined) return memberships.length === 0;
  const lane = Object.hasOwn(context.takeLanes, binding) ? context.takeLanes[binding] : undefined;
  return track.kind === 'instrument' && Boolean(lane && lane.trackId === track.id && memberships.length === 1 && memberships[0].id === binding && lane.clipIds.filter(id => id === clip.id).length === 1);
}
/** The exact canonical browser-safe helper supplies phase, linked rows and changed-only revision costs. */
export const humanVariantMidiGroovePreview = previewMidiGroove;

/** Transpose explicit recorded notes through Main's clamped canonical semantic action. */
export const HumanVariantMidiNoteTranspositionContextSchema = HumanVariantMidiNoteQuantizationContextSchema;
export type HumanVariantMidiNoteTranspositionContext = z.infer<typeof HumanVariantMidiNoteTranspositionContextSchema>;
export const HumanVariantMidiNoteTranspositionOriginalSchema = HumanVariantMidiNoteQuantizationOriginalSchema;
export type HumanVariantMidiNoteTranspositionOriginal = z.infer<typeof HumanVariantMidiNoteTranspositionOriginalSchema>;
export const buildHumanVariantMidiNoteTranspositionContext = buildHumanVariantMidiNoteQuantizationContext;
export const HumanVariantMidiNoteTranspositionNoteIdsSchema = HumanVariantMidiNoteQuantizationNoteIdsSchema;
export const isHumanVariantMidiNoteTranspositionEligible = isHumanVariantMidiNoteQuantizationEligible;
export const HumanVariantMidiNoteTranspositionSemitonesSchema = z.number().int().min(-127).max(127);
/** Existing identities link musical values; every selected note receives canonical metadata when saved. */
export function humanVariantMidiNoteTranspositionPreview(clip: HumanVariantMidiNoteTranspositionOriginal, noteIds: string[], semitones: number) {
  const amount = HumanVariantMidiNoteTranspositionSemitonesSchema.parse(semitones), ids = HumanVariantMidiNoteTranspositionNoteIdsSchema.parse(noteIds), changedNoteIds: string[] = [];
  if (!Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + 1) || ids.some(id => !Object.hasOwn(clip.notes, id))) throw new Error('Choose recorded notes with safe canonical clip revisions.');
  const proposedNotes = ids.map(id => {
    const note = clip.notes[id];
    if (note.id !== id || !Number.isSafeInteger(note.startTick) || note.startTick < 0 || !Number.isSafeInteger(note.durationTicks) || note.durationTicks < 1 || !Number.isSafeInteger(note.startTick + note.durationTicks)
      || !Number.isSafeInteger(note.revision) || !Number.isSafeInteger(note.revision + 1) || !Number.isInteger(note.pitch) || note.pitch < 0 || note.pitch > 127) throw new Error('Selected note originals and canonical metadata revisions must remain valid and exact.');
    const pitch = Math.max(0, Math.min(127, note.pitch + amount));
    if (pitch !== note.pitch) changedNoteIds.push(note.id);
    return { sourceNoteId: note.id, ...musicalNoteValues(note), pitch };
  });
  return { clipId: clip.id, sourceNoteIds: [...ids], semitones: amount, proposedNotes, changedNoteIds, changedCount: changedNoteIds.length, canonicalTouchedNoteCount: ids.length };
}


/** Seeded timing and velocity humanization matches Main's canonical semantic action. */
export const HumanVariantMidiNoteHumanizationContextSchema = HumanVariantMidiNoteQuantizationContextSchema;
export type HumanVariantMidiNoteHumanizationContext = z.infer<typeof HumanVariantMidiNoteHumanizationContextSchema>;
export const HumanVariantMidiNoteHumanizationOriginalSchema = HumanVariantMidiNoteQuantizationOriginalSchema;
export type HumanVariantMidiNoteHumanizationOriginal = z.infer<typeof HumanVariantMidiNoteHumanizationOriginalSchema>;
export const buildHumanVariantMidiNoteHumanizationContext = buildHumanVariantMidiNoteQuantizationContext;
export const HumanVariantMidiNoteHumanizationNoteIdsSchema = HumanVariantMidiNoteQuantizationNoteIdsSchema;
export const isHumanVariantMidiNoteHumanizationEligible = isHumanVariantMidiNoteQuantizationEligible;
export const HumanVariantMidiNoteHumanizationSettingsSchema = z.object({
  seed: z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),
  timingTicks: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  velocityAmount: z.number().finite().min(0).max(1),
}).strict();
export type HumanVariantMidiNoteHumanizationSettings = z.infer<typeof HumanVariantMidiNoteHumanizationSettingsSchema>;

/** SHA-256 first word for Core's seeded musical offsets; synchronous and browser-safe.
 * Constants/computation: https://nvlpubs.nist.gov/nistpubs/FIPS/NIST.FIPS.180-4.pdf sections4.2.2/5/6.2.
 */
function midiNoteHumanizationUnit(seed: number, key: string): number {
  const bytes = new TextEncoder().encode(`${seed}:${key}`), padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
  padded.set(bytes); padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer), bitLength = bytes.length * 8;
  view.setUint32(padded.length - 8, Math.floor(bitLength / 0x100000000), false); view.setUint32(padded.length - 4, bitLength >>> 0, false);
  const hash = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19], words = new Uint32Array(64);
  const constants = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const rotate = (value: number, count: number) => value >>> count | value << (32 - count);
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let index = 0; index < 16; index++) words[index] = view.getUint32(offset + index * 4, false);
    for (let index = 16; index < 64; index++) {
      const x = words[index - 15], y = words[index - 2], s0 = rotate(x, 7) ^ rotate(x, 18) ^ x >>> 3, s1 = rotate(y, 17) ^ rotate(y, 19) ^ y >>> 10;
      words[index] = (words[index - 16] + s0 + words[index - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = hash;
    for (let index = 0; index < 64; index++) {
      const sum1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25), choice = e & f ^ ~e & g, t1 = (h + sum1 + choice + constants[index] + words[index]) >>> 0;
      const sum0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22), majority = a & b ^ a & c ^ b & c, t2 = (sum0 + majority) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    for (const [index, value] of [a, b, c, d, e, f, g, h].entries()) hash[index] = (hash[index] + value) >>> 0;
  }
  const first = hash[0], littleEndian = (first >>> 24 | first >>> 8 & 0xff00 | first << 8 & 0xff0000 | first << 24) >>> 0;
  return littleEndian / 0xffffffff;
}

/** Same seed/note IDs yield the same offsets; applying again accumulates the pattern. All selected metadata is touched when saved. */
export function humanVariantMidiNoteHumanizationPreview(clip: HumanVariantMidiNoteHumanizationOriginal, noteIds: string[], settings: HumanVariantMidiNoteHumanizationSettings) {
  const parsed = HumanVariantMidiNoteHumanizationSettingsSchema.parse(settings), ids = HumanVariantMidiNoteHumanizationNoteIdsSchema.parse(noteIds);
  if (!Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + 1) || ids.some(id => !Object.hasOwn(clip.notes, id))) throw new Error('Choose recorded notes with safe canonical clip revisions.');
  const notes = ids.map(id => clip.notes[id]), changedNoteIds: string[] = [];
  const proposedNotes = notes.map((note, index) => {
    if (note.id !== ids[index] || !Number.isSafeInteger(note.startTick) || note.startTick < 0 || !Number.isSafeInteger(note.durationTicks) || note.durationTicks < 1 || !Number.isSafeInteger(note.startTick + note.durationTicks)
      || !Number.isSafeInteger(note.revision) || !Number.isSafeInteger(note.revision + 1) || !Number.isFinite(note.velocity) || note.velocity < 0 || note.velocity > 1) throw new Error('Selected note timing, velocity and canonical metadata revisions must remain exact.');
    const startTick = Math.max(0, Math.round(note.startTick + (midiNoteHumanizationUnit(parsed.seed, `${note.id}:t`) * 2 - 1) * parsed.timingTicks));
    const velocity = Math.max(0, Math.min(1, note.velocity + (midiNoteHumanizationUnit(parsed.seed, `${note.id}:v`) * 2 - 1) * parsed.velocityAmount));
    if (!Number.isSafeInteger(startTick) || !Number.isSafeInteger(startTick + note.durationTicks)) throw new Error('Humanized note timing exceeds exact tick bounds.');
    if (startTick !== note.startTick || velocity !== note.velocity) changedNoteIds.push(note.id);
    return { sourceNoteId: note.id, ...musicalNoteValues(note), startTick, velocity };
  });
  return { clipId: clip.id, sourceNoteIds: [...ids], sourceStartTick: Math.min(...notes.map(note => note.startTick)), sourceEndTick: Math.max(...notes.map(note => note.startTick + note.durationTicks)),
    settings: { ...parsed }, proposedStartTick: Math.min(...proposedNotes.map(note => note.startTick)), proposedEndTick: Math.max(...proposedNotes.map(note => note.startTick + note.durationTicks)),
    proposedNotes, changedNoteIds, changedCount: changedNoteIds.length, canonicalTouchedNoteCount: ids.length };
}

/** Main legato connects selected channels in stable start order and leaves the final note unchanged. */
export const HumanVariantMidiNoteLegatoContextSchema = HumanVariantMidiNoteQuantizationContextSchema;
export type HumanVariantMidiNoteLegatoContext = z.infer<typeof HumanVariantMidiNoteLegatoContextSchema>;
export const HumanVariantMidiNoteLegatoOriginalSchema = HumanVariantMidiNoteQuantizationOriginalSchema;
export type HumanVariantMidiNoteLegatoOriginal = z.infer<typeof HumanVariantMidiNoteLegatoOriginalSchema>;
export const buildHumanVariantMidiNoteLegatoContext = buildHumanVariantMidiNoteQuantizationContext;
export const HumanVariantMidiNoteLegatoNoteIdsSchema = z.array(z.string().min(1).max(240)).min(2).max(512).refine(ids => new Set(ids).size === ids.length, 'Choose two to512 unique recorded source notes.');
export const HumanVariantMidiNoteLegatoGapTicksSchema = z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
export function isHumanVariantMidiNoteLegatoEligible(context: HumanVariantMidiNoteLegatoContext, track: HumanVariantSendEndpoint, clip: HumanVariantMidiNoteLegatoOriginal, noteIds: string[]): boolean {
  if (!HumanVariantMidiNoteLegatoNoteIdsSchema.safeParse(noteIds).success || (track.kind !== 'midi' && track.kind !== 'instrument') || clip.kind !== 'midi' || clip.trackId !== track.id
    || !Object.hasOwn(context.tracks, track.id) || !Object.hasOwn(context.clips, clip.id) || JSON.stringify(context.tracks[track.id]) !== JSON.stringify(track) || JSON.stringify(context.clips[clip.id]) !== JSON.stringify(clip) || track.clipIds.filter(id => id === clip.id).length !== 1
    || !Number.isSafeInteger(clip.startTick) || clip.startTick < 0 || !Number.isSafeInteger(clip.durationTicks) || clip.durationTicks < 1 || !Number.isSafeInteger(clip.startTick + clip.durationTicks)
    || !Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + 1)) return false;
  if (!completeMidiOrder(clip)
    || noteIds.some(id => !Object.hasOwn(clip.notes, id) || !Number.isSafeInteger(clip.notes[id].revision))) return false;
  if (Object.values(clip.notes).some(row => !Number.isSafeInteger(row.startTick) || row.startTick < 0 || !Number.isSafeInteger(row.durationTicks) || row.durationTicks < 1 || !Number.isSafeInteger(row.startTick + row.durationTicks))
    || Object.values(clip.controls).some(row => !Number.isSafeInteger(row.tick) || row.tick < 0) || Object.values(clip.pitchBends).some(row => !Number.isSafeInteger(row.tick) || row.tick < 0)) return false;
  const touched = noteIds.map(id => clip.notes[id]).sort((a, b) => a.startTick - b.startTick).slice(0, -1);
  if (touched.some(note => !Number.isSafeInteger(note.revision + 1))) return false;
  const binding = clip.takeLaneId, memberships = Object.values(context.takeLanes).filter(row => row.clipIds.includes(clip.id));
  if (binding === undefined) return memberships.length === 0;
  const lane = context.takeLanes[binding];
  return track.kind === 'instrument' && Object.hasOwn(context.takeLanes, binding) && Boolean(lane && lane.trackId === track.id && memberships.length === 1 && memberships[0].id === binding && lane.clipIds.filter(id => id === clip.id).length === 1);
}

/** Existing IDs link proposed durations; preceding sorted notes are canonically touched even when their lengths stay equal. */
export function humanVariantMidiNoteLegatoPreview(clip: HumanVariantMidiNoteLegatoOriginal, noteIds: string[], gapTicks: number) {
  const gap = HumanVariantMidiNoteLegatoGapTicksSchema.parse(gapTicks), ids = HumanVariantMidiNoteLegatoNoteIdsSchema.parse(noteIds);
  if (!Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + 1) || ids.some(id => !Object.hasOwn(clip.notes, id))) throw new Error('Choose recorded notes with safe canonical clip revisions.');
  const notes = ids.map(id => clip.notes[id]);
  for (const [index, note] of notes.entries()) if (note.id !== ids[index] || !Number.isSafeInteger(note.startTick) || note.startTick < 0 || !Number.isSafeInteger(note.durationTicks) || note.durationTicks < 1
    || !Number.isSafeInteger(note.startTick + note.durationTicks) || !Number.isSafeInteger(note.revision)) throw new Error('Selected full note originals must retain valid exact timing and metadata.');
  const ordered = [...notes].sort((a, b) => a.startTick - b.startTick), canonicalTouchedNoteIds = ordered.slice(0, -1).map(note => note.id), durations = new Map<string, number>();
  for (let index = 0; index < ordered.length - 1; index++) {
    const note = ordered[index], durationTicks = Math.max(1, ordered[index + 1].startTick - note.startTick - gap);
    if (!Number.isSafeInteger(note.revision + 1) || !Number.isSafeInteger(durationTicks) || !Number.isSafeInteger(note.startTick + durationTicks)) throw new Error('Legato note timing or touched metadata revision exceeds exact bounds.');
    durations.set(note.id, durationTicks);
  }
  const changedNoteIds: string[] = [], proposedNotes = notes.map(note => {
    const durationTicks = durations.get(note.id) ?? note.durationTicks;
    if (durationTicks !== note.durationTicks) changedNoteIds.push(note.id);
    return { sourceNoteId: note.id, ...musicalNoteValues(note), durationTicks };
  });
  return { clipId: clip.id, sourceNoteIds: [...ids], orderedSourceNoteIds: ordered.map(note => note.id), unchangedLastNoteId: ordered[ordered.length - 1].id,
    sourceStartTick: Math.min(...notes.map(note => note.startTick)), sourceEndTick: Math.max(...notes.map(note => note.startTick + note.durationTicks)), gapTicks: gap,
    proposedStartTick: Math.min(...proposedNotes.map(note => note.startTick)), proposedEndTick: Math.max(...proposedNotes.map(note => note.startTick + note.durationTicks)),
    proposedNotes, changedNoteIds, changedCount: changedNoteIds.length, canonicalTouchedNoteIds, canonicalTouchedNoteCount: canonicalTouchedNoteIds.length };
}

/** Arpeggiate explicit recorded notes through Main's pitch-ordered canonical semantic action. */
export const HumanVariantMidiNoteArpeggiationContextSchema = HumanVariantMidiNoteQuantizationContextSchema;
export type HumanVariantMidiNoteArpeggiationContext = z.infer<typeof HumanVariantMidiNoteArpeggiationContextSchema>;
export const HumanVariantMidiNoteArpeggiationOriginalSchema = HumanVariantMidiNoteQuantizationOriginalSchema;
export type HumanVariantMidiNoteArpeggiationOriginal = z.infer<typeof HumanVariantMidiNoteArpeggiationOriginalSchema>;
export const buildHumanVariantMidiNoteArpeggiationContext = buildHumanVariantMidiNoteQuantizationContext;
export const HumanVariantMidiNoteArpeggiationNoteIdsSchema = HumanVariantMidiNoteQuantizationNoteIdsSchema;
export const isHumanVariantMidiNoteArpeggiationEligible = isHumanVariantMidiNoteQuantizationEligible;
export const HumanVariantMidiNoteArpeggiationStepTicksSchema = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
/** Existing IDs link musical timing; every selected note receives canonical metadata when saved. */
export function humanVariantMidiNoteArpeggiationPreview(clip: HumanVariantMidiNoteArpeggiationOriginal, noteIds: string[], stepTicks: number) {
  const step = HumanVariantMidiNoteArpeggiationStepTicksSchema.parse(stepTicks), ids = HumanVariantMidiNoteArpeggiationNoteIdsSchema.parse(noteIds);
  if (!Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + 1) || ids.some(id => !Object.hasOwn(clip.notes, id))) throw new Error('Choose recorded notes with safe canonical clip revisions.');
  const notes = ids.map(id => clip.notes[id]);
  for (const [index, note] of notes.entries()) if (note.id !== ids[index] || !Number.isSafeInteger(note.startTick) || note.startTick < 0 || !Number.isSafeInteger(note.durationTicks) || note.durationTicks < 1
    || !Number.isSafeInteger(note.startTick + note.durationTicks) || !Number.isSafeInteger(note.revision) || !Number.isSafeInteger(note.revision + 1) || !Number.isInteger(note.pitch) || note.pitch < 0 || note.pitch > 127) throw new Error('Selected note originals and canonical metadata revisions must remain valid and exact.');
  const ordered = [...notes].sort((a, b) => a.pitch - b.pitch || a.startTick - b.startTick), sourceStartTick = Math.min(...notes.map(note => note.startTick)), timing = new Map<string, { startTick: number; durationTicks: number }>();
  for (const [index, note] of ordered.entries()) {
    const startTick = sourceStartTick + index * step, durationTicks = Math.min(note.durationTicks, step);
    if (!Number.isSafeInteger(startTick) || !Number.isSafeInteger(startTick + durationTicks)) throw new Error('Arpeggiation proposed full note timing exceeds exact bounds.');
    timing.set(note.id, { startTick, durationTicks });
  }
  const changedNoteIds: string[] = [], proposedNotes = notes.map(note => {
    const next = timing.get(note.id)!;
    if (next.startTick !== note.startTick || next.durationTicks !== note.durationTicks) changedNoteIds.push(note.id);
    return { sourceNoteId: note.id, ...musicalNoteValues(note), ...next };
  });
  return { clipId: clip.id, sourceNoteIds: [...ids], orderedSourceNoteIds: ordered.map(note => note.id), sourceStartTick,
    sourceEndTick: Math.max(...notes.map(note => note.startTick + note.durationTicks)), stepTicks: step,
    proposedStartTick: Math.min(...proposedNotes.map(note => note.startTick)), proposedEndTick: Math.max(...proposedNotes.map(note => note.startTick + note.durationTicks)),
    proposedNotes, changedNoteIds, changedCount: changedNoteIds.length, canonicalTouchedNoteIds: ordered.map(note => note.id), canonicalTouchedNoteCount: ids.length };
}


/** Remove explicit recorded notes through Main's atomic group deletion semantics. */
export const HumanVariantMidiNotePhraseRemovalContextSchema = HumanVariantMidiNoteQuantizationContextSchema;
export type HumanVariantMidiNotePhraseRemovalContext = z.infer<typeof HumanVariantMidiNotePhraseRemovalContextSchema>;
export const HumanVariantMidiNotePhraseRemovalOriginalSchema = HumanVariantMidiNoteQuantizationOriginalSchema;
export type HumanVariantMidiNotePhraseRemovalOriginal = z.infer<typeof HumanVariantMidiNotePhraseRemovalOriginalSchema>;
export const buildHumanVariantMidiNotePhraseRemovalContext = buildHumanVariantMidiNoteQuantizationContext;
export const HumanVariantMidiNotePhraseRemovalNoteIdsSchema = HumanVariantMidiNoteQuantizationNoteIdsSchema;
export function isHumanVariantMidiNotePhraseRemovalEligible(context: HumanVariantMidiNotePhraseRemovalContext, track: HumanVariantSendEndpoint, clip: HumanVariantMidiNotePhraseRemovalOriginal, noteIds: string[]): boolean {
  if (!HumanVariantMidiNotePhraseRemovalNoteIdsSchema.safeParse(noteIds).success || (track.kind !== 'midi' && track.kind !== 'instrument') || clip.kind !== 'midi' || clip.trackId !== track.id
    || !Object.hasOwn(context.tracks, track.id) || !Object.hasOwn(context.clips, clip.id) || JSON.stringify(context.tracks[track.id]) !== JSON.stringify(track) || JSON.stringify(context.clips[clip.id]) !== JSON.stringify(clip) || track.clipIds.filter(id => id === clip.id).length !== 1
    || !Number.isSafeInteger(clip.startTick) || clip.startTick < 0 || !Number.isSafeInteger(clip.durationTicks) || clip.durationTicks < 1 || !Number.isSafeInteger(clip.startTick + clip.durationTicks)
    || !Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + noteIds.length)) return false;
  if (!completeMidiOrder(clip)
    || noteIds.some(id => !Object.hasOwn(clip.notes, id) || !Number.isSafeInteger(clip.notes[id].revision))) return false;
  if (Object.values(clip.notes).some(row => !Number.isSafeInteger(row.startTick) || row.startTick < 0 || !Number.isSafeInteger(row.durationTicks) || row.durationTicks < 1 || !Number.isSafeInteger(row.startTick + row.durationTicks))
    || Object.values(clip.controls).some(row => !Number.isSafeInteger(row.tick) || row.tick < 0) || Object.values(clip.pitchBends).some(row => !Number.isSafeInteger(row.tick) || row.tick < 0)) return false;
  const binding = clip.takeLaneId, memberships = Object.values(context.takeLanes).filter(row => row.clipIds.includes(clip.id));
  if (binding === undefined) return memberships.length === 0;
  const lane = context.takeLanes[binding];
  return track.kind === 'instrument' && Object.hasOwn(context.takeLanes, binding) && Boolean(lane && lane.trackId === track.id && memberships.length === 1 && memberships[0].id === binding && lane.clipIds.filter(id => id === clip.id).length === 1);
}


/** Removed rows link existing IDs; surviving records stay exact and only the clip receives metadata. */
export function humanVariantMidiNotePhraseRemovalPreview(clip: HumanVariantMidiNotePhraseRemovalOriginal, noteIds: string[]) {
  const ids = HumanVariantMidiNotePhraseRemovalNoteIdsSchema.parse(noteIds), selected = new Set(ids);
  if (!Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + ids.length) || ids.some(id => !Object.hasOwn(clip.notes, id))) throw new Error('Choose recorded notes with safe canonical clip revision steps.');
  if (clip.noteOrder.length !== Object.keys(clip.notes).length || new Set(clip.noteOrder).size !== clip.noteOrder.length || clip.noteOrder.some(id => !Object.hasOwn(clip.notes, id))) throw new Error('Recorded MIDI note order must remain complete and unique.');
  const notes = ids.map(id => clip.notes[id]);
  for (const [index, note] of notes.entries()) if (note.id !== ids[index] || !Number.isSafeInteger(note.revision) || !Number.isSafeInteger(note.startTick) || note.startTick < 0
    || !Number.isSafeInteger(note.durationTicks) || note.durationTicks < 1 || !Number.isSafeInteger(note.startTick + note.durationTicks)) throw new Error('Selected full note originals must retain valid exact timing and metadata.');
  const remainingNoteOrder = clip.noteOrder.filter(id => !selected.has(id));
  return { clipId: clip.id, sourceNoteIds: [...ids], removedNoteIds: [...ids], removedNotes: notes.map(note => ({ sourceNoteId: note.id, ...musicalNoteValues(note) })),
    sourceStartTick: Math.min(...notes.map(note => note.startTick)), sourceEndTick: Math.max(...notes.map(note => note.startTick + note.durationTicks)),
    removedCount: ids.length, remainingNoteOrder, remainingNoteCount: remainingNoteOrder.length, canonicalTouchedNoteIds: [] as string[], canonicalTouchedNoteCount: 0, canonicalClipRevisionIncrement: ids.length };
}


/** Edit explicit recorded notes through Main's group property semantics. */
export const HumanVariantMidiNoteGroupPropertyContextSchema = HumanVariantMidiNoteQuantizationContextSchema;
export type HumanVariantMidiNoteGroupPropertyContext = z.infer<typeof HumanVariantMidiNoteGroupPropertyContextSchema>;
export const HumanVariantMidiNoteGroupPropertyOriginalSchema = HumanVariantMidiNoteQuantizationOriginalSchema;
export type HumanVariantMidiNoteGroupPropertyOriginal = z.infer<typeof HumanVariantMidiNoteGroupPropertyOriginalSchema>;
export const buildHumanVariantMidiNoteGroupPropertyContext = buildHumanVariantMidiNoteQuantizationContext;
export const HumanVariantMidiNoteGroupPropertyNoteIdsSchema = HumanVariantMidiNoteQuantizationNoteIdsSchema;
export function isHumanVariantMidiNoteGroupPropertyEligible(context: HumanVariantMidiNoteGroupPropertyContext, track: HumanVariantSendEndpoint, clip: HumanVariantMidiNoteGroupPropertyOriginal, noteIds: string[]): boolean {
  if (!HumanVariantMidiNoteGroupPropertyNoteIdsSchema.safeParse(noteIds).success || (track.kind !== 'midi' && track.kind !== 'instrument') || clip.kind !== 'midi' || clip.trackId !== track.id
    || !Object.hasOwn(context.tracks, track.id) || !Object.hasOwn(context.clips, clip.id) || JSON.stringify(context.tracks[track.id]) !== JSON.stringify(track) || JSON.stringify(context.clips[clip.id]) !== JSON.stringify(clip) || track.clipIds.filter(id => id === clip.id).length !== 1
    || !Number.isSafeInteger(clip.startTick) || clip.startTick < 0 || !Number.isSafeInteger(clip.durationTicks) || clip.durationTicks < 1 || !Number.isSafeInteger(clip.startTick + clip.durationTicks)
    || !Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + 1)) return false;
  if (!completeMidiOrder(clip)
    || noteIds.some(id => !Object.hasOwn(clip.notes, id) || !Number.isSafeInteger(clip.notes[id].revision))) return false;
  if (Object.values(clip.notes).some(row => !Number.isSafeInteger(row.startTick) || row.startTick < 0 || !Number.isSafeInteger(row.durationTicks) || row.durationTicks < 1 || !Number.isSafeInteger(row.startTick + row.durationTicks))
    || Object.values(clip.controls).some(row => !Number.isSafeInteger(row.tick) || row.tick < 0) || Object.values(clip.pitchBends).some(row => !Number.isSafeInteger(row.tick) || row.tick < 0)) return false;
  const binding = clip.takeLaneId, memberships = Object.values(context.takeLanes).filter(row => row.clipIds.includes(clip.id));
  if (binding === undefined) return memberships.length === 0;
  const lane = context.takeLanes[binding];
  return track.kind === 'instrument' && Object.hasOwn(context.takeLanes, binding) && Boolean(lane && lane.trackId === track.id && memberships.length === 1 && memberships[0].id === binding && lane.clipIds.filter(id => id === clip.id).length === 1);
}

export const HumanVariantMidiNoteGroupPropertyChangeSchema = z.discriminatedUnion('property', [
  z.object({ property: z.literal('pitch'), value: z.number().int().min(0).max(127) }).strict(),
  z.object({ property: z.literal('startTick'), value: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }).strict(),
  z.object({ property: z.literal('durationTicks'), value: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER) }).strict(),
  z.object({ property: z.literal('velocity'), value: z.number().finite().min(0).max(1) }).strict(),
  z.object({ property: z.literal('channel'), value: z.number().int().min(0).max(15) }).strict(),
]);
export type HumanVariantMidiNoteGroupPropertyChange = z.infer<typeof HumanVariantMidiNoteGroupPropertyChangeSchema>;
export const HumanVariantMidiNoteGroupPropertyPrimaryIdSchema = z.string().min(1);


/** Caller-order musical rows and Main's canonical update order remain distinct. */
export function humanVariantMidiNoteGroupPropertyPreview(clip: HumanVariantMidiNoteGroupPropertyOriginal, noteIds: string[], primaryNoteId: string, change: HumanVariantMidiNoteGroupPropertyChange) {
  const ids = HumanVariantMidiNoteGroupPropertyNoteIdsSchema.parse(noteIds), primaryId = HumanVariantMidiNoteGroupPropertyPrimaryIdSchema.parse(primaryNoteId), authored = HumanVariantMidiNoteGroupPropertyChangeSchema.parse(change);
  if (!ids.includes(primaryId) || ids.some(id => !Object.hasOwn(clip.notes, id)) || !Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + 1)) throw new Error('Choose an explicit selected primary and recorded notes with safe clip revisions.');
  const notes = ids.map(id => clip.notes[id]), primary = clip.notes[primaryId];
  for (const [index, note] of notes.entries()) if (note.id !== ids[index] || !Number.isSafeInteger(note.revision) || !Number.isSafeInteger(note.startTick) || note.startTick < 0 || !Number.isSafeInteger(note.durationTicks) || note.durationTicks < 1
    || !Number.isSafeInteger(note.startTick + note.durationTicks) || !Number.isInteger(note.pitch) || note.pitch < 0 || note.pitch > 127 || !Number.isFinite(note.velocity) || note.velocity < 0 || note.velocity > 1 || !Number.isInteger(note.channel) || note.channel < 0 || note.channel > 15) throw new Error('Selected originals must retain exact timing, pitch, dynamics, channel and metadata.');
  const relative = authored.property === 'pitch' || authored.property === 'startTick' || authored.property === 'durationTicks';
  let boundedDelta: number | undefined;
  if (relative) {
    const delta = authored.value - primary[authored.property];
    let minimum = -Number.MAX_SAFE_INTEGER, maximum = Number.MAX_SAFE_INTEGER;
    for (const note of notes) {
      minimum = Math.max(minimum, authored.property === 'pitch' ? -note.pitch : authored.property === 'startTick' ? -note.startTick : 1 - note.durationTicks);
      maximum = Math.min(maximum, authored.property === 'pitch' ? 127 - note.pitch : Number.MAX_SAFE_INTEGER - note.startTick - note.durationTicks);
    }
    boundedDelta = Math.max(minimum, Math.min(maximum, delta));
    if (!Number.isSafeInteger(boundedDelta)) throw new Error('The shared group delta exceeds exact bounds.');
  }
  const proposedNotes = notes.map(note => ({ sourceNoteId: note.id, ...musicalNoteValues(note),
    [authored.property]: relative ? note[authored.property] + boundedDelta! : authored.value }));
  const byId = new Map(proposedNotes.map(note => [note.sourceNoteId, note])), changedNoteIds = ids.filter(id => clip.notes[id][authored.property] !== byId.get(id)![authored.property]);
  // Main builds timing/pitch previews with Object.fromEntries, then iterates Object.keys.
  const canonicalOrder = relative ? Object.keys(Object.fromEntries(ids.map(id => [id, true]))) : ids;
  const canonicalUpdates = canonicalOrder.filter(id => changedNoteIds.includes(id)).map(sourceNoteId => ({ sourceNoteId, changes: { [authored.property]: byId.get(sourceNoteId)![authored.property] } }));
  for (const id of changedNoteIds) if (!Number.isSafeInteger(clip.notes[id].revision + 1)) throw new Error('Changed note metadata revision exceeds exact bounds.');
  if (!Number.isSafeInteger(clip.revision + canonicalUpdates.length)) throw new Error('The complete group clip revision cost exceeds exact bounds.');
  for (const note of proposedNotes) if (!Number.isSafeInteger(note.startTick) || note.startTick < 0 || !Number.isSafeInteger(note.durationTicks) || note.durationTicks < 1 || !Number.isSafeInteger(note.startTick + note.durationTicks) || !Number.isInteger(note.pitch) || note.pitch < 0 || note.pitch > 127) throw new Error('Proposed group values exceed exact timing or pitch bounds.');
  return { clipId: clip.id, sourceNoteIds: [...ids], primaryNoteId: primaryId, change: authored, boundedDelta, effectivePrimaryValue: byId.get(primaryId)![authored.property],
    sourceStartTick: Math.min(...notes.map(note => note.startTick)), sourceEndTick: Math.max(...notes.map(note => note.startTick + note.durationTicks)),
    proposedStartTick: Math.min(...proposedNotes.map(note => note.startTick)), proposedEndTick: Math.max(...proposedNotes.map(note => note.startTick + note.durationTicks)),
    proposedNotes, changedNoteIds, changedCount: changedNoteIds.length, canonicalUpdates, canonicalTouchedNoteIds: canonicalUpdates.map(row => row.sourceNoteId),
    canonicalTouchedNoteCount: canonicalUpdates.length, canonicalClipRevisionIncrement: canonicalUpdates.length };
}


/** Main's shared bounded velocity shift, with explicit selected IDs and no fallback. */
export const HumanVariantMidiNoteVelocityShiftContextSchema = HumanVariantMidiNoteQuantizationContextSchema;
export type HumanVariantMidiNoteVelocityShiftContext = z.infer<typeof HumanVariantMidiNoteVelocityShiftContextSchema>;
export const HumanVariantMidiNoteVelocityShiftOriginalSchema = HumanVariantMidiNoteQuantizationOriginalSchema;
export type HumanVariantMidiNoteVelocityShiftOriginal = z.infer<typeof HumanVariantMidiNoteVelocityShiftOriginalSchema>;
export const buildHumanVariantMidiNoteVelocityShiftContext = buildHumanVariantMidiNoteQuantizationContext;
export const HumanVariantMidiNoteVelocityShiftNoteIdsSchema = HumanVariantMidiNoteQuantizationNoteIdsSchema;
export const HumanVariantMidiNoteVelocityShiftDeltaSchema = z.number().finite();
export const isHumanVariantMidiNoteVelocityShiftEligible = isHumanVariantMidiNoteGroupPropertyEligible;

/** Preserve Main's exact shared clamp/add arithmetic and Object.keys operation order. */
export function humanVariantMidiNoteVelocityShiftPreview(clip: HumanVariantMidiNoteVelocityShiftOriginal, noteIds: string[], velocityDelta: number) {
  const ids = HumanVariantMidiNoteVelocityShiftNoteIdsSchema.parse(noteIds), delta = HumanVariantMidiNoteVelocityShiftDeltaSchema.parse(velocityDelta);
  if (!Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + 1) || ids.some(id => !Object.hasOwn(clip.notes, id))) throw new Error('Choose recorded notes with safe original clip revisions.');
  const notes = ids.map(id => clip.notes[id]);
  for (const [index, note] of notes.entries()) if (note.id !== ids[index] || !Number.isSafeInteger(note.revision) || !Number.isSafeInteger(note.startTick) || note.startTick < 0 || !Number.isSafeInteger(note.durationTicks) || note.durationTicks < 1
    || !Number.isSafeInteger(note.startTick + note.durationTicks) || !Number.isInteger(note.pitch) || note.pitch < 0 || note.pitch > 127 || !Number.isFinite(note.velocity) || note.velocity < 0 || note.velocity > 1) throw new Error('Selected originals must retain exact timing, pitch, dynamics and metadata.');
  const boundedVelocityDelta = Math.max(-Math.min(...notes.map(note => note.velocity)), Math.min(1 - Math.max(...notes.map(note => note.velocity)), delta));
  const proposedNotes = notes.map(note => ({ sourceNoteId: note.id, ...musicalNoteValues(note), velocity: Math.max(0, Math.min(1, note.velocity + boundedVelocityDelta)) }));
  const byId = new Map(proposedNotes.map(note => [note.sourceNoteId, note])), changedNoteIds = ids.filter(id => clip.notes[id].velocity !== byId.get(id)!.velocity);
  const canonicalUpdates = Object.keys(Object.fromEntries(ids.map(id => [id, true]))).filter(id => changedNoteIds.includes(id)).map(sourceNoteId => ({ sourceNoteId, changes: { velocity: byId.get(sourceNoteId)!.velocity } }));
  for (const id of changedNoteIds) if (!Number.isSafeInteger(clip.notes[id].revision + 1)) throw new Error('Changed note metadata revision exceeds exact bounds.');
  if (!Number.isSafeInteger(clip.revision + canonicalUpdates.length)) throw new Error('The complete velocity shift clip revision cost exceeds exact bounds.');
  const sourceStartTick = Math.min(...notes.map(note => note.startTick)), sourceEndTick = Math.max(...notes.map(note => note.startTick + note.durationTicks));
  return { clipId: clip.id, sourceNoteIds: [...ids], velocityDelta: delta, boundedVelocityDelta, sourceStartTick, sourceEndTick, proposedStartTick: sourceStartTick, proposedEndTick: sourceEndTick,
    proposedNotes, changedNoteIds, changedCount: changedNoteIds.length, canonicalUpdates, canonicalTouchedNoteIds: canonicalUpdates.map(row => row.sourceNoteId), canonicalTouchedNoteCount: canonicalUpdates.length, canonicalClipRevisionIncrement: canonicalUpdates.length };
}


/** Explicit captured group move through Main's shared time/pitch bounds. */
export const HumanVariantMidiNoteMoveContextSchema = HumanVariantMidiNoteQuantizationContextSchema;
export type HumanVariantMidiNoteMoveContext = z.infer<typeof HumanVariantMidiNoteMoveContextSchema>;
export const HumanVariantMidiNoteMoveOriginalSchema = HumanVariantMidiNoteQuantizationOriginalSchema;
export type HumanVariantMidiNoteMoveOriginal = z.infer<typeof HumanVariantMidiNoteMoveOriginalSchema>;
export const buildHumanVariantMidiNoteMoveContext = buildHumanVariantMidiNoteQuantizationContext;
export const HumanVariantMidiNoteMoveNoteIdsSchema = HumanVariantMidiNoteQuantizationNoteIdsSchema;
export const HumanVariantMidiNoteMoveDeltasSchema = z.object({
  deltaTicks: z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),
  deltaPitch: z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),
}).strict();
export function isHumanVariantMidiNoteMoveEligible(context: HumanVariantMidiNoteMoveContext, track: HumanVariantSendEndpoint, clip: HumanVariantMidiNoteMoveOriginal, noteIds: string[]): boolean {
  return isHumanVariantMidiNoteGroupPropertyEligible(context, track, clip, noteIds) && Number.isSafeInteger(clip.revision + noteIds.length) && noteIds.every(id => Number.isSafeInteger(clip.notes[id].revision + 1));
}

/** Caller musical order and Main's Object.keys update order stay explicit. */
export function humanVariantMidiNoteMovePreview(clip: HumanVariantMidiNoteMoveOriginal, noteIds: string[], deltaTicks: number, deltaPitch: number) {
  const ids = HumanVariantMidiNoteMoveNoteIdsSchema.parse(noteIds), deltas = HumanVariantMidiNoteMoveDeltasSchema.parse({ deltaTicks, deltaPitch });
  if (!Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + ids.length) || ids.some(id => !Object.hasOwn(clip.notes, id))) throw new Error('Choose recorded notes with a safe complete move revision budget.');
  const notes = ids.map(id => clip.notes[id]);
  for (const [index, note] of notes.entries()) if (note.id !== ids[index] || !Number.isSafeInteger(note.revision) || !Number.isSafeInteger(note.revision + 1) || !Number.isSafeInteger(note.startTick) || note.startTick < 0 || !Number.isSafeInteger(note.durationTicks) || note.durationTicks < 1
    || !Number.isSafeInteger(note.startTick + note.durationTicks) || !Number.isInteger(note.pitch) || note.pitch < 0 || note.pitch > 127) throw new Error('Selected full note originals must retain safe exact timing, pitch and touched metadata.');
  let minimumTicks = -Number.MAX_SAFE_INTEGER, maximumTicks = Number.MAX_SAFE_INTEGER, minimumPitch = -127, maximumPitch = 127;
  for (const note of notes) {
    minimumTicks = Math.max(minimumTicks, -note.startTick); maximumTicks = Math.min(maximumTicks, Number.MAX_SAFE_INTEGER - note.startTick - note.durationTicks);
    minimumPitch = Math.max(minimumPitch, -note.pitch); maximumPitch = Math.min(maximumPitch, 127 - note.pitch);
  }
  const boundedDeltaTicks = Math.max(minimumTicks, Math.min(maximumTicks, deltas.deltaTicks)), boundedDeltaPitch = Math.max(minimumPitch, Math.min(maximumPitch, deltas.deltaPitch));
  const proposedNotes = notes.map(note => ({ sourceNoteId: note.id, ...musicalNoteValues(note), startTick: note.startTick + boundedDeltaTicks, pitch: note.pitch + boundedDeltaPitch }));
  const byId = new Map(proposedNotes.map(note => [note.sourceNoteId, note])), changedNoteIds = ids.filter(id => clip.notes[id].startTick !== byId.get(id)!.startTick || clip.notes[id].pitch !== byId.get(id)!.pitch);
  const canonicalUpdates = Object.keys(Object.fromEntries(ids.map(id => [id, true]))).filter(id => changedNoteIds.includes(id)).map(sourceNoteId => {
    const original = clip.notes[sourceNoteId], proposed = byId.get(sourceNoteId)!, changes: Partial<{ startTick: number; pitch: number }> = {};
    if (proposed.startTick !== original.startTick) changes.startTick = proposed.startTick;
    if (proposed.pitch !== original.pitch) changes.pitch = proposed.pitch;
    return { sourceNoteId, changes };
  });
  for (const note of proposedNotes) if (!Number.isSafeInteger(note.startTick) || note.startTick < 0 || !Number.isSafeInteger(note.startTick + note.durationTicks) || !Number.isInteger(note.pitch) || note.pitch < 0 || note.pitch > 127) throw new Error('Proposed move exceeds exact source timing or pitch bounds.');
  return { clipId: clip.id, sourceNoteIds: [...ids], deltaTicks: deltas.deltaTicks, deltaPitch: deltas.deltaPitch, boundedDeltaTicks, boundedDeltaPitch,
    sourceStartTick: Math.min(...notes.map(note => note.startTick)), sourceEndTick: Math.max(...notes.map(note => note.startTick + note.durationTicks)),
    proposedStartTick: Math.min(...proposedNotes.map(note => note.startTick)), proposedEndTick: Math.max(...proposedNotes.map(note => note.startTick + note.durationTicks)),
    proposedNotes, changedNoteIds, changedCount: changedNoteIds.length, canonicalUpdates, canonicalTouchedNoteIds: canonicalUpdates.map(row => row.sourceNoteId), canonicalTouchedNoteCount: canonicalUpdates.length, canonicalClipRevisionIncrement: canonicalUpdates.length };
}


/** Explicit captured duration shift through Main's shared resize bound. */
export const HumanVariantMidiNoteResizeContextSchema = HumanVariantMidiNoteQuantizationContextSchema;
export type HumanVariantMidiNoteResizeContext = z.infer<typeof HumanVariantMidiNoteResizeContextSchema>;
export const HumanVariantMidiNoteResizeOriginalSchema = HumanVariantMidiNoteQuantizationOriginalSchema;
export type HumanVariantMidiNoteResizeOriginal = z.infer<typeof HumanVariantMidiNoteResizeOriginalSchema>;
export const buildHumanVariantMidiNoteResizeContext = buildHumanVariantMidiNoteQuantizationContext;
export const HumanVariantMidiNoteResizeNoteIdsSchema = HumanVariantMidiNoteQuantizationNoteIdsSchema;
export const HumanVariantMidiNoteResizeDeltaSchema = z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
export const isHumanVariantMidiNoteResizeEligible = isHumanVariantMidiNoteMoveEligible;

/** Shared duration changes preserve Main arithmetic and Object.keys operation order. */
export function humanVariantMidiNoteResizePreview(clip: HumanVariantMidiNoteResizeOriginal, noteIds: string[], deltaTicks: number) {
  const ids = HumanVariantMidiNoteResizeNoteIdsSchema.parse(noteIds), delta = HumanVariantMidiNoteResizeDeltaSchema.parse(deltaTicks);
  if (!Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + ids.length) || ids.some(id => !Object.hasOwn(clip.notes, id))) throw new Error('Choose recorded notes with a safe complete resize revision budget.');
  const notes = ids.map(id => clip.notes[id]);
  for (const [index, note] of notes.entries()) if (note.id !== ids[index] || !Number.isSafeInteger(note.revision) || !Number.isSafeInteger(note.revision + 1) || !Number.isSafeInteger(note.startTick) || note.startTick < 0 || !Number.isSafeInteger(note.durationTicks) || note.durationTicks < 1
    || !Number.isSafeInteger(note.startTick + note.durationTicks) || !Number.isInteger(note.pitch) || note.pitch < 0 || note.pitch > 127) throw new Error('Selected full note originals must retain exact timing, pitch and touched metadata.');
  let minimumTicks = -Number.MAX_SAFE_INTEGER, maximumTicks = Number.MAX_SAFE_INTEGER;
  for (const note of notes) { minimumTicks = Math.max(minimumTicks, 1 - note.durationTicks); maximumTicks = Math.min(maximumTicks, Number.MAX_SAFE_INTEGER - note.startTick - note.durationTicks); }
  const boundedDeltaTicks = Math.max(minimumTicks, Math.min(maximumTicks, delta));
  const proposedNotes = notes.map(note => ({ sourceNoteId: note.id, ...musicalNoteValues(note), durationTicks: note.durationTicks + boundedDeltaTicks }));
  const byId = new Map(proposedNotes.map(note => [note.sourceNoteId, note])), changedNoteIds = ids.filter(id => clip.notes[id].durationTicks !== byId.get(id)!.durationTicks);
  const canonicalUpdates = Object.keys(Object.fromEntries(ids.map(id => [id, true]))).filter(id => changedNoteIds.includes(id)).map(sourceNoteId => ({ sourceNoteId, changes: { durationTicks: byId.get(sourceNoteId)!.durationTicks } }));
  for (const note of proposedNotes) if (!Number.isSafeInteger(note.durationTicks) || note.durationTicks < 1 || !Number.isSafeInteger(note.startTick + note.durationTicks)) throw new Error('Proposed full note end exceeds exact bounds.');
  return { clipId: clip.id, sourceNoteIds: [...ids], deltaTicks: delta, boundedDeltaTicks,
    sourceStartTick: Math.min(...notes.map(note => note.startTick)), sourceEndTick: Math.max(...notes.map(note => note.startTick + note.durationTicks)),
    proposedStartTick: Math.min(...proposedNotes.map(note => note.startTick)), proposedEndTick: Math.max(...proposedNotes.map(note => note.startTick + note.durationTicks)),
    proposedNotes, changedNoteIds, changedCount: changedNoteIds.length, canonicalUpdates, canonicalTouchedNoteIds: canonicalUpdates.map(row => row.sourceNoteId), canonicalTouchedNoteCount: canonicalUpdates.length, canonicalClipRevisionIncrement: canonicalUpdates.length };
}


/** Explicit recorded controller or bend removal through Main's saved-order deletion. */
export const HumanVariantMidiEventPhraseRemovalContextSchema = HumanVariantMidiNoteQuantizationContextSchema;
export type HumanVariantMidiEventPhraseRemovalContext = z.infer<typeof HumanVariantMidiEventPhraseRemovalContextSchema>;
export const HumanVariantMidiEventPhraseRemovalOriginalSchema = HumanVariantMidiNoteQuantizationOriginalSchema;
export type HumanVariantMidiEventPhraseRemovalOriginal = z.infer<typeof HumanVariantMidiEventPhraseRemovalOriginalSchema>;
export const buildHumanVariantMidiEventPhraseRemovalContext = buildHumanVariantMidiNoteQuantizationContext;
export const HumanVariantMidiEventPhraseRemovalKindSchema = HumanVariantMidiEventPhraseTransformKindSchema;
export type HumanVariantMidiEventPhraseRemovalKind = z.infer<typeof HumanVariantMidiEventPhraseRemovalKindSchema>;
export const HumanVariantMidiEventPhraseRemovalEventIdsSchema = HumanVariantMidiNoteQuantizationNoteIdsSchema;
export function isHumanVariantMidiEventPhraseRemovalEligible(context: HumanVariantMidiEventPhraseRemovalContext, track: HumanVariantSendEndpoint, clip: HumanVariantMidiEventPhraseRemovalOriginal, eventKind: HumanVariantMidiEventPhraseRemovalKind, eventIds: string[]): boolean {
  if (!HumanVariantMidiEventPhraseRemovalKindSchema.safeParse(eventKind).success || !HumanVariantMidiEventPhraseRemovalEventIdsSchema.safeParse(eventIds).success || (track.kind !== 'midi' && track.kind !== 'instrument') || clip.kind !== 'midi' || clip.trackId !== track.id
    || !Object.hasOwn(context.tracks, track.id) || !Object.hasOwn(context.clips, clip.id) || JSON.stringify(context.tracks[track.id]) !== JSON.stringify(track) || JSON.stringify(context.clips[clip.id]) !== JSON.stringify(clip) || track.clipIds.filter(id => id === clip.id).length !== 1
    || !Number.isSafeInteger(clip.startTick) || clip.startTick < 0 || !Number.isSafeInteger(clip.durationTicks) || clip.durationTicks < 1 || !Number.isSafeInteger(clip.startTick + clip.durationTicks)
    || !Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + eventIds.length)) return false;
  const events = eventKind === 'control' ? clip.controls : clip.pitchBends;
  if (!completeMidiOrder(clip)
    || eventIds.some(id => !Object.hasOwn(events, id) || !Number.isSafeInteger(events[id].revision))) return false;
  if (Object.values(clip.notes).some(row => !Number.isSafeInteger(row.startTick) || row.startTick < 0 || !Number.isSafeInteger(row.durationTicks) || row.durationTicks < 1 || !Number.isSafeInteger(row.startTick + row.durationTicks))
    || Object.values(clip.controls).some(row => !Number.isSafeInteger(row.tick) || row.tick < 0) || Object.values(clip.pitchBends).some(row => !Number.isSafeInteger(row.tick) || row.tick < 0)) return false;
  const binding = clip.takeLaneId, memberships = Object.values(context.takeLanes).filter(row => row.clipIds.includes(clip.id));
  if (binding === undefined) return memberships.length === 0;
  const lane = context.takeLanes[binding];
  return track.kind === 'instrument' && Object.hasOwn(context.takeLanes, binding) && Boolean(lane && lane.trackId === track.id && memberships.length === 1 && memberships[0].id === binding && lane.clipIds.filter(id => id === clip.id).length === 1);
}

/** Caller IDs stay explicit; Main deletes in the complete recorded event order. */
export function humanVariantMidiEventPhraseRemovalPreview(clip: HumanVariantMidiEventPhraseRemovalOriginal, eventKind: HumanVariantMidiEventPhraseRemovalKind, eventIds: string[]) {
  const kind = HumanVariantMidiEventPhraseRemovalKindSchema.parse(eventKind), ids = HumanVariantMidiEventPhraseRemovalEventIdsSchema.parse(eventIds), selected = new Set(ids);
  const events = kind === 'control' ? clip.controls : clip.pitchBends, order = kind === 'control' ? clip.controlOrder : clip.pitchBendOrder;
  if (!Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + ids.length) || ids.some(id => !Object.hasOwn(events, id))) throw new Error('Choose recorded events with the complete safe clip revision budget.');
  if (order.length !== Object.keys(events).length || new Set(order).size !== order.length || order.some(id => !Object.hasOwn(events, id)) || Object.entries(events).some(([id, event]) => event.id !== id)) throw new Error('Recorded event order and identities must remain complete.');
  for (const id of ids) if (!Number.isSafeInteger(events[id].revision) || !Number.isSafeInteger(events[id].tick) || events[id].tick < 0) throw new Error('Selected full event originals must retain exact timing and metadata.');
  const canonicalRemovedEventIds = order.filter(id => selected.has(id)), remainingEventOrder = order.filter(id => !selected.has(id));
  const removedEvents = canonicalRemovedEventIds.map(id => ({ sourceEventId: id, tick: events[id].tick, value: events[id].value, channel: events[id].channel, ...(kind === 'control' ? { controller: clip.controls[id].controller } : {}) }));
  return { clipId: clip.id, eventKind: kind, sourceEventIds: [...ids], canonicalRemovedEventIds, removedEvents,
    removedOriginals: canonicalRemovedEventIds.map(id => structuredClone(events[id])), sourceStartTick: Math.min(...ids.map(id => events[id].tick)), sourceEndTick: Math.max(...ids.map(id => events[id].tick)),
    removedCount: ids.length, remainingEventOrder, remainingEventCount: remainingEventOrder.length,
    remainingEvents: Object.fromEntries(Object.entries(events).filter(([id]) => !selected.has(id)).map(([id, event]) => [id, structuredClone(event)])),
    canonicalTouchedEventIds: [] as string[], canonicalTouchedEventCount: 0, canonicalClipRevisionIncrement: ids.length };
}


/** Explicit captured movement through Main's shared hard bounds and endpoint pins. */
export const HumanVariantMidiEventGroupMoveContextSchema = HumanVariantMidiEventPhraseRemovalContextSchema;
export type HumanVariantMidiEventGroupMoveContext = z.infer<typeof HumanVariantMidiEventGroupMoveContextSchema>;
export const HumanVariantMidiEventGroupMoveOriginalSchema = HumanVariantMidiEventPhraseRemovalOriginalSchema;
export type HumanVariantMidiEventGroupMoveOriginal = z.infer<typeof HumanVariantMidiEventGroupMoveOriginalSchema>;
export const buildHumanVariantMidiEventGroupMoveContext = buildHumanVariantMidiEventPhraseRemovalContext;
export const HumanVariantMidiEventGroupMoveKindSchema = HumanVariantMidiEventPhraseRemovalKindSchema;
export type HumanVariantMidiEventGroupMoveKind = z.infer<typeof HumanVariantMidiEventGroupMoveKindSchema>;
export const HumanVariantMidiEventGroupMoveEventIdsSchema = HumanVariantMidiEventPhraseRemovalEventIdsSchema;
export const HumanVariantMidiEventGroupMoveDeltaTicksSchema = z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
export const HumanVariantMidiEventGroupMoveDeltaValueSchema = z.number().finite();
export function isHumanVariantMidiEventGroupMoveEligible(context: HumanVariantMidiEventGroupMoveContext, track: HumanVariantSendEndpoint, clip: HumanVariantMidiEventGroupMoveOriginal, eventKind: HumanVariantMidiEventGroupMoveKind, eventIds: string[]): boolean {
  if (!HumanVariantMidiEventGroupMoveKindSchema.safeParse(eventKind).success || !HumanVariantMidiEventGroupMoveEventIdsSchema.safeParse(eventIds).success || (track.kind !== 'midi' && track.kind !== 'instrument') || clip.kind !== 'midi' || clip.trackId !== track.id
    || !Object.hasOwn(context.tracks, track.id) || !Object.hasOwn(context.clips, clip.id) || JSON.stringify(context.tracks[track.id]) !== JSON.stringify(track) || JSON.stringify(context.clips[clip.id]) !== JSON.stringify(clip) || track.clipIds.filter(id => id === clip.id).length !== 1
    || !Number.isSafeInteger(clip.startTick) || clip.startTick < 0 || !Number.isSafeInteger(clip.durationTicks) || clip.durationTicks < 1 || !Number.isSafeInteger(clip.startTick + clip.durationTicks)
    || !Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + 1)) return false;
  const events = eventKind === 'control' ? clip.controls : clip.pitchBends;
  if (!completeMidiOrder(clip)
    || eventIds.some(id => !Object.hasOwn(events, id) || !Number.isSafeInteger(events[id].revision))) return false;
  if (Object.values(clip.notes).some(row => !Number.isSafeInteger(row.startTick) || row.startTick < 0 || !Number.isSafeInteger(row.durationTicks) || row.durationTicks < 1 || !Number.isSafeInteger(row.startTick + row.durationTicks))
    || Object.values(clip.controls).some(row => !Number.isSafeInteger(row.tick) || row.tick < 0) || Object.values(clip.pitchBends).some(row => !Number.isSafeInteger(row.tick) || row.tick < 0)) return false;
  const binding = clip.takeLaneId, memberships = Object.values(context.takeLanes).filter(row => row.clipIds.includes(clip.id));
  if (binding === undefined) return memberships.length === 0;
  const lane = context.takeLanes[binding];
  return track.kind === 'instrument' && Object.hasOwn(context.takeLanes, binding) && Boolean(lane && lane.trackId === track.id && memberships.length === 1 && memberships[0].id === binding && lane.clipIds.filter(id => id === clip.id).length === 1);
}

/** Mirror moveMidiEvents/midiEventsMove; only actual changed records consume revisions. */
export function humanVariantMidiEventGroupMovePreview(clip: HumanVariantMidiEventGroupMoveOriginal, eventKind: HumanVariantMidiEventGroupMoveKind, eventIds: string[], deltaTicks: number, deltaValue: number) {
  const kind = HumanVariantMidiEventGroupMoveKindSchema.parse(eventKind), ids = HumanVariantMidiEventGroupMoveEventIdsSchema.parse(eventIds), ticks = HumanVariantMidiEventGroupMoveDeltaTicksSchema.parse(deltaTicks), value = HumanVariantMidiEventGroupMoveDeltaValueSchema.parse(deltaValue);
  const events = kind === 'control' ? clip.controls : clip.pitchBends, order = kind === 'control' ? clip.controlOrder : clip.pitchBendOrder;
  if (!Number.isSafeInteger(clip.revision) || ids.some(id => !Object.hasOwn(events, id)) || order.length !== Object.keys(events).length || new Set(order).size !== order.length || order.some(id => !Object.hasOwn(events, id)) || Object.entries(events).some(([id, event]) => event.id !== id)) throw new Error('Choose complete recorded event identities, order and clip originals.');
  const originals = ids.map(id => events[id]), minimumValue = kind === 'control' ? 0 : -1;
  for (const event of originals) if (!Number.isSafeInteger(event.revision) || !Number.isSafeInteger(event.tick) || event.tick < 0 || !Number.isFinite(event.value) || event.value < minimumValue || event.value > 1) throw new Error('Selected full event originals must retain exact timing, values and metadata.');
  const minimumTicks = -Math.min(...originals.map(event => event.tick)), maximumTicks = Number.MAX_SAFE_INTEGER - Math.max(...originals.map(event => event.tick));
  const boundedDeltaTicks = Math.max(minimumTicks, Math.min(maximumTicks, Math.round(ticks)));
  const lowest = Math.min(...originals.map(event => event.value)), highest = Math.max(...originals.map(event => event.value)), lower = minimumValue - lowest, upper = 1 - highest;
  const boundedDeltaValue = Math.max(lower, Math.min(upper, value));
  const proposedEvents = originals.map(event => ({ sourceEventId: event.id, tick: event.tick + boundedDeltaTicks,
    value: boundedDeltaValue === lower && event.value === lowest ? minimumValue : boundedDeltaValue === upper && event.value === highest ? 1 : event.value + boundedDeltaValue,
    channel: event.channel, ...(kind === 'control' ? { controller: clip.controls[event.id].controller } : {}) }));
  for (const event of proposedEvents) if (!Number.isSafeInteger(event.tick) || event.tick < 0 || !Number.isFinite(event.value) || event.value < minimumValue || event.value > 1) throw new Error('Proposed event exceeds Main timing or value bounds.');
  const byId = new Map(proposedEvents.map(event => [event.sourceEventId, event])), changedEventIds = ids.filter(id => events[id].tick !== byId.get(id)!.tick || events[id].value !== byId.get(id)!.value);
  const canonicalUpdates = order.filter(id => changedEventIds.includes(id)).map(sourceEventId => {
    const original = events[sourceEventId], proposed = byId.get(sourceEventId)!, changes: Partial<{ tick: number; value: number }> = {};
    if (proposed.tick !== original.tick) changes.tick = proposed.tick;
    if (proposed.value !== original.value) changes.value = proposed.value;
    if (!Number.isSafeInteger(original.revision + 1)) throw new Error('Changed event metadata exceeds exact bounds.');
    return { sourceEventId, changes };
  });
  if (!Number.isSafeInteger(clip.revision + canonicalUpdates.length)) throw new Error('Complete changed-event clip revision budget exceeds exact bounds.');
  return { clipId: clip.id, eventKind: kind, sourceEventIds: [...ids], deltaTicks: ticks, deltaValue: value, boundedDeltaTicks, boundedDeltaValue, proposedEvents,
    sourceStartTick: Math.min(...originals.map(event => event.tick)), sourceEndTick: Math.max(...originals.map(event => event.tick)), proposedStartTick: Math.min(...proposedEvents.map(event => event.tick)), proposedEndTick: Math.max(...proposedEvents.map(event => event.tick)),
    changedEventIds, changedCount: changedEventIds.length, canonicalUpdates, canonicalTouchedEventIds: canonicalUpdates.map(row => row.sourceEventId), canonicalTouchedEventCount: canonicalUpdates.length, canonicalClipRevisionIncrement: canonicalUpdates.length };
}


/** Duplicate explicit recorded notes through Main's canonical signed-offset semantic action. */
export const HumanVariantMidiNoteOffsetDuplicationContextSchema = HumanVariantMidiNotePhraseDuplicationContextSchema;
export type HumanVariantMidiNoteOffsetDuplicationContext = z.infer<typeof HumanVariantMidiNoteOffsetDuplicationContextSchema>;
export const HumanVariantMidiNoteOffsetDuplicationOriginalSchema = HumanVariantMidiNotePhraseDuplicationOriginalSchema;
export type HumanVariantMidiNoteOffsetDuplicationOriginal = z.infer<typeof HumanVariantMidiNoteOffsetDuplicationOriginalSchema>;
export const buildHumanVariantMidiNoteOffsetDuplicationContext = buildHumanVariantMidiNotePhraseDuplicationContext;
export const HumanVariantMidiNoteOffsetDuplicationNoteIdsSchema = HumanVariantMidiNotePhraseDuplicationNoteIdsSchema;
export const HumanVariantMidiNoteOffsetDuplicationOffsetTicksSchema = z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
export function isHumanVariantMidiNoteOffsetDuplicationEligible(context: HumanVariantMidiNoteOffsetDuplicationContext, track: HumanVariantSendEndpoint, clip: HumanVariantMidiNoteOffsetDuplicationOriginal, noteIds: string[]): boolean {
  if (!HumanVariantMidiNoteOffsetDuplicationNoteIdsSchema.safeParse(noteIds).success || (track.kind !== 'midi' && track.kind !== 'instrument') || clip.kind !== 'midi' || clip.trackId !== track.id
    || !Object.hasOwn(context.tracks, track.id) || !Object.hasOwn(context.clips, clip.id) || JSON.stringify(context.tracks[track.id]) !== JSON.stringify(track) || JSON.stringify(context.clips[clip.id]) !== JSON.stringify(clip) || track.clipIds.filter(id => id === clip.id).length !== 1
    || !Number.isSafeInteger(clip.startTick) || clip.startTick < 0 || !Number.isSafeInteger(clip.durationTicks) || clip.durationTicks < 1 || !Number.isSafeInteger(clip.startTick + clip.durationTicks)
    || !Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + 1)) return false;
  if (!completeMidiOrder(clip)
    || noteIds.some(id => !Object.hasOwn(clip.notes, id) || !Number.isSafeInteger(clip.notes[id].revision)) || clip.noteOrder.length + noteIds.length > 1_000_000) return false;
  if (Object.values(clip.notes).some(row => !Number.isSafeInteger(row.startTick) || row.startTick < 0 || !Number.isSafeInteger(row.durationTicks) || row.durationTicks < 1 || !Number.isSafeInteger(row.startTick + row.durationTicks))
    || Object.values(clip.controls).some(row => !Number.isSafeInteger(row.tick) || row.tick < 0) || Object.values(clip.pitchBends).some(row => !Number.isSafeInteger(row.tick) || row.tick < 0)) return false;
  const binding = clip.takeLaneId, memberships = Object.values(context.takeLanes).filter(row => row.clipIds.includes(clip.id));
  if (binding === undefined) return memberships.length === 0;
  const lane = context.takeLanes[binding];
  return track.kind === 'instrument' && Object.hasOwn(context.takeLanes, binding) && Boolean(lane && lane.trackId === track.id && memberships.length === 1 && memberships[0].id === binding && lane.clipIds.filter(id => id === clip.id).length === 1);
}


/** Values link each source to a new copy; Core owns transaction-derived new identities and metadata. */
export function humanVariantMidiNoteOffsetDuplicationPreview(clip: HumanVariantMidiNoteOffsetDuplicationOriginal, noteIds: string[], offsetTicks: number) {
  const ids = HumanVariantMidiNoteOffsetDuplicationNoteIdsSchema.parse(noteIds), offset = HumanVariantMidiNoteOffsetDuplicationOffsetTicksSchema.parse(offsetTicks);
  if (!Number.isSafeInteger(clip.revision) || !Number.isSafeInteger(clip.revision + 1) || ids.some(id => !Object.hasOwn(clip.notes, id)) || clip.noteOrder.length + ids.length > 1_000_000
    || clip.noteOrder.length !== Object.keys(clip.notes).length || new Set(clip.noteOrder).size !== clip.noteOrder.length || clip.noteOrder.some(id => !Object.hasOwn(clip.notes, id)) || Object.entries(clip.notes).some(([id, note]) => id !== note.id)) throw new Error('Choose complete recorded note identities, order and one safe clip revision step.');
  const notes = ids.map(id => clip.notes[id]);
  const proposedNotes = notes.map((note, index) => {
    if (note.id !== ids[index] || !Number.isSafeInteger(note.revision) || !Number.isSafeInteger(note.startTick) || note.startTick < 0 || !Number.isSafeInteger(note.durationTicks) || note.durationTicks < 1 || !Number.isSafeInteger(note.startTick + note.durationTicks)) throw new Error('Recorded source note timing and metadata must remain exact.');
    const startTick = note.startTick + offset;
    if (!Number.isSafeInteger(startTick) || startTick < 0 || !Number.isSafeInteger(startTick + note.durationTicks)) throw new Error('Every copied start and full end must remain within exact tick bounds.');
    return { sourceNoteId: note.id, ...musicalNoteValues(note), startTick };
  });
  return { clipId: clip.id, sourceNoteIds: [...ids], offsetTicks: offset, sourceStartTick: Math.min(...notes.map(note => note.startTick)), sourceEndTick: Math.max(...notes.map(note => note.startTick + note.durationTicks)),
    proposedStartTick: Math.min(...proposedNotes.map(note => note.startTick)), proposedEndTick: Math.max(...proposedNotes.map(note => note.startTick + note.durationTicks)), proposedNotes,
    duplicatedCount: ids.length, canonicalSourceNoteIds: [...ids], canonicalTouchedNoteCount: 0, canonicalNewNoteCount: ids.length, canonicalNewNoteRevision: 0, canonicalClipRevisionIncrement: 1 };
}


/** Remove explicit recorded automation points through Main's saved-order group deletion. */
export const HumanVariantAutomationPointGroupRemovalContextSchema = HumanVariantAutomationPointEditContextSchema;
export type HumanVariantAutomationPointGroupRemovalContext = z.infer<typeof HumanVariantAutomationPointGroupRemovalContextSchema>;
export const buildHumanVariantAutomationPointGroupRemovalContext = buildHumanVariantAutomationPointEditContext;
export const HumanVariantAutomationPointGroupRemovalPointIdsSchema = z.array(Id).min(1).max(512).refine(ids => new Set(ids).size === ids.length, 'Choose one to512 unique recorded automation point IDs.');
export function isHumanVariantAutomationPointGroupRemovalEligible(context: HumanVariantAutomationPointGroupRemovalContext, lane: HumanVariantAutomationLaneOriginal, pointIds: string[], includeSamplerZones = false): boolean {
  const original = HumanVariantAutomationLaneOriginalSchema.safeParse(lane), ids = HumanVariantAutomationPointGroupRemovalPointIdsSchema.safeParse(pointIds);
  return original.success && ids.success && (isHumanVariantAutomationPointEditEligible(context, original.data) || includeSamplerZones && isHumanVariantSamplerZonePointEditEligible(context, original.data)) && Number.isSafeInteger(original.data.revision) && Number.isSafeInteger(original.data.revision + ids.data.length)
    && ids.data.every(id => original.data.points.some(point => point.id === id));
}
/** Keep literal finite stored values, curves and optional tension; deletion introduces no normalization. */
export function humanVariantAutomationPointGroupRemovalPreview(lane: HumanVariantAutomationLaneOriginal, pointIds: string[]) {
  const original = HumanVariantAutomationLaneOriginalSchema.parse(lane), ids = HumanVariantAutomationPointGroupRemovalPointIdsSchema.parse(pointIds), points = new Map(original.points.map(point => [point.id, point])), selected = new Set(ids);
  if (!Number.isSafeInteger(original.revision) || !Number.isSafeInteger(original.revision + ids.length) || ids.some(id => !points.has(id))) throw new Error('Choose complete recorded points and a safe full lane revision budget.');
  const canonicalRemovedPointIds = original.pointOrder.filter(id => selected.has(id)), source = ids.map(id => points.get(id)!);
  const removedPoints = canonicalRemovedPointIds.map(sourcePointId => { const point = points.get(sourcePointId)!; return { sourcePointId, tick: point.tick, value: point.value, curve: point.curve, ...(point.tension === undefined ? {} : { tension: point.tension }) }; });
  const remainingPoints = original.points.filter(point => !selected.has(point.id)).map(point => ({ ...point })), remainingPointOrder = original.pointOrder.filter(id => !selected.has(id));
  return { laneId: original.id, sourcePointIds: [...ids], sourceStartTick: Math.min(...source.map(point => point.tick)), sourceEndTick: Math.max(...source.map(point => point.tick)),
    canonicalRemovedPointIds, removedPoints, removedPointOriginals: canonicalRemovedPointIds.map(id => ({ ...points.get(id)! })), removedCount: ids.length,
    remainingPoints, remainingPointOrder, remainingPointCount: remainingPoints.length, canonicalTouchedPointCount: 0, canonicalLaneRevisionIncrement: ids.length };
}


/** Captured normalized group movement follows Main's common bounds and ordered upserts. */
export const HumanVariantAutomationPointGroupMoveContextSchema = HumanVariantAutomationPointEditContextSchema;
export type HumanVariantAutomationPointGroupMoveContext = z.infer<typeof HumanVariantAutomationPointGroupMoveContextSchema>;
export const buildHumanVariantAutomationPointGroupMoveContext = buildHumanVariantAutomationPointEditContext;
export const HumanVariantAutomationPointGroupMovePointIdsSchema = HumanVariantAutomationPointGroupRemovalPointIdsSchema;
export const HumanVariantAutomationPointGroupMoveDeltaTicksSchema = z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
export const HumanVariantAutomationPointGroupMoveDeltaValueSchema = z.number().finite();
export function isHumanVariantAutomationPointGroupMoveEligible(context: HumanVariantAutomationPointGroupMoveContext, lane: HumanVariantAutomationLaneOriginal, pointIds: string[], includeSamplerZones = false): boolean {
  const original = HumanVariantAutomationLaneOriginalSchema.safeParse(lane), ids = HumanVariantAutomationPointGroupMovePointIdsSchema.safeParse(pointIds);
  if (!original.success || !ids.success || !(isHumanVariantAutomationPointEditEligible(context, original.data) || includeSamplerZones && isHumanVariantSamplerZonePointEditEligible(context, original.data))) return false;
  const points = ids.data.map(id => original.data.points.find(point => point.id === id));
  if (points.some(point => !point || point.value < 0 || point.value > 1) || new Set(points.map(point => point?.tick)).size !== ids.data.length) return false;
  const target = original.data.target, parameter = target.kind === 'device' ? context.devices.find(device => device.id === target.deviceId)?.parameters.find(row => row.key === target.parameterId)?.parameter : undefined;
  const scopedParameter = includeSamplerZones ? humanVariantSamplerZoneGainParameter(context, original.data.trackId, target) : undefined;
  return target.kind === 'track' || Boolean(scopedParameter ? scopedParameter.min <= scopedParameter.max : parameter && parameter.min <= parameter.max);
}
export function isHumanVariantAutomationPointGroupMoveValueDeltaAllowed(context: HumanVariantAutomationPointGroupMoveContext, lane: HumanVariantAutomationLaneOriginal, deltaValue: number, includeSamplerZones = false): boolean {
  if (deltaValue === 0 || lane.target.kind === 'track') return true;
  const target = lane.target;
  if (includeSamplerZones && target.samplerZoneId !== undefined) {
    const parameter = humanVariantSamplerZoneGainParameter(context, lane.trackId, target);
    return Boolean(parameter && parameter.max > parameter.min);
  }
  const parameter = context.devices.find(device => device.id === target.deviceId)?.parameters.find(row => row.key === target.parameterId)?.parameter;
  return Boolean(parameter && parameter.max > parameter.min);
}

export function humanVariantAutomationPointGroupMovePreview(context: HumanVariantAutomationPointGroupMoveContext, lane: HumanVariantAutomationLaneOriginal, pointIds: string[], deltaTicks: number, deltaValue: number, includeSamplerZones = false) {
  const original = HumanVariantAutomationLaneOriginalSchema.parse(lane), ids = HumanVariantAutomationPointGroupMovePointIdsSchema.parse(pointIds), ticks = HumanVariantAutomationPointGroupMoveDeltaTicksSchema.parse(deltaTicks), value = HumanVariantAutomationPointGroupMoveDeltaValueSchema.parse(deltaValue);
  if (!isHumanVariantAutomationPointGroupMoveEligible(context, original, ids, includeSamplerZones) || !isHumanVariantAutomationPointGroupMoveValueDeltaAllowed(context, original, value, includeSamplerZones)) throw new Error('Choose complete normalized recorded points; a fixed target needs an explicit zero value shift.');
  const points = new Map(original.points.map(point => [point.id, point])), selected = new Set(ids), canonical = original.pointOrder.filter(id => selected.has(id)).map(id => points.get(id)!);
  let minTick = -Number.MAX_SAFE_INTEGER, maxTick = Number.MAX_SAFE_INTEGER, minValue = -1, maxValue = 1;
  for (const point of canonical) {
    minTick = Math.max(minTick, -point.tick); maxTick = Math.min(maxTick, Number.MAX_SAFE_INTEGER - point.tick);
    minValue = Math.max(minValue, -point.value); maxValue = Math.min(maxValue, 1 - point.value);
  }
  const appliedDeltaTicks = Math.max(minTick, Math.min(maxTick, ticks)), appliedDeltaValue = Math.max(minValue, Math.min(maxValue, value));
  const proposed = canonical.map(point => ({ ...point, tick: point.tick + appliedDeltaTicks, value: Math.max(0, Math.min(1, point.value + appliedDeltaValue)) }));
  const occupied = new Set(original.points.filter(point => !selected.has(point.id)).map(point => point.tick));
  for (const point of proposed) {
    if (!Number.isSafeInteger(point.tick) || point.tick < 0 || !Number.isFinite(point.value) || point.value < 0 || point.value > 1 || occupied.has(point.tick)) throw new Error('Main group movement requires safe point timing/values and no proposed tick collisions.');
    occupied.add(point.tick);
  }
  const changed = proposed.filter(point => { const old = points.get(point.id)!; return point.tick !== old.tick || point.value !== old.value || point.curve !== old.curve || point.tension !== old.tension; });
  const forward = changed.some(point => point.tick > points.get(point.id)!.tick);
  changed.sort((a, b) => forward ? b.tick - a.tick : a.tick - b.tick);
  if (!Number.isSafeInteger(original.revision + changed.length) || changed.some(point => !Number.isSafeInteger(point.revision + 1))) throw new Error('The complete changed point and lane revision budget is unavailable.');
  const changedIds = new Set(changed.map(point => point.id)), proposedById = new Map(proposed.map(point => [point.id, point]));
  const resultPointOrder = [...original.pointOrder];
  if (changed.length) resultPointOrder.sort((a, b) => (proposedById.get(a) ?? points.get(a)!).tick - (proposedById.get(b) ?? points.get(b)!).tick);
  return { laneId: original.id, sourcePointIds: [...ids], requestedDeltaTicks: ticks, appliedDeltaTicks, requestedDeltaValue: value, appliedDeltaValue,
    sourceStartTick: Math.min(...canonical.map(point => point.tick)), sourceEndTick: Math.max(...canonical.map(point => point.tick)),
    proposedStartTick: Math.min(...proposed.map(point => point.tick)), proposedEndTick: Math.max(...proposed.map(point => point.tick)),
    proposedPoints: ids.map(sourcePointId => { const point = proposedById.get(sourcePointId)!; return { sourcePointId, tick: point.tick, value: point.value, curve: point.curve, ...(point.tension === undefined ? {} : { tension: point.tension }) }; }),
    changedPointIds: ids.filter(id => changedIds.has(id)), canonicalUpdatedPointIds: changed.map(point => point.id), canonicalPointUpdates: changed.map(point => ({ ...point })),
    resultPointOrder, selectedPointCount: ids.length, changedPointCount: changed.length, unchangedPointCount: original.points.length - changed.length,
    canonicalTouchedPointCount: changed.length, canonicalLaneRevisionIncrement: changed.length };
}


/** Main resolves these read-only transfer parameters; unsupported lanes remain explicit nulls. */
const HumanVariantAutomationTransferParameterSchema = z.custom<AutomationClipboard['parameter']>(value => {
  if (value === 'gainDb' || value === 'pan') return true;
  try { validateDeviceClipboardParameter(value); return true; } catch { return false; }
});
export const HumanVariantAutomationPointLaneCopyContextSchema = z.object({
  automation: HumanVariantAutomationPointEditContextSchema,
  transferTargets: z.array(z.object({ laneId: Id, parameter: HumanVariantAutomationTransferParameterSchema.nullable() }).strict()).max(100_000),
}).strict().refine(context => context.transferTargets.length === context.automation.lanes.length && context.transferTargets.every((row, index) => {
  const lane = context.automation.lanes[index];
  return row.laneId === lane.id && (row.parameter === null || (lane.target.kind === 'track' ? row.parameter === lane.target.parameter : typeof row.parameter !== 'string' && row.parameter.parameterId === lane.target.parameterId));
}), 'Capture exactly one Main transfer capability for each recorded lane in its complete order.');
export type HumanVariantAutomationPointLaneCopyContext = z.infer<typeof HumanVariantAutomationPointLaneCopyContextSchema>;
export const HumanVariantAutomationPointLaneCopyPointIdsSchema = HumanVariantAutomationPointGroupRemovalPointIdsSchema;
export const HumanVariantAutomationPointLaneCopyDestinationTickSchema = z.number().int().nonnegative().safe();
export function buildHumanVariantAutomationPointLaneCopyContext(project: AIMuseProject, resolveParameter: (lane: AIMuseProject['automationLanes'][string]) => AutomationClipboard['parameter'], includeSamplerZones = false): HumanVariantAutomationPointLaneCopyContext | undefined {
  const automation = buildHumanVariantAutomationPointEditContext(project, includeSamplerZones);
  if (!automation || typeof resolveParameter !== 'function') return undefined;
  const parsed = HumanVariantAutomationPointLaneCopyContextSchema.safeParse({ automation, transferTargets: automation.lanes.map(lane => {
    try { return { laneId: lane.id, parameter: resolveParameter(project.automationLanes[lane.id]) }; } catch { return { laneId: lane.id, parameter: null }; }
  }) });
  return parsed.success ? parsed.data : undefined;
}
function automationTransferRange(parameter: AutomationClipboard['parameter']) {
  return typeof parameter === 'string' ? parameter === 'gainDb' ? { min: -60, max: 12, unit: 'dB' } : { min: -1, max: 1, unit: 'Pan' }
    : { min: parameter.min, max: parameter.max, unit: DEVICE_AUTOMATION_CONTROLS[parameter.parameterId].unit };
}
export function humanVariantAutomationPointLaneCopyPhrase(context: HumanVariantAutomationPointLaneCopyContext, sourceLane: HumanVariantAutomationLaneOriginal, destinationLane: HumanVariantAutomationLaneOriginal, pointIds: string[], includeSamplerZones = false) {
  const source = HumanVariantAutomationLaneOriginalSchema.parse(sourceLane), destination = HumanVariantAutomationLaneOriginalSchema.parse(destinationLane), ids = HumanVariantAutomationPointLaneCopyPointIdsSchema.parse(pointIds);
  if (source.id === destination.id || !isHumanVariantAutomationPointGroupMoveEligible(context.automation, source, ids, includeSamplerZones) || !(isHumanVariantAutomationPointEditEligible(context.automation, destination) || includeSamplerZones && isHumanVariantSamplerZonePointEditEligible(context.automation, destination)) || !Number.isSafeInteger(destination.revision + ids.length)) throw new Error('Choose distinct complete compatible source/destination lanes, normalized distinct sources and a safe full destination lane budget.');
  const sourceParameter = context.transferTargets.find(row => row.laneId === source.id)?.parameter, destinationParameter = context.transferTargets.find(row => row.laneId === destination.id)?.parameter;
  if (!sourceParameter || !destinationParameter) throw new Error('Both recorded lanes need supported Main automation transfer parameters.');
  if (includeSamplerZones) for (const [lane, parameter] of [[source, sourceParameter], [destination, destinationParameter]] as const) {
    if (lane.target.kind !== 'device' || lane.target.samplerZoneId === undefined) continue;
    const native = humanVariantSamplerZoneGainParameter(context.automation, lane.trackId, lane.target);
    if (!native || typeof parameter === 'string' || parameter.deviceKind !== 'sampler' || parameter.parameterId !== 'gain' || parameter.min !== native.min || parameter.max !== native.max) throw new Error('Scoped transfer needs the complete fixed native zone gain capability.');
  }
  const points = new Map(source.points.map(point => [point.id, point])), selected = new Set(ids), canonicalSourcePointIds = source.pointOrder.filter(id => selected.has(id)), originals = canonicalSourcePointIds.map(id => points.get(id)!);
  const sourceStartTick = Math.min(...originals.map(point => point.tick)), sourceEndTick = Math.max(...originals.map(point => point.tick));
  const clipboard = validateAutomationClipboard({ format: 'aimuse-automation', version: typeof sourceParameter === 'string' ? 1 : 2, ppq: 960, parameter: sourceParameter,
    points: originals.map(point => ({ tick: point.tick - sourceStartTick, value: point.value, curve: point.curve, ...(point.tension === undefined ? {} : { tension: point.tension }) })) });
  let converted = clipboard.points;
  if (clipboard.version === 1) {
    if (clipboard.parameter !== destinationParameter) throw new Error('Track automation transfer requires the same recorded track parameter.');
  } else {
    if (typeof destinationParameter === 'string') throw new Error('Device automation transfer requires a matching device parameter.');
    const from = clipboard.parameter, to = validateDeviceClipboardParameter(destinationParameter);
    if (from.parameterId !== to.parameterId || DEVICE_AUTOMATION_CONTROLS[from.parameterId].unit !== DEVICE_AUTOMATION_CONTROLS[to.parameterId].unit) throw new Error('Device automation transfer requires matching parameters and native units.');
    if (from.min !== to.min || from.max !== to.max) converted = clipboard.points.map(point => {
      const native = point.value === 1 ? from.max : from.min + point.value * (from.max - from.min);
      if (native < to.min || native > to.max) throw new Error('Copied native values exceed the complete destination range. No points were copied.');
      return { ...point, value: to.min === to.max ? 0 : (native - to.min) / (to.max - to.min) };
    });
  }
  const sourceRange = automationTransferRange(sourceParameter), destinationRange = automationTransferRange(destinationParameter);
  return { source, destination, sourcePointIds: [...ids], canonicalSourcePointIds, sourceParameter, destinationParameter, sourceRange, destinationRange, clipboardVersion: clipboard.version, sourceStartTick, sourceEndTick,
    canonicalConvertedPoints: converted.map((point, index) => ({ sourcePointId: canonicalSourcePointIds[index], ...point })) };
}
export function isHumanVariantAutomationPointLaneCopyEligible(context: HumanVariantAutomationPointLaneCopyContext, sourceLane: HumanVariantAutomationLaneOriginal, destinationLane: HumanVariantAutomationLaneOriginal, pointIds: string[], includeSamplerZones = false): boolean {
  try { humanVariantAutomationPointLaneCopyPhrase(context, sourceLane, destinationLane, pointIds, includeSamplerZones); return true; } catch { return false; }
}
export function humanVariantAutomationPointLaneCopyPreview(context: HumanVariantAutomationPointLaneCopyContext, sourceLane: HumanVariantAutomationLaneOriginal, destinationLane: HumanVariantAutomationLaneOriginal, pointIds: string[], destinationTick: number, includeSamplerZones = false) {
  const phrase = humanVariantAutomationPointLaneCopyPhrase(context, sourceLane, destinationLane, pointIds, includeSamplerZones), destination = HumanVariantAutomationPointLaneCopyDestinationTickSchema.parse(destinationTick);
  const span = phrase.sourceEndTick - phrase.sourceStartTick, maximumDestinationTick = Number.MAX_SAFE_INTEGER - span;
  if (destination > maximumDestinationTick) throw new Error('The complete copied span must fit within exact destination tick bounds.');
  const occupied = new Set(phrase.destination.points.map(point => point.tick));
  const canonicalProposedPoints = phrase.canonicalConvertedPoints.map(point => {
    const tick = destination + point.tick;
    if (!Number.isSafeInteger(tick) || !Number.isFinite(point.value) || point.value < 0 || point.value > 1 || occupied.has(tick)) throw new Error('Every converted point needs a safe free target tick and a normalized value.');
    occupied.add(tick); return { ...point, tick };
  });
  const bySource = new Map(canonicalProposedPoints.map(point => [point.sourcePointId, point])), sources = new Map(phrase.source.points.map(point => [point.id, point])), destinationPoints = new Map(phrase.destination.points.map(point => [point.id, point]));
  const ordered = [
    ...phrase.destination.pointOrder.map(pointId => ({ tick: destinationPoints.get(pointId)!.tick, role: { kind: 'recorded' as const, pointId } })),
    ...canonicalProposedPoints.map(point => ({ tick: point.tick, role: { kind: 'copy' as const, sourcePointId: point.sourcePointId } })),
  ].sort((a, b) => a.tick - b.tick);
  return { sourceLaneId: phrase.source.id, destinationLaneId: phrase.destination.id, sourcePointIds: phrase.sourcePointIds, canonicalSourcePointIds: phrase.canonicalSourcePointIds,
    sourceParameter: phrase.sourceParameter, destinationParameter: phrase.destinationParameter, sourceRange: phrase.sourceRange, destinationRange: phrase.destinationRange, clipboardVersion: phrase.clipboardVersion,
    sourceStartTick: phrase.sourceStartTick, sourceEndTick: phrase.sourceEndTick, destinationTick: destination, maximumDestinationTick, proposedStartTick: destination, proposedEndTick: destination + span,
    proposedPoints: phrase.sourcePointIds.map(sourcePointId => ({ ...bySource.get(sourcePointId)! })), canonicalProposedPoints,
    linkedValues: phrase.sourcePointIds.map(sourcePointId => { const source = sources.get(sourcePointId)!, proposed = bySource.get(sourcePointId)!;
      return { sourcePointId, sourceNormalizedValue: source.value, sourceNativeValue: source.value === 1 ? phrase.sourceRange.max : phrase.sourceRange.min + source.value * (phrase.sourceRange.max - phrase.sourceRange.min),
        destinationNormalizedValue: proposed.value, destinationNativeValue: proposed.value === 1 ? phrase.destinationRange.max : phrase.destinationRange.min + proposed.value * (phrase.destinationRange.max - phrase.destinationRange.min) }; }),
    resultPointOrderRoles: ordered.map(row => row.role), copiedPointCount: phrase.sourcePointIds.length, unchangedSourcePointCount: phrase.source.points.length,
    unchangedDestinationPointCount: phrase.destination.points.length, canonicalTouchedPointCount: 0, canonicalNewPointCount: phrase.sourcePointIds.length, canonicalNewPointRevision: 0, canonicalDestinationLaneRevisionIncrement: phrase.sourcePointIds.length };
}

/** Captured time/value scaling follows Main's rounded offsets and native center. */
export const HumanVariantAutomationPointGroupScaleContextSchema = HumanVariantAutomationPointEditContextSchema;
export type HumanVariantAutomationPointGroupScaleContext = z.infer<typeof HumanVariantAutomationPointGroupScaleContextSchema>;
export const buildHumanVariantAutomationPointGroupScaleContext = buildHumanVariantAutomationPointEditContext;
export const HumanVariantAutomationPointGroupScalePointIdsSchema = HumanVariantAutomationPointGroupRemovalPointIdsSchema;
export const HumanVariantAutomationPointGroupScaleSettingsSchema = z.object({
  startTick: z.number().int().nonnegative().safe(), timeScale: z.number().finite().positive(), valueScale: z.number().finite(), valueCenter: z.number().finite(),
}).strict();
export type HumanVariantAutomationPointGroupScaleSettings = z.infer<typeof HumanVariantAutomationPointGroupScaleSettingsSchema>;
export function humanVariantAutomationPointGroupScaleRange(context: HumanVariantAutomationPointGroupScaleContext, lane: HumanVariantAutomationLaneOriginal, includeSamplerZones = false) {
  if (lane.target.kind === 'device' && lane.target.samplerZoneId !== undefined) {
    const parameter = includeSamplerZones ? humanVariantSamplerZoneGainParameter(context, lane.trackId, lane.target) : undefined;
    if (!parameter) throw new Error('Sampler zone automation native-value editing is unavailable in this Variant editor.');
    return { min: parameter.min, max: parameter.max, unit: parameter.unit };
  }
  if (lane.target.kind === 'track') return lane.target.parameter === 'gainDb' ? { min: -60, max: 12, unit: 'dB' } : { min: -1, max: 1, unit: 'Pan' };
  const target = lane.target, parameter = context.devices.find(device => device.id === target.deviceId)?.parameters.find(row => row.key === target.parameterId)?.parameter;
  if (!parameter || !Number.isFinite(parameter.min) || !Number.isFinite(parameter.max) || parameter.min > parameter.max) throw new Error('Capture an available declared automation range before scaling.');
  return { min: parameter.min, max: parameter.max, unit: parameter.unit ?? '' };
}
export function isHumanVariantAutomationPointGroupScaleEligible(context: HumanVariantAutomationPointGroupScaleContext, lane: HumanVariantAutomationLaneOriginal, pointIds: string[], includeSamplerZones = false): boolean {
  if (!isHumanVariantAutomationPointGroupMoveEligible(context, lane, pointIds, includeSamplerZones)) return false;
  try { humanVariantAutomationPointGroupScaleRange(context, lane, includeSamplerZones); return true; } catch { return false; }
}
export function humanVariantAutomationPointGroupScalePreview(context: HumanVariantAutomationPointGroupScaleContext, lane: HumanVariantAutomationLaneOriginal, pointIds: string[], settings: HumanVariantAutomationPointGroupScaleSettings, includeSamplerZones = false) {
  const original = HumanVariantAutomationLaneOriginalSchema.parse(lane), ids = HumanVariantAutomationPointGroupScalePointIdsSchema.parse(pointIds), authored = HumanVariantAutomationPointGroupScaleSettingsSchema.parse(settings);
  if (!isHumanVariantAutomationPointGroupScaleEligible(context, original, ids, includeSamplerZones)) throw new Error('Choose complete normalized distinct source points and an available declared target range.');
  const range = humanVariantAutomationPointGroupScaleRange(context, original, includeSamplerZones), { min, max } = range;
  // Main reads the explicitly authored finite scalars through its text draft, including signed zero.
  const start = Number(String(authored.startTick)), time = Number(String(authored.timeScale)), scale = Number(String(authored.valueScale)), center = Number(String(authored.valueCenter));
  if (center < min || center > max) throw new Error('Choose a native value center within the complete captured range.');
  const origin = min === max ? 0 : (center - min) / (max - min), points = new Map(original.points.map(point => [point.id, point])), selected = new Set(ids);
  const sources = ids.map(id => points.get(id)!), sourceStartTick = Math.min(...sources.map(point => point.tick)), sourceEndTick = Math.max(...sources.map(point => point.tick));
  const proposed = sources.map(point => {
    const distance = (point.tick - sourceStartTick) * time;
    if (!Number.isFinite(distance) || distance > Number.MAX_SAFE_INTEGER) throw new Error('The full scaled relative timing exceeds exact tick bounds.');
    const offset = Math.round(distance);
    if (offset > Number.MAX_SAFE_INTEGER - start) throw new Error('The complete rounded scaled span exceeds exact tick bounds.');
    const value = scale === 1 || min === max ? point.value : origin + (point.value - origin) * scale;
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error('Scaled values must remain finite and normalized; scaling does not clamp.');
    return { ...point, tick: start + offset, value };
  });
  const changed = proposed.filter(point => point.tick !== points.get(point.id)!.tick || point.value !== points.get(point.id)!.value);
  // Main's identity shortcut avoids history and unrelated stored-overlap validation.
  if (changed.length) {
    if (new Set(proposed.map(point => point.tick)).size !== proposed.length) throw new Error('Rounded time scaling collapses selected points onto the same tick.');
    const occupied = new Set(original.points.filter(point => !selected.has(point.id)).map(point => point.tick));
    for (const point of proposed) {
      if (occupied.has(point.tick)) throw new Error('A recorded point already occupies a proposed scaled tick.');
      occupied.add(point.tick);
    }
    const forward = changed.some(point => point.tick > points.get(point.id)!.tick);
    changed.sort((a, b) => forward ? b.tick - a.tick : a.tick - b.tick);
    if (!Number.isSafeInteger(original.revision + changed.length) || changed.some(point => !Number.isSafeInteger(point.revision + 1))) throw new Error('The full changed-point and lane revision budget is unavailable.');
  }
  const proposedById = new Map(proposed.map(point => [point.id, point])), changedIds = new Set(changed.map(point => point.id)), resultPointOrder = [...original.pointOrder];
  if (changed.length) resultPointOrder.sort((a, b) => (proposedById.get(a) ?? points.get(a)!).tick - (proposedById.get(b) ?? points.get(b)!).tick);
  return { laneId: original.id, sourcePointIds: [...ids], canonicalSourcePointIds: original.pointOrder.filter(id => selected.has(id)), settings: { ...authored }, range: { ...range },
    sourceStartTick, sourceEndTick, proposedStartTick: Math.min(...proposed.map(point => point.tick)), proposedEndTick: Math.max(...proposed.map(point => point.tick)),
    proposedPoints: ids.map(sourcePointId => { const point = proposedById.get(sourcePointId)!; return { sourcePointId, tick: point.tick, value: point.value, curve: point.curve, ...(point.tension === undefined ? {} : { tension: point.tension }) }; }),
    changedPointIds: ids.filter(id => changedIds.has(id)), changedPointCount: changed.length, unchangedPointCount: original.points.length - changed.length,
    canonicalUpdatedPointIds: changed.map(point => point.id), canonicalPointUpdates: changed.map(point => ({ ...point })), canonicalTouchedPointCount: changed.length, canonicalLaneRevisionIncrement: changed.length, resultPointOrder };
}

/** Explicit same-lane copies use Main's saved-order phrase and authored absolute start. */
export const HumanVariantAutomationPointGroupDuplicationContextSchema = HumanVariantAutomationPointEditContextSchema;
export type HumanVariantAutomationPointGroupDuplicationContext = z.infer<typeof HumanVariantAutomationPointGroupDuplicationContextSchema>;
export const buildHumanVariantAutomationPointGroupDuplicationContext = buildHumanVariantAutomationPointEditContext;
export const HumanVariantAutomationPointGroupDuplicationPointIdsSchema = HumanVariantAutomationPointGroupRemovalPointIdsSchema;
export const HumanVariantAutomationPointGroupDuplicationDestinationTickSchema = z.number().int().nonnegative().safe();
export function isHumanVariantAutomationPointGroupDuplicationEligible(context: HumanVariantAutomationPointGroupDuplicationContext, lane: HumanVariantAutomationLaneOriginal, pointIds: string[], includeSamplerZones = false): boolean {
  if (isHumanVariantAutomationPointGroupMoveEligible(context, lane, pointIds)) return Number.isSafeInteger(lane.revision + pointIds.length);
  if (!includeSamplerZones || !isHumanVariantSamplerZonePointEditEligible(context, lane)) return false;
  const ids = HumanVariantAutomationPointGroupDuplicationPointIdsSchema.safeParse(pointIds);
  if (!ids.success) return false;
  const points = ids.data.map(id => lane.points.find(point => point.id === id));
  return points.every(point => point !== undefined) && new Set(points.map(point => point?.tick)).size === ids.data.length && Number.isSafeInteger(lane.revision + ids.data.length);
}
/** Role-based saved order keeps future server identities distinct from recorded source IDs. */
export function humanVariantAutomationPointGroupDuplicationPreview(context: HumanVariantAutomationPointGroupDuplicationContext, lane: HumanVariantAutomationLaneOriginal, pointIds: string[], destinationTick: number, includeSamplerZones = false) {
  const original = HumanVariantAutomationLaneOriginalSchema.parse(lane), ids = HumanVariantAutomationPointGroupDuplicationPointIdsSchema.parse(pointIds), destination = HumanVariantAutomationPointGroupDuplicationDestinationTickSchema.parse(destinationTick);
  if (!isHumanVariantAutomationPointGroupDuplicationEligible(context, original, ids, includeSamplerZones)) throw new Error('Choose complete normalized distinct source points, a compatible recorded target and a safe full lane revision budget.');
  const points = new Map(original.points.map(point => [point.id, point])), selected = new Set(ids), canonicalSourcePointIds = original.pointOrder.filter(id => selected.has(id));
  const sources = canonicalSourcePointIds.map(id => points.get(id)!), sourceStartTick = Math.min(...sources.map(point => point.tick)), sourceEndTick = Math.max(...sources.map(point => point.tick));
  const span = sourceEndTick - sourceStartTick, maximumDestinationTick = Number.MAX_SAFE_INTEGER - span;
  if (destination > maximumDestinationTick) throw new Error('The complete copied span must fit within exact tick bounds.');
  const occupied = new Set(original.points.map(point => point.tick));
  const canonicalProposedPoints = sources.map(point => {
    const tick = destination + (point.tick - sourceStartTick);
    if (occupied.has(tick)) throw new Error('A recorded point already occupies a proposed copy tick. Choose another absolute destination.');
    occupied.add(tick);
    return { sourcePointId: point.id, tick, value: point.value, curve: point.curve, ...(point.tension === undefined ? {} : { tension: point.tension }) };
  });
  const proposedBySource = new Map(canonicalProposedPoints.map(point => [point.sourcePointId, point]));
  const ordered = [
    ...original.pointOrder.map(pointId => ({ tick: points.get(pointId)!.tick, role: { kind: 'recorded' as const, pointId } })),
    ...canonicalProposedPoints.map(point => ({ tick: point.tick, role: { kind: 'copy' as const, sourcePointId: point.sourcePointId } })),
  ].sort((a, b) => a.tick - b.tick);
  return { laneId: original.id, sourcePointIds: [...ids], canonicalSourcePointIds, destinationTick: destination, maximumDestinationTick,
    sourceStartTick, sourceEndTick, proposedStartTick: destination, proposedEndTick: destination + span,
    proposedPoints: ids.map(id => ({ ...proposedBySource.get(id)! })), canonicalProposedPoints, resultPointOrderRoles: ordered.map(row => row.role),
    duplicatedPointCount: ids.length, untouchedRecordedPointCount: original.points.length, canonicalTouchedPointCount: 0,
    canonicalNewPointCount: ids.length, canonicalNewPointRevision: 0, canonicalLaneRevisionIncrement: ids.length };
}

/** Group property edits retain Main's explicit primary field and changed-only upserts. */
export const HumanVariantAutomationPointGroupPropertyContextSchema = HumanVariantAutomationPointEditContextSchema;
export type HumanVariantAutomationPointGroupPropertyContext = z.infer<typeof HumanVariantAutomationPointGroupPropertyContextSchema>;
export const buildHumanVariantAutomationPointGroupPropertyContext = buildHumanVariantAutomationPointEditContext;
export const HumanVariantAutomationPointGroupPropertyPointIdsSchema = HumanVariantAutomationPointGroupRemovalPointIdsSchema;
export const HumanVariantAutomationPointGroupPropertyPrimaryIdSchema = HumanVariantAutomationPointOriginalSchema.shape.id;
export const HumanVariantAutomationPointGroupPropertyChangeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('curve'), value: HumanVariantAutomationPointValueSchema.shape.curve }).strict(),
  z.object({ kind: z.literal('tension'), value: HumanVariantAutomationPointValueSchema.shape.tension.unwrap() }).strict(),
]);
export type HumanVariantAutomationPointGroupPropertyChange = z.infer<typeof HumanVariantAutomationPointGroupPropertyChangeSchema>;
export function isHumanVariantAutomationPointGroupPropertyEligible(context: HumanVariantAutomationPointGroupPropertyContext, lane: HumanVariantAutomationLaneOriginal, pointIds: string[], primaryPointId: string, includeSamplerZones = false): boolean {
  if (!HumanVariantAutomationPointGroupPropertyPrimaryIdSchema.safeParse(primaryPointId).success || !pointIds.includes(primaryPointId)) return false;
  if (isHumanVariantAutomationPointGroupMoveEligible(context, lane, pointIds)) return true;
  if (!includeSamplerZones || !isHumanVariantSamplerZonePointEditEligible(context, lane)) return false;
  const ids = HumanVariantAutomationPointGroupPropertyPointIdsSchema.safeParse(pointIds);
  if (!ids.success) return false;
  const points = ids.data.map(id => lane.points.find(point => point.id === id));
  return points.every(point => point !== undefined) && new Set(points.map(point => point?.tick)).size === ids.data.length;
}
export function humanVariantAutomationPointGroupPropertyPreview(context: HumanVariantAutomationPointGroupPropertyContext, lane: HumanVariantAutomationLaneOriginal, pointIds: string[], primaryPointId: string, change: HumanVariantAutomationPointGroupPropertyChange, includeSamplerZones = false) {
  const original = HumanVariantAutomationLaneOriginalSchema.parse(lane), ids = HumanVariantAutomationPointGroupPropertyPointIdsSchema.parse(pointIds), primaryId = HumanVariantAutomationPointGroupPropertyPrimaryIdSchema.parse(primaryPointId), setting = HumanVariantAutomationPointGroupPropertyChangeSchema.parse(change);
  if (!isHumanVariantAutomationPointGroupPropertyEligible(context, original, ids, primaryId, includeSamplerZones)) throw new Error('Choose complete normalized recorded points and an explicit primary within the selection.');
  const points = new Map(original.points.map(point => [point.id, point])), primary = points.get(primaryId)!;
  if (setting.kind === 'tension' && primary.curve !== 'bezier') throw new Error('Tension is available only for an explicitly captured bezier primary point.');
  const selected = new Set(ids), moved = new Map<string, { tick: number; value: number }>();
  if (includeSamplerZones && original.target.kind === 'device' && original.target.samplerZoneId !== undefined) {
    const occupied = new Set(original.points.filter(point => !selected.has(point.id)).map(point => point.tick));
    for (const id of original.pointOrder.filter(id => selected.has(id))) {
      const point = points.get(id)!;
      if (!Number.isSafeInteger(point.tick) || point.tick < 0 || !Number.isFinite(point.value) || point.value < 0 || point.value > 1 || occupied.has(point.tick)) throw new Error('Group properties require safe original timing and no selected tick collisions.');
      occupied.add(point.tick); moved.set(id, { tick: point.tick, value: point.value });
    }
  } else {
    const movement = humanVariantAutomationPointGroupMovePreview(context, original, ids, 0, 0);
    for (const point of movement.proposedPoints) moved.set(point.sourcePointId, point);
  }
  const proposed = original.pointOrder.filter(id => selected.has(id)).map(id => {
    const source = points.get(id)!, bounded = moved.get(id)!;
    return { ...source, tick: bounded.tick, value: bounded.value, ...(setting.kind === 'curve' ? { curve: setting.value } : { tension: setting.value }) };
  });
  const changed = proposed.filter(point => { const old = points.get(point.id)!; return point.tick !== old.tick || point.value !== old.value || point.curve !== old.curve || point.tension !== old.tension; });
  changed.sort((a, b) => a.tick - b.tick);
  if (!Number.isSafeInteger(original.revision + changed.length) || changed.some(point => !Number.isSafeInteger(point.revision + 1))) throw new Error('The complete changed point and lane revision budget is unavailable.');
  const changedIds = new Set(changed.map(point => point.id)), proposedById = new Map(proposed.map(point => [point.id, point])), resultPointOrder = [...original.pointOrder];
  if (changed.length) resultPointOrder.sort((a, b) => points.get(a)!.tick - points.get(b)!.tick);
  return { laneId: original.id, sourcePointIds: [...ids], primaryPointId: primaryId, change: { ...setting },
    sourceStartTick: Math.min(...proposed.map(point => point.tick)), sourceEndTick: Math.max(...proposed.map(point => point.tick)),
    proposedPoints: ids.map(sourcePointId => { const point = proposedById.get(sourcePointId)!; return { sourcePointId, tick: point.tick, value: point.value, curve: point.curve, ...(point.tension === undefined ? {} : { tension: point.tension }) }; }),
    changedPointIds: ids.filter(id => changedIds.has(id)), canonicalUpdatedPointIds: changed.map(point => point.id), canonicalPointUpdates: changed.map(point => ({ ...point })),
    resultPointOrder, selectedPointCount: ids.length, changedPointCount: changed.length, unchangedPointCount: original.points.length - changed.length, canonicalTouchedPointCount: changed.length, canonicalLaneRevisionIncrement: changed.length };
}

/** Complete recorded SFX deliverables, in own-map order; no rendering or export. */
export const HumanVariantSfxDeliverableOriginalSchema = AIMuseProjectSchema.shape.sfxDeliverables.valueType;
export type HumanVariantSfxDeliverableOriginal = z.infer<typeof HumanVariantSfxDeliverableOriginalSchema>;
export const HumanVariantSfxDeliverableLoopEndSampleSchema = HumanVariantSfxDeliverableOriginalSchema.shape.loopEndSample.unwrap().min(1).max(Number.MAX_SAFE_INTEGER);
export const HumanVariantSfxDeliverableLoopStartSampleSchema = HumanVariantSfxDeliverableOriginalSchema.shape.loopStartSample.unwrap().max(Number.MAX_SAFE_INTEGER - 1);
export const HumanVariantSfxDeliverableSeamlessLoopSchema = HumanVariantSfxDeliverableOriginalSchema.shape.seamlessLoop;
export const HumanVariantSfxDeliverableEndTickSchema = HumanVariantSfxDeliverableOriginalSchema.shape.endTick.max(Number.MAX_SAFE_INTEGER);
export const HumanVariantSfxDeliverableStartTickSchema = HumanVariantSfxDeliverableOriginalSchema.shape.startTick.max(Number.MAX_SAFE_INTEGER - 1);
export const HumanVariantSfxDeliverableTagsSchema = HumanVariantSfxDeliverableOriginalSchema.shape.tags.refine(tags => tags.every(tag => tag !== '' && tag === tag.trim() && !tag.includes(',')), 'Use normalized comma-separated tags.');
export const HumanVariantSfxDeliverableTagsInputSchema = z.string().transform(value => value.split(',').map(tag => tag.trim()).filter(Boolean)).pipe(HumanVariantSfxDeliverableTagsSchema);
export const HumanVariantSfxDeliverableTailSchema = HumanVariantSfxDeliverableOriginalSchema.shape.tailMilliseconds;
export const HumanVariantSfxDeliverableSeedSchema = HumanVariantSfxDeliverableOriginalSchema.shape.variation.shape.seed.min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
export const HumanVariantSfxDeliverableTimingRangeSchema = HumanVariantSfxDeliverableOriginalSchema.shape.variation.shape.timingRangeMilliseconds;
export const HumanVariantSfxDeliverableGainRangeSchema = HumanVariantSfxDeliverableOriginalSchema.shape.variation.shape.gainRangeDb;
export const HumanVariantSfxDeliverablePitchRangeSchema = HumanVariantSfxDeliverableOriginalSchema.shape.variation.shape.pitchRangeSemitones;
export const HumanVariantSfxDeliverableNamingTemplateSchema = z.string().trim().pipe(HumanVariantSfxDeliverableOriginalSchema.shape.namingTemplate);
export const HumanVariantSfxDeliverableTargetLufsSchema = HumanVariantSfxDeliverableOriginalSchema.shape.targetLufs;
/** WAV is the currently supported authored format, matching the Main SFX control. */
export const HumanVariantSfxDeliverableExportFormatSchema = z.literal('wav');
export const HumanVariantSfxDeliverableVariantCountSchema = HumanVariantSfxDeliverableOriginalSchema.shape.variantCount;
export const HumanVariantSfxDeliverableNameSchema = z.string().trim().pipe(HumanVariantSfxDeliverableOriginalSchema.shape.name);
export const HumanVariantSfxDeliverableEditContextSchema = z.object({
  deliverables: z.array(HumanVariantSfxDeliverableOriginalSchema).max(100_000),
}).strict().refine(context => new Set(context.deliverables.map(deliverable => deliverable.id)).size === context.deliverables.length, 'Recorded SFX deliverable identities must be distinct.');
export type HumanVariantSfxDeliverableEditContext = z.infer<typeof HumanVariantSfxDeliverableEditContextSchema>;
export function buildHumanVariantSfxDeliverableEditContext(project: AIMuseProject): HumanVariantSfxDeliverableEditContext | undefined {
  const deliverables: HumanVariantSfxDeliverableOriginal[] = [];
  for (const [id, original] of Object.entries(project.sfxDeliverables)) {
    const parsed = HumanVariantSfxDeliverableOriginalSchema.safeParse(original);
    if (!parsed.success || parsed.data.id !== id) return undefined;
    deliverables.push(parsed.data);
  }
  const parsed = HumanVariantSfxDeliverableEditContextSchema.safeParse({ deliverables });
  return parsed.success ? structuredClone(parsed.data) : undefined;
}

export const HumanVariantSfxDeliverableCreationValueSchema = z.object({
  name: HumanVariantSfxDeliverableNameSchema,
  startTick: HumanVariantSfxDeliverableStartTickSchema,
  endTick: HumanVariantSfxDeliverableEndTickSchema,
}).strict().refine(value => value.startTick < value.endTick, 'Use a safe positive SFX deliverable range.');
export type HumanVariantSfxDeliverableCreationValue = z.infer<typeof HumanVariantSfxDeliverableCreationValueSchema>;
export type HumanVariantSfxDeliverableCreationDefaults = Pick<HumanVariantSfxDeliverableOriginal, 'name' | 'variantCount' | 'tags' | 'seamlessLoop' | 'tailMilliseconds' | 'variation' | 'targetLufs' | 'namingTemplate' | 'exportFormat'>;
export function buildHumanVariantSfxDeliverableCreationDefaults(context: HumanVariantSfxDeliverableEditContext): HumanVariantSfxDeliverableCreationDefaults | undefined {
  const parsed = HumanVariantSfxDeliverableEditContextSchema.safeParse(context);
  if (!parsed.success || parsed.data.deliverables.length >= 100_000) return undefined;
  const number = parsed.data.deliverables.length + 1;
  return { name: 'SFX ' + number, variantCount: 3, tags: [], seamlessLoop: false, tailMilliseconds: 200,
    variation: { seed: number, pitchRangeSemitones: 1, gainRangeDb: 1.5, timingRangeMilliseconds: 12 },
    targetLufs: -16, namingTemplate: '{project}_{name}_{index}', exportFormat: 'wav' };
}

export const HumanVariantSfxDeliverableCustomLoopRangeSchema = z.boolean();
export const HumanVariantSfxDeliverableLoopRangeEditContextSchema = z.object({
  deliverables: z.array(HumanVariantSfxDeliverableOriginalSchema).max(100_000),
  frameRanges: z.array(z.object({ deliverableId: HumanVariantSfxDeliverableOriginalSchema.shape.id, initializationFrameCount: z.number().int().min(1).safe().nullable() }).strict()).max(100_000),
}).strict().refine(context => new Set(context.deliverables.map(row => row.id)).size === context.deliverables.length
  && context.frameRanges.length === context.deliverables.length && context.frameRanges.every((range, index) => range.deliverableId === context.deliverables[index].id), 'Every complete original needs its ordered observed frame range.');
export type HumanVariantSfxDeliverableLoopRangeEditContext = z.infer<typeof HumanVariantSfxDeliverableLoopRangeEditContextSchema>;
export function buildHumanVariantSfxDeliverableLoopRangeEditContext(project: AIMuseProject): HumanVariantSfxDeliverableLoopRangeEditContext | undefined {
  const originals = buildHumanVariantSfxDeliverableEditContext(project);
  if (!originals) return undefined;
  const frameRanges = originals.deliverables.map(row => {
    let initializationFrameCount: number | null = null;
    try {
      const frames = ticksToSamples(project, row.endTick) - ticksToSamples(project, row.startTick);
      if (Number.isSafeInteger(frames) && frames > 0) initializationFrameCount = frames;
    } catch { /* Unavailable initialization never prevents removing existing valid custom bounds. */ }
    return { deliverableId: row.id, initializationFrameCount };
  });
  const parsed = HumanVariantSfxDeliverableLoopRangeEditContextSchema.safeParse({ deliverables: originals.deliverables, frameRanges });
  return parsed.success ? structuredClone(parsed.data) : undefined;
}

export const HumanVariantSoundFontLibrarySelectionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('bundled'), library: HumanVariantBundledSoundFontLibrarySchema }).strict(),
  z.object({ kind: z.literal('imported'), library: HumanVariantImportedSoundFontLibraryOriginalSchema }).strict(),
]);
export type HumanVariantSoundFontLibrarySelection = z.infer<typeof HumanVariantSoundFontLibrarySelectionSchema>;
export const HumanVariantSoundFontLibraryEditContextSchema = z.object({
  deviceContext: HumanVariantDeviceBypassEditContextSchema, bundledLibrary: HumanVariantBundledSoundFontLibrarySchema,
  importedLibraries: z.array(HumanVariantImportedSoundFontLibraryOriginalSchema).max(100_000),
}).strict().refine(context => new Set(context.importedLibraries.map(library => library.id)).size === context.importedLibraries.length
  && humanVariantImportedSoundFontLibraryIds(context.deviceContext).every(id => context.importedLibraries.some(library => library.id === id))
  && JSON.stringify(context.bundledLibrary) === JSON.stringify(buildHumanVariantSoundFontPresetEditContext(context.deviceContext)?.library),
  'SoundFont library capture needs the fixed bundled descriptor and distinct complete recorded imported libraries.');
export type HumanVariantSoundFontLibraryEditContext = z.infer<typeof HumanVariantSoundFontLibraryEditContextSchema>;
export function buildHumanVariantSoundFontLibraryEditContext(project: AIMuseProject): HumanVariantSoundFontLibraryEditContext | undefined {
  const deviceContext = buildHumanVariantDeviceBypassEditContext(project), bundled = deviceContext && buildHumanVariantSoundFontPresetEditContext(deviceContext);
  if (!deviceContext || !bundled) return undefined;
  const importedLibraries: HumanVariantImportedSoundFontLibraryOriginal[] = [];
  for (const [id, asset] of Object.entries(project.assets)) {
    if (asset.kind !== 'soundfont' || !asset.soundfontPresets?.length) continue;
    const parsed = HumanVariantImportedSoundFontLibraryOriginalSchema.safeParse(asset);
    if (!parsed.success || parsed.data.id !== id) return undefined;
    importedLibraries.push(parsed.data);
  }
  const parsed = HumanVariantSoundFontLibraryEditContextSchema.safeParse({ deviceContext, bundledLibrary: bundled.library, importedLibraries });
  return parsed.success ? parsed.data : undefined;
}
export function isHumanVariantSoundFontLibraryEditEligible(context: HumanVariantSoundFontLibraryEditContext, device: HumanVariantDeviceOriginal): boolean {
  return isHumanVariantDeviceBypassEditEligible(context.deviceContext, device) && device.format === 'builtin' && device.builtinKind === 'soundfont'
    && Boolean(device.soundfont && (device.soundfont.source === BUNDLED_SOUNDFONT.id
      || device.soundfont.source === 'asset' && context.importedLibraries.some(library => library.id === device.soundfont!.assetId)));
}
export function humanVariantSoundFontLibraryEditChanges(context: HumanVariantSoundFontLibraryEditContext, device: HumanVariantDeviceOriginal, selection: HumanVariantSoundFontLibrarySelection): Pick<HumanVariantDeviceOriginal, 'soundfont' | 'presetName'> | undefined {
  if (!isHumanVariantSoundFontLibraryEditEligible(context, device)) return undefined;
  const original = selection.kind === 'bundled' ? context.bundledLibrary : context.importedLibraries.find(library => library.id === selection.library.id);
  if (!original || JSON.stringify(original) !== JSON.stringify(selection.library)) return undefined;
  const presets = selection.kind === 'bundled' ? selection.library.presets : selection.library.soundfontPresets;
  const preset = presets.find(value => value.bank === 0 && value.program === 0) ?? presets[0];
  if (!preset) return undefined;
  const changes = { soundfont: selection.kind === 'bundled'
    ? { source: BUNDLED_SOUNDFONT.id, bank: preset.bank, program: preset.program }
    : { ...device.soundfont!, source: 'asset' as const, assetId: selection.library.id, bank: preset.bank, program: preset.program }, presetName: preset.name };
  return HumanVariantDeviceOriginalSchema.safeParse({ ...device, ...changes }).success ? changes : undefined;
}
export function isHumanVariantSoundFontLibraryEditChanged(device: HumanVariantDeviceOriginal, changes: Pick<HumanVariantDeviceOriginal, 'soundfont' | 'presetName'>): boolean {
  return device.soundfont?.source !== changes.soundfont?.source || device.soundfont?.assetId !== changes.soundfont?.assetId
    || device.soundfont?.bank !== changes.soundfont?.bank || device.soundfont?.program !== changes.soundfont?.program || device.presetName !== changes.presetName;
}

export const HumanVariantDeviceParameterValueSchema = z.number().finite();
export function isHumanVariantDeviceParameterEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, parameter: HumanVariantDeviceParameterOriginal): boolean {
  return isHumanVariantDeviceBypassEditEligible(context, device) && Object.hasOwn(device.parameters, parameter.id) && JSON.stringify(device.parameters[parameter.id]) === JSON.stringify(parameter)
    && parameter.min < parameter.max && Object.values(device.parameters).every(row => row.min <= row.max && row.value >= row.min && row.value <= row.max && row.defaultValue >= row.min && row.defaultValue <= row.max);
}
/** The captured own descriptor and existing canonical builtin bounds; never creates a descriptor or opts into automation. */
export function isHumanVariantDeviceParameterValueValid(device: HumanVariantDeviceOriginal, parameter: HumanVariantDeviceParameterOriginal, value: number): boolean {
  if (!Number.isFinite(value) || value < parameter.min || value > parameter.max) return false;
  if (device.format !== 'builtin') return true;
  if (device.builtinKind === 'subtractive-synth' && ['waveform', 'oscillator2Waveform'].includes(parameter.id) && (!Number.isInteger(value) || value < 0 || value > 2)) return false;
  const supported = device.builtinKind === 'subtractive-synth' ? optionalSynthParameter(parameter.id)
    : device.builtinKind === 'sampler' ? optionalSamplerParameter(parameter.id)
      : parameter.id === 'gain' && device.builtinKind === 'soundfont' ? SOUNDFONT_GAIN_PARAMETER
        : parameter.id === 'gain' && device.builtinKind === 'drum-rack' ? DRUM_RACK_GAIN_PARAMETER : undefined;
  return !supported || value >= supported.min && value <= supported.max;
}


export const HumanVariantDeviceChainIndexSchema = z.number().int().nonnegative().max(99_999);
export function isHumanVariantDeviceChainMoveEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal): boolean {
  return isHumanVariantDeviceBypassEditEligible(context, device) && (context.tracks.find(track => track.id === device.trackId)?.deviceIds.length ?? 0) > 1;
}
export function isHumanVariantDeviceChainMoveIndexValid(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, index: number): boolean {
  const owner = context.tracks.find(track => track.id === device.trackId);
  return Boolean(owner && Number.isInteger(index) && index >= 0 && index < owner.deviceIds.length);
}


export const HumanVariantSidechainOriginalSchema = AIMuseProjectSchema.shape.sidechains.valueType;
export type HumanVariantSidechainOriginal = z.infer<typeof HumanVariantSidechainOriginalSchema>;
export const HumanVariantDeviceRemovalContextSchema = z.object({
  ...HumanVariantDeviceBypassEditContextSchema.shape,
  lanes: z.array(HumanVariantAutomationLaneOriginalSchema).max(100_000), sidechains: z.array(HumanVariantSidechainOriginalSchema).max(100_000),
}).strict().refine(context => {
  const { lanes, sidechains, ...devicesAndOwners } = context;
  if (!HumanVariantDeviceBypassEditContextSchema.safeParse(devicesAndOwners).success) return false;
  const tracks = new Map(context.tracks.map(track => [track.id, track])), devices = new Map(context.devices.map(device => [device.id, device]));
  const laneById = new Map(lanes.map(lane => [lane.id, lane]));
  return laneById.size === lanes.length && new Set(sidechains.map(route => route.id)).size === sidechains.length
    && context.tracks.every(track => track.automationLaneIds.every(id => laneById.get(id)?.trackId === track.id))
    && lanes.every(lane => tracks.get(lane.trackId)?.automationLaneIds.filter(id => id === lane.id).length === 1
      && (lane.target.kind === 'track' || devices.has(lane.target.deviceId)))
    && sidechains.every(route => tracks.has(route.sourceTrackId) && devices.has(route.destinationDeviceId));
}, 'Device removal needs complete saved devices, owners, automation points/orders and sidechain originals.');
export type HumanVariantDeviceRemovalContext = z.infer<typeof HumanVariantDeviceRemovalContextSchema>;
/** Complete detached cascade originals; retained media is never opened or removed. */
export function buildHumanVariantDeviceRemovalContext(project: AIMuseProject): HumanVariantDeviceRemovalContext | undefined {
  const devices = buildHumanVariantDeviceBypassEditContext(project), automation = buildHumanVariantAutomationPointEditContext(project);
  if (!devices || !automation || Object.entries(project.sidechains).some(([id, route]) => route.id !== id)) return undefined;
  const parsed = HumanVariantDeviceRemovalContextSchema.safeParse({ ...devices, lanes: automation.lanes, sidechains: Object.values(project.sidechains) });
  return parsed.success ? parsed.data : undefined;
}


export const HumanVariantBuiltinDeviceKindSchema = HumanVariantDeviceOriginalSchema.shape.builtinKind.unwrap();
export type HumanVariantBuiltinDeviceKind = z.infer<typeof HumanVariantBuiltinDeviceKindSchema>;
export function isHumanVariantBuiltinDeviceCreationEligible(context: HumanVariantDeviceBypassEditContext, owner: HumanVariantDeviceBypassEditContext['tracks'][number]): boolean {
  return !['folder', 'midi'].includes(owner.kind) && context.tracks.some(track => JSON.stringify(track) === JSON.stringify(owner));
}
export function humanVariantBuiltinInstrumentBypassOriginals(context: HumanVariantDeviceBypassEditContext, owner: HumanVariantDeviceBypassEditContext['tracks'][number], kind: HumanVariantBuiltinDeviceKind): HumanVariantDeviceOriginal[] {
  if (!isBuiltinInstrumentKind(kind)) return [];
  const devices = new Map(context.devices.map(device => [device.id, device]));
  return owner.deviceIds.flatMap(id => { const device = devices.get(id); return device && !device.bypassed && isBuiltinInstrumentKind(device.builtinKind) ? [device] : []; });
}
/** applyBranchUnlocked uses the existing canonical 512-operation transaction limit. */
export function isHumanVariantBuiltinDeviceCreationValueValid(context: HumanVariantDeviceBypassEditContext, owner: HumanVariantDeviceBypassEditContext['tracks'][number], kind: HumanVariantBuiltinDeviceKind): boolean {
  return isHumanVariantBuiltinDeviceCreationEligible(context, owner) && HumanVariantBuiltinDeviceKindSchema.safeParse(kind).success && humanVariantBuiltinInstrumentBypassOriginals(context, owner, kind).length < 512;
}


/** Move the recorded device between different declared owners; automation and routes remain recorded. */
export function isHumanVariantDeviceOwnerMoveEligible(context: HumanVariantDeviceRemovalContext, device: HumanVariantDeviceOriginal, destination: HumanVariantDeviceBypassEditContext['tracks'][number]): boolean {
  return isHumanVariantDeviceBypassEditEligible(context, device) && device.trackId !== destination.id && !['folder', 'midi'].includes(destination.kind)
    && context.tracks.some(owner => JSON.stringify(owner) === JSON.stringify(destination));
}
export function isHumanVariantDeviceOwnerMoveIndexValid(context: HumanVariantDeviceRemovalContext, device: HumanVariantDeviceOriginal, destination: HumanVariantDeviceBypassEditContext['tracks'][number], index: number): boolean {
  return isHumanVariantDeviceOwnerMoveEligible(context, device, destination) && Number.isInteger(index) && index >= 0 && index <= destination.deviceIds.length;
}


/** Edit only the configured Sampler base-source reverse flag; key zones and references stay recorded. */
export const HumanVariantSamplerReverseSchema = z.boolean();
export function isHumanVariantSamplerReverseEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal): boolean {
  return isHumanVariantDeviceBypassEditEligible(context, device) && device.format === 'builtin' && device.builtinKind === 'sampler' && device.sampler !== undefined;
}


/** Edit only the configured Sampler base-source loop flag; key zones and references stay recorded. */
export const HumanVariantSamplerLoopEnabledSchema = z.boolean();
export function isHumanVariantSamplerLoopEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal): boolean {
  return isHumanVariantDeviceBypassEditEligible(context, device) && device.format === 'builtin' && device.builtinKind === 'sampler' && device.sampler !== undefined;
}


/** Edit only the configured Sampler base-source root MIDI note; key zones and references stay recorded. */
export const HumanVariantSamplerRootNoteSchema = z.number().int().min(0).max(127);
export function isHumanVariantSamplerRootNoteEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal): boolean {
  return isHumanVariantDeviceBypassEditEligible(context, device) && device.format === 'builtin' && device.builtinKind === 'sampler' && device.sampler !== undefined;
}


/** A recorded Sampler key-zone slot and its complete original, without source rebinding authority. */
export const HumanVariantSamplerZoneIndexSchema = z.number().int().min(0).max(MAX_SAMPLER_KEY_ZONES - 1);
export const HumanVariantSamplerKeyZoneOriginalSchema = SamplerKeyZoneSchema;
export type HumanVariantSamplerKeyZoneOriginal = z.infer<typeof HumanVariantSamplerKeyZoneOriginalSchema>;
export function isHumanVariantSamplerZoneRootNoteEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return isHumanVariantSamplerRootNoteEditEligible(context, device) && HumanVariantSamplerZoneIndexSchema.safeParse(zoneIndex).success && device.sampler!.keyZones?.[zoneIndex] !== undefined;
}
export function isHumanVariantSamplerZoneRootNoteValid(zone: HumanVariantSamplerKeyZoneOriginal, rootNote: number): boolean {
  const value = HumanVariantSamplerRootNoteSchema.safeParse(rootNote);
  return value.success && HumanVariantSamplerKeyZoneOriginalSchema.safeParse({ ...zone, rootNote: value.data }).success;
}


/** Finite tuning for one recorded key-zone, retaining its root and mapped keys. */
export const HumanVariantSamplerZoneTuneSchema = z.number().finite().min(-48).max(48);
export function isHumanVariantSamplerZoneTuneEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return isHumanVariantSamplerZoneRootNoteEditEligible(context, device, zoneIndex);
}
export function isHumanVariantSamplerZoneTuneValid(zone: HumanVariantSamplerKeyZoneOriginal, tuneSemitones: number): boolean {
  const value = HumanVariantSamplerZoneTuneSchema.safeParse(tuneSemitones);
  return value.success && HumanVariantSamplerKeyZoneOriginalSchema.safeParse({ ...zone, tuneSemitones: value.data }).success;
}


/** Reverse for one recorded key-zone; validate the full original and candidate Sampler. */
export const HumanVariantSamplerZoneReverseSchema = z.boolean();
export function isHumanVariantSamplerZoneReverseEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return isHumanVariantSamplerZoneRootNoteEditEligible(context, device, zoneIndex);
}
export function isHumanVariantSamplerZoneReverseValid(device: HumanVariantDeviceOriginal, zoneIndex: number, reverse: boolean): boolean {
  const value = HumanVariantSamplerZoneReverseSchema.safeParse(reverse), slot = HumanVariantSamplerZoneIndexSchema.safeParse(zoneIndex), original = HumanVariantDeviceOriginalSchema.safeParse(device);
  const sampler = original.success ? original.data.sampler : undefined;
  if (!original.success || !value.success || !slot.success || !sampler?.keyZones?.[slot.data]) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...original.data, sampler: { ...sampler, keyZones: sampler.keyZones.map((zone, index) => index === slot.data ? { ...zone, reverse: value.data } : zone) } }).success;
}



/** Remove one complete recorded key-zone; retain surviving order and every base setting. */
export function isHumanVariantSamplerZoneRemovalEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return isHumanVariantSamplerZoneRootNoteEditEligible(context, device, zoneIndex);
}
export function isHumanVariantSamplerZoneRemovalValid(device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  const slot = HumanVariantSamplerZoneIndexSchema.safeParse(zoneIndex), original = HumanVariantDeviceOriginalSchema.safeParse(device), sampler = original.success ? original.data.sampler : undefined;
  if (!original.success || !slot.success || !sampler?.keyZones?.[slot.data]) return false;
  const keyZones = sampler.keyZones.filter((_, index) => index !== slot.data);
  return HumanVariantDeviceOriginalSchema.safeParse({ ...original.data, sampler: { ...sampler, keyZones } }).success;
}
/** Move one recorded key-zone by one slot, retaining every zone value and base setting. */
export const HumanVariantSamplerZoneMoveDirectionSchema = z.union([z.literal(-1), z.literal(1)]);
export function isHumanVariantSamplerZoneMoveEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return isHumanVariantSamplerZoneRootNoteEditEligible(context, device, zoneIndex) && (device.sampler!.keyZones?.length ?? 0) > 1;
}
export function isHumanVariantSamplerZoneMoveValid(device: HumanVariantDeviceOriginal, zoneIndex: number, direction: -1 | 1): boolean {
  const value = HumanVariantSamplerZoneMoveDirectionSchema.safeParse(direction), slot = HumanVariantSamplerZoneIndexSchema.safeParse(zoneIndex), original = HumanVariantDeviceOriginalSchema.safeParse(device);
  const sampler = original.success ? original.data.sampler : undefined;
  if (!original.success || !value.success || !slot.success || !sampler?.keyZones?.[slot.data]) return false;
  const target = slot.data + value.data;
  if (target < 0 || target >= sampler.keyZones.length) return false;
  const keyZones = [...sampler.keyZones], moved = keyZones[slot.data]; keyZones.splice(slot.data, 1); keyZones.splice(target, 0, moved);
  return HumanVariantDeviceOriginalSchema.safeParse({ ...original.data, sampler: { ...sampler, keyZones } }).success;
}

/** Loop for one recorded key-zone; validate the full original and candidate Sampler. */
export const HumanVariantSamplerZoneLoopSchema = z.boolean();
export function isHumanVariantSamplerZoneLoopEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return isHumanVariantSamplerZoneRootNoteEditEligible(context, device, zoneIndex);
}
export function isHumanVariantSamplerZoneLoopValid(device: HumanVariantDeviceOriginal, zoneIndex: number, loopEnabled: boolean): boolean {
  const value = HumanVariantSamplerZoneLoopSchema.safeParse(loopEnabled), slot = HumanVariantSamplerZoneIndexSchema.safeParse(zoneIndex), original = HumanVariantDeviceOriginalSchema.safeParse(device);
  const sampler = original.success ? original.data.sampler : undefined;
  if (!original.success || !value.success || !slot.success || !sampler?.keyZones?.[slot.data]) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...original.data, sampler: { ...sampler, keyZones: sampler.keyZones.map((zone, index) => index === slot.data ? { ...zone, loopEnabled: value.data } : zone) } }).success;
}

/** Selected source region in recorded frames; WAV decoding remains with source admission. */
export const HumanVariantSamplerZoneSourceStartSchema = z.number().int().nonnegative().safe();
export const HumanVariantSamplerZoneSourceDurationSchema = z.number().int().positive().safe();
export function humanVariantSamplerZoneRegion(context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal, zoneIndex: number): { sourceStartSample: number; sourceDurationSamples: number } | undefined {
  const capture = HumanVariantSamplerSourceContextSchema.safeParse(context), original = HumanVariantDeviceOriginalSchema.safeParse(device), slot = HumanVariantSamplerZoneIndexSchema.safeParse(zoneIndex);
  if (!capture.success || !original.success || !slot.success || !isHumanVariantSamplerZoneRootNoteEditEligible(capture.data.deviceContext, original.data, slot.data)) return undefined;
  const zone = original.data.sampler!.keyZones![slot.data], frames = capture.data.sources.find(source => source.assetId === zone.assetId)!.reference.durationSamples;
  const sourceStartSample = zone.sourceStartSample ?? 0, sourceDurationSamples = zone.sourceDurationSamples ?? frames - sourceStartSample, crossfade = zone.loopCrossfadeSamples ?? 0;
  if (!HumanVariantSamplerZoneSourceStartSchema.safeParse(sourceStartSample).success || !HumanVariantSamplerZoneSourceDurationSchema.safeParse(sourceDurationSamples).success
    || !Number.isSafeInteger(sourceStartSample + sourceDurationSamples) || sourceStartSample + sourceDurationSamples > frames || crossfade > Math.floor(sourceDurationSamples / 2)) return undefined;
  return { sourceStartSample, sourceDurationSamples };
}
export function isHumanVariantSamplerZoneRegionEditEligible(context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return humanVariantSamplerZoneRegion(context, device, zoneIndex) !== undefined;
}
export function isHumanVariantSamplerZoneRegionValid(context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal, zoneIndex: number, sourceStartSample: number, sourceDurationSamples: number): boolean {
  if (!isHumanVariantSamplerZoneRegionEditEligible(context, device, zoneIndex) || !HumanVariantSamplerZoneSourceStartSchema.safeParse(sourceStartSample).success || !HumanVariantSamplerZoneSourceDurationSchema.safeParse(sourceDurationSamples).success) return false;
  const sampler = device.sampler!, zone = sampler.keyZones![zoneIndex], frames = context.sources.find(source => source.assetId === zone.assetId)!.reference.durationSamples;
  return Number.isSafeInteger(sourceStartSample + sourceDurationSamples) && sourceStartSample + sourceDurationSamples <= frames
    && HumanVariantDeviceOriginalSchema.safeParse({ ...device, sampler: { ...sampler, keyZones: sampler.keyZones!.map((original, index) => index === zoneIndex ? { ...original, sourceStartSample, sourceDurationSamples } : original) } }).success;
}

/** Reset one authored zone range; keep the recorded WAV and all other settings. */
export function isHumanVariantSamplerZoneRegionResetEligible(context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return humanVariantSamplerZoneRegion(context, device, zoneIndex) !== undefined
    && (device.sampler!.keyZones![zoneIndex].sourceStartSample !== undefined || device.sampler!.keyZones![zoneIndex].sourceDurationSamples !== undefined);
}
export function isHumanVariantSamplerZoneRegionResetValid(context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  if (!isHumanVariantSamplerZoneRegionResetEligible(context, device, zoneIndex)) return false;
  const sampler = device.sampler!, zone = { ...sampler.keyZones![zoneIndex] }, frames = context.sources.find(source => source.assetId === zone.assetId)!.reference.durationSamples;
  delete zone.sourceStartSample; delete zone.sourceDurationSamples;
  return (zone.loopCrossfadeSamples ?? 0) <= Math.floor(frames / 2)
    && HumanVariantDeviceOriginalSchema.safeParse({ ...device, sampler: { ...sampler, keyZones: sampler.keyZones!.map((original, index) => index === zoneIndex ? zone : original) } }).success;
}

/** Integer overlap in the selected recorded source region; source admission owns decoding. */
export const HumanVariantSamplerZoneCrossfadeSchema = z.number().int().nonnegative().safe();
export function isHumanVariantSamplerZoneCrossfadeEditEligible(context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return humanVariantSamplerZoneRegion(context, device, zoneIndex) !== undefined;
}
export function isHumanVariantSamplerZoneCrossfadeValid(context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal, zoneIndex: number, loopCrossfadeSamples: number): boolean {
  const region = humanVariantSamplerZoneRegion(context, device, zoneIndex);
  if (!region || !HumanVariantSamplerZoneCrossfadeSchema.safeParse(loopCrossfadeSamples).success || loopCrossfadeSamples > Math.floor(region.sourceDurationSamples / 2)) return false;
  const sampler = device.sampler!;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...device, sampler: { ...sampler, keyZones: sampler.keyZones!.map((original, index) => index === zoneIndex ? { ...original, loopCrossfadeSamples } : original) } }).success;
}

/** Explicit base-source frames, bounded by recorded metadata; source admission owns decoding. */
export const HumanVariantSamplerSourceStartSchema = HumanVariantSamplerZoneSourceStartSchema;
export const HumanVariantSamplerSourceDurationSchema = HumanVariantSamplerZoneSourceDurationSchema;
export function humanVariantSamplerRegion(context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal): { sourceStartSample: number; sourceDurationSamples: number } | undefined {
  const capture = HumanVariantSamplerSourceContextSchema.safeParse(context), original = HumanVariantDeviceOriginalSchema.safeParse(device);
  if (!capture.success || !original.success || !isHumanVariantSamplerRootNoteEditEligible(capture.data.deviceContext, original.data)) return undefined;
  const sampler = original.data.sampler!, frames = capture.data.sources.find(source => source.assetId === sampler.assetId)!.reference.durationSamples;
  const sourceStartSample = sampler.sourceStartSample ?? 0, sourceDurationSamples = sampler.sourceDurationSamples ?? frames - sourceStartSample, crossfade = sampler.loopCrossfadeSamples ?? 0;
  if (!HumanVariantSamplerSourceStartSchema.safeParse(sourceStartSample).success || !HumanVariantSamplerSourceDurationSchema.safeParse(sourceDurationSamples).success
    || !Number.isSafeInteger(sourceStartSample + sourceDurationSamples) || sourceStartSample + sourceDurationSamples > frames || crossfade > Math.floor(sourceDurationSamples / 2)) return undefined;
  return { sourceStartSample, sourceDurationSamples };
}
export function isHumanVariantSamplerRegionEditEligible(context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal): boolean {
  return humanVariantSamplerRegion(context, device) !== undefined;
}
export function isHumanVariantSamplerRegionValid(context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal, sourceStartSample: number, sourceDurationSamples: number): boolean {
  if (!isHumanVariantSamplerRegionEditEligible(context, device) || !HumanVariantSamplerSourceStartSchema.safeParse(sourceStartSample).success || !HumanVariantSamplerSourceDurationSchema.safeParse(sourceDurationSamples).success) return false;
  const sampler = device.sampler!, frames = context.sources.find(source => source.assetId === sampler.assetId)!.reference.durationSamples;
  return Number.isSafeInteger(sourceStartSample + sourceDurationSamples) && sourceStartSample + sourceDurationSamples <= frames
    && HumanVariantDeviceOriginalSchema.safeParse({ ...device, sampler: { ...sampler, sourceStartSample, sourceDurationSamples } }).success;
}

/** Reset authored base-source bounds; retain the recorded WAV and all other settings. */
export function isHumanVariantSamplerRegionResetEligible(context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal): boolean {
  return humanVariantSamplerRegion(context, device) !== undefined && (device.sampler!.sourceStartSample !== undefined || device.sampler!.sourceDurationSamples !== undefined);
}
export function isHumanVariantSamplerRegionResetValid(context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal): boolean {
  if (!isHumanVariantSamplerRegionResetEligible(context, device)) return false;
  const sampler = { ...device.sampler! }, frames = context.sources.find(source => source.assetId === sampler.assetId)!.reference.durationSamples;
  delete sampler.sourceStartSample; delete sampler.sourceDurationSamples;
  return (sampler.loopCrossfadeSamples ?? 0) <= Math.floor(frames / 2) && HumanVariantDeviceOriginalSchema.safeParse({ ...device, sampler }).success;
}

/** Integer overlap in the recorded base source region; source admission owns decoding. */
export const HumanVariantSamplerCrossfadeSchema = HumanVariantSamplerZoneCrossfadeSchema;
export function isHumanVariantSamplerCrossfadeEditEligible(context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal): boolean {
  return humanVariantSamplerRegion(context, device) !== undefined;
}
export function isHumanVariantSamplerCrossfadeValid(context: HumanVariantSamplerSourceContext, device: HumanVariantDeviceOriginal, loopCrossfadeSamples: number): boolean {
  const region = humanVariantSamplerRegion(context, device);
  if (!region || !HumanVariantSamplerCrossfadeSchema.safeParse(loopCrossfadeSamples).success || loopCrossfadeSamples > Math.floor(region.sourceDurationSamples / 2)) return false;
  const sampler = device.sampler!;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...device, sampler: { ...sampler, loopCrossfadeSamples } }).success;
}


/** Existing recorded Drum Rack pad identity and canonical static gain; no source rebinding. */
export const HumanVariantDrumPadNoteSchema = z.number().int().min(0).max(127);
export const HumanVariantDrumPadOriginalSchema = DrumRackPadSchema;
export type HumanVariantDrumPadOriginal = z.infer<typeof HumanVariantDrumPadOriginalSchema>;
export const HumanVariantDrumPadGainSchema = z.number().finite().min(-48).max(12);
export function isHumanVariantDrumPadGainEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, padNote: number): boolean {
  return isHumanVariantDeviceBypassEditEligible(context, device) && device.format === 'builtin' && device.builtinKind === 'drum-rack'
    && HumanVariantDrumPadNoteSchema.safeParse(padNote).success && device.drumRack?.pads.some(pad => pad.note === padNote) === true;
}
export function isHumanVariantDrumPadGainValid(device: HumanVariantDeviceOriginal, padNote: number, gainDb: number): boolean {
  const original = HumanVariantDeviceOriginalSchema.safeParse(device), note = HumanVariantDrumPadNoteSchema.safeParse(padNote), value = HumanVariantDrumPadGainSchema.safeParse(gainDb);
  if (!original.success || !note.success || !value.success || original.data.format !== 'builtin' || original.data.builtinKind !== 'drum-rack') return false;
  const rack = original.data.drumRack;
  if (!rack?.pads.some(pad => pad.note === note.data)) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...original.data, drumRack: { ...rack, pads: rack.pads.map(pad => pad.note === note.data ? { ...pad, gainDb: value.data } : pad) } }).success;
}

/** Remove one captured recorded pad note while retaining all peers and source assets. */
export function isHumanVariantDrumPadRemovalEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, padNote: number): boolean {
  return isHumanVariantDrumPadGainEditEligible(context, device, padNote);
}
export function isHumanVariantDrumPadRemovalValid(device: HumanVariantDeviceOriginal, padNote: number): boolean {
  const original = HumanVariantDeviceOriginalSchema.safeParse(device), note = HumanVariantDrumPadNoteSchema.safeParse(padNote);
  if (!original.success || !note.success || original.data.format !== 'builtin' || original.data.builtinKind !== 'drum-rack') return false;
  const rack = original.data.drumRack;
  if (!rack?.pads.some(pad => pad.note === note.data)) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...original.data, drumRack: { ...rack, pads: rack.pads.filter(pad => pad.note !== note.data) } }).success;
}

/** Existing recorded velocity-layer position and canonical static gain; arrays retain saved order. */
export const HumanVariantDrumLayerIndexSchema = z.number().int().min(0).max(MAX_DRUM_VELOCITY_LAYERS - 1);
export const HumanVariantDrumLayerOriginalSchema = DrumRackVelocityLayerSchema;
export type HumanVariantDrumLayerOriginal = z.infer<typeof HumanVariantDrumLayerOriginalSchema>;
export const HumanVariantDrumLayerGainSchema = HumanVariantDrumPadGainSchema;
export function isHumanVariantDrumLayerGainEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, padNote: number, layerIndex: number): boolean {
  return isHumanVariantDrumPadGainEditEligible(context, device, padNote) && HumanVariantDrumLayerIndexSchema.safeParse(layerIndex).success
    && device.drumRack?.pads.find(pad => pad.note === padNote)?.velocityLayers?.[layerIndex] !== undefined;
}
export function isHumanVariantDrumLayerGainValid(device: HumanVariantDeviceOriginal, padNote: number, layerIndex: number, gainDb: number): boolean {
  const original = HumanVariantDeviceOriginalSchema.safeParse(device), note = HumanVariantDrumPadNoteSchema.safeParse(padNote), index = HumanVariantDrumLayerIndexSchema.safeParse(layerIndex), value = HumanVariantDrumLayerGainSchema.safeParse(gainDb);
  if (!original.success || !note.success || !index.success || !value.success || original.data.format !== 'builtin' || original.data.builtinKind !== 'drum-rack') return false;
  const rack = original.data.drumRack, pad = rack?.pads.find(pad => pad.note === note.data);
  if (!rack || !pad?.velocityLayers?.[index.data]) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...original.data, drumRack: { ...rack, pads: rack.pads.map(pad => pad.note === note.data ? { ...pad, velocityLayers: pad.velocityLayers!.map((layer, slot) => slot === index.data ? { ...layer, gainDb: value.data } : layer) } : pad) } }).success;
}

/** Paired existing velocity bounds preserve saved order and canonical disjoint bands. */
export const HumanVariantDrumLayerVelocitySchema = z.number().finite().min(0).max(1);
export function isHumanVariantDrumLayerBandEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, padNote: number, layerIndex: number): boolean {
  return isHumanVariantDrumLayerGainEditEligible(context, device, padNote, layerIndex);
}
export function isHumanVariantDrumLayerBandValid(device: HumanVariantDeviceOriginal, padNote: number, layerIndex: number, lower: number, upper: number): boolean {
  const original = HumanVariantDeviceOriginalSchema.safeParse(device), note = HumanVariantDrumPadNoteSchema.safeParse(padNote), index = HumanVariantDrumLayerIndexSchema.safeParse(layerIndex), low = HumanVariantDrumLayerVelocitySchema.safeParse(lower), high = HumanVariantDrumLayerVelocitySchema.safeParse(upper);
  if (!original.success || !note.success || !index.success || !low.success || !high.success || original.data.format !== 'builtin' || original.data.builtinKind !== 'drum-rack') return false;
  const rack = original.data.drumRack, pad = rack?.pads.find(pad => pad.note === note.data);
  if (!rack || !pad?.velocityLayers?.[index.data]) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...original.data, drumRack: { ...rack, pads: rack.pads.map(pad => pad.note === note.data ? { ...pad, velocityLayers: pad.velocityLayers!.map((layer, slot) => slot === index.data ? { ...layer, lower: low.data, upper: high.data } : layer) } : pad) } }).success;
}

/** Remove one captured saved position while retaining the base and peer layers. */
export function isHumanVariantDrumLayerRemovalEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, padNote: number, layerIndex: number): boolean {
  return isHumanVariantDrumLayerGainEditEligible(context, device, padNote, layerIndex);
}
export function isHumanVariantDrumLayerRemovalValid(device: HumanVariantDeviceOriginal, padNote: number, layerIndex: number): boolean {
  const original = HumanVariantDeviceOriginalSchema.safeParse(device), note = HumanVariantDrumPadNoteSchema.safeParse(padNote), index = HumanVariantDrumLayerIndexSchema.safeParse(layerIndex);
  if (!original.success || !note.success || !index.success || original.data.format !== 'builtin' || original.data.builtinKind !== 'drum-rack') return false;
  const rack = original.data.drumRack, pad = rack?.pads.find(pad => pad.note === note.data);
  if (!rack || !pad?.velocityLayers?.[index.data]) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...original.data, drumRack: { ...rack, pads: rack.pads.map(pad => pad.note === note.data ? { ...pad, velocityLayers: pad.velocityLayers!.filter((_layer, slot) => slot !== index.data) } : pad) } }).success;
}

/** The existing optional layer name accepts raw text; exact empty clears only that field. */
export const HumanVariantDrumLayerNameSchema = z.string().max(80).refine(value => value.length <= 80, 'Name exceeds 80 UTF-16 code units.').refine(value => value === '' || value.trim().length > 0);
export function isHumanVariantDrumLayerNameEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, padNote: number, layerIndex: number): boolean {
  return isHumanVariantDrumLayerGainEditEligible(context, device, padNote, layerIndex);
}
export function isHumanVariantDrumLayerNameValid(device: HumanVariantDeviceOriginal, padNote: number, layerIndex: number, name: string): boolean {
  const original = HumanVariantDeviceOriginalSchema.safeParse(device), note = HumanVariantDrumPadNoteSchema.safeParse(padNote), index = HumanVariantDrumLayerIndexSchema.safeParse(layerIndex), value = HumanVariantDrumLayerNameSchema.safeParse(name);
  if (!original.success || !note.success || !index.success || !value.success || original.data.format !== 'builtin' || original.data.builtinKind !== 'drum-rack') return false;
  const rack = original.data.drumRack, pad = rack?.pads.find(pad => pad.note === note.data);
  if (!rack || !pad?.velocityLayers?.[index.data]) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...original.data, drumRack: { ...rack, pads: rack.pads.map(pad => pad.note === note.data ? { ...pad, velocityLayers: pad.velocityLayers!.map((layer, slot) => {
    if (slot !== index.data) return layer;
    const next = { ...layer }; if (value.data === '') delete next.name; else next.name = value.data; return next;
  }) } : pad) } }).success;
}

/** Static layer tuning retains saved order and validates every pad plus layer sum within ±48. */
export const HumanVariantDrumLayerTuneSchema = z.number().finite().min(-48).max(48);
export function isHumanVariantDrumLayerTuneEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, padNote: number, layerIndex: number): boolean {
  return isHumanVariantDrumPadGainEditEligible(context, device, padNote) && HumanVariantDrumLayerIndexSchema.safeParse(layerIndex).success
    && device.drumRack?.pads.find(pad => pad.note === padNote)?.velocityLayers?.[layerIndex] !== undefined;
}
export function isHumanVariantDrumLayerTuneValid(device: HumanVariantDeviceOriginal, padNote: number, layerIndex: number, tuneSemitones: number): boolean {
  const original = HumanVariantDeviceOriginalSchema.safeParse(device), note = HumanVariantDrumPadNoteSchema.safeParse(padNote), index = HumanVariantDrumLayerIndexSchema.safeParse(layerIndex), value = HumanVariantDrumLayerTuneSchema.safeParse(tuneSemitones);
  if (!original.success || !note.success || !index.success || !value.success || original.data.format !== 'builtin' || original.data.builtinKind !== 'drum-rack') return false;
  const rack = original.data.drumRack, pad = rack?.pads.find(pad => pad.note === note.data);
  if (!rack || !pad?.velocityLayers?.[index.data]) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...original.data, drumRack: { ...rack, pads: rack.pads.map(pad => pad.note === note.data ? { ...pad, velocityLayers: pad.velocityLayers!.map((layer, slot) => slot === index.data ? { ...layer, tuneSemitones: value.data } : layer) } : pad) } }).success;
}

/** Existing normal layer Level/Tune reset removes only recorded optional adjustments. */
export function isHumanVariantDrumLayerLevelTuneResetEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, padNote: number, layerIndex: number): boolean {
  if (!isHumanVariantDrumLayerGainEditEligible(context, device, padNote, layerIndex)) return false;
  const layer = device.drumRack!.pads.find(pad => pad.note === padNote)!.velocityLayers![layerIndex];
  return layer.gainDb !== undefined || layer.tuneSemitones !== undefined;
}
export function isHumanVariantDrumLayerLevelTuneResetValid(device: HumanVariantDeviceOriginal, padNote: number, layerIndex: number): boolean {
  const original = HumanVariantDeviceOriginalSchema.safeParse(device), note = HumanVariantDrumPadNoteSchema.safeParse(padNote), index = HumanVariantDrumLayerIndexSchema.safeParse(layerIndex);
  if (!original.success || !note.success || !index.success || original.data.format !== 'builtin' || original.data.builtinKind !== 'drum-rack') return false;
  const rack = original.data.drumRack, pad = rack?.pads.find(pad => pad.note === note.data), layer = pad?.velocityLayers?.[index.data];
  if (!rack || !pad || !layer || (layer.gainDb === undefined && layer.tuneSemitones === undefined)) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...original.data, drumRack: { ...rack, pads: rack.pads.map(pad => pad.note === note.data ? { ...pad, velocityLayers: pad.velocityLayers!.map((layer, slot) => {
    if (slot !== index.data) return layer;
    const next = { ...layer }; delete next.gainDb; delete next.tuneSemitones; return next;
  }) } : pad) } }).success;
}

/** Saved pad choke group: integer 0..16, zero/absence off, retaining all sources and tuning. */
export const HumanVariantDrumPadChokeSchema = z.number().int().min(0).max(16);
export function isHumanVariantDrumPadChokeEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, padNote: number): boolean {
  return isHumanVariantDeviceBypassEditEligible(context, device) && device.format === 'builtin' && device.builtinKind === 'drum-rack'
    && HumanVariantDrumPadNoteSchema.safeParse(padNote).success && device.drumRack?.pads.some(pad => pad.note === padNote) === true;
}
export function isHumanVariantDrumPadChokeValid(device: HumanVariantDeviceOriginal, padNote: number, chokeGroup: number): boolean {
  const original = HumanVariantDeviceOriginalSchema.safeParse(device), note = HumanVariantDrumPadNoteSchema.safeParse(padNote), value = HumanVariantDrumPadChokeSchema.safeParse(chokeGroup);
  if (!original.success || !note.success || !value.success || original.data.format !== 'builtin' || original.data.builtinKind !== 'drum-rack') return false;
  const rack = original.data.drumRack;
  if (!rack?.pads.some(pad => pad.note === note.data)) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...original.data, drumRack: { ...rack, pads: rack.pads.map(pad => pad.note === note.data ? { ...pad, chokeGroup: value.data } : pad) } }).success;
}

/** Fractional static pad tuning must also keep each saved pad plus layer sum within ±48 semitones. */
export const HumanVariantDrumPadTuneSchema = z.number().finite().min(-48).max(48);
export function isHumanVariantDrumPadTuneEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, padNote: number): boolean {
  return isHumanVariantDeviceBypassEditEligible(context, device) && device.format === 'builtin' && device.builtinKind === 'drum-rack'
    && HumanVariantDrumPadNoteSchema.safeParse(padNote).success && device.drumRack?.pads.some(pad => pad.note === padNote) === true;
}
export function isHumanVariantDrumPadTuneValid(device: HumanVariantDeviceOriginal, padNote: number, tuneSemitones: number): boolean {
  const original = HumanVariantDeviceOriginalSchema.safeParse(device), note = HumanVariantDrumPadNoteSchema.safeParse(padNote), value = HumanVariantDrumPadTuneSchema.safeParse(tuneSemitones);
  if (!original.success || !note.success || !value.success || original.data.format !== 'builtin' || original.data.builtinKind !== 'drum-rack') return false;
  const rack = original.data.drumRack;
  if (!rack?.pads.some(pad => pad.note === note.data)) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...original.data, drumRack: { ...rack, pads: rack.pads.map(pad => pad.note === note.data ? { ...pad, tuneSemitones: value.data } : pad) } }).success;
}

/** Finite gain for one recorded key-zone, retaining its root and mapped keys. */
export const HumanVariantSamplerZoneGainSchema = z.number().finite().min(-48).max(12);
export function isHumanVariantSamplerZoneGainEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return isHumanVariantSamplerZoneRootNoteEditEligible(context, device, zoneIndex);
}
export function isHumanVariantSamplerZoneGainValid(zone: HumanVariantSamplerKeyZoneOriginal, gainDb: number): boolean {
  const value = HumanVariantSamplerZoneGainSchema.safeParse(gainDb);
  return value.success && HumanVariantSamplerKeyZoneOriginalSchema.safeParse({ ...zone, gainDb: value.data }).success;
}


/** One recorded lower velocity bound; validate the complete Sampler mapping. */
export const HumanVariantSamplerZoneLowerVelocitySchema = z.number().finite().min(0).max(1);
export function isHumanVariantSamplerZoneLowerVelocityEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return isHumanVariantSamplerZoneRootNoteEditEligible(context, device, zoneIndex);
}
export function isHumanVariantSamplerZoneLowerVelocityValid(device: HumanVariantDeviceOriginal, zoneIndex: number, lowerVelocity: number): boolean {
  const value = HumanVariantSamplerZoneLowerVelocitySchema.safeParse(lowerVelocity), slot = HumanVariantSamplerZoneIndexSchema.safeParse(zoneIndex), sampler = device.sampler;
  if (!value.success || !slot.success || !sampler?.keyZones?.[slot.data]) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...device, sampler: { ...sampler,
    keyZones: sampler.keyZones.map((zone, index) => index === slot.data ? { ...zone, lowerVelocity: value.data } : zone) } }).success;
}


/** One recorded upper velocity bound; validate the complete Sampler mapping. */
export const HumanVariantSamplerZoneUpperVelocitySchema = z.number().finite().min(0).max(1);
export function isHumanVariantSamplerZoneUpperVelocityEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return isHumanVariantSamplerZoneRootNoteEditEligible(context, device, zoneIndex);
}
export function isHumanVariantSamplerZoneUpperVelocityValid(device: HumanVariantDeviceOriginal, zoneIndex: number, upperVelocity: number): boolean {
  const value = HumanVariantSamplerZoneUpperVelocitySchema.safeParse(upperVelocity), slot = HumanVariantSamplerZoneIndexSchema.safeParse(zoneIndex), sampler = device.sampler;
  if (!value.success || !slot.success || !sampler?.keyZones?.[slot.data]) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...device, sampler: { ...sampler,
    keyZones: sampler.keyZones.map((zone, index) => index === slot.data ? { ...zone, upperVelocity: value.data } : zone) } }).success;
}


/** One recorded lower MIDI key; validate the complete Sampler mapping. */
export const HumanVariantSamplerZoneLowerKeySchema = z.number().finite().int().min(0).max(127);
export function isHumanVariantSamplerZoneLowerKeyEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return isHumanVariantSamplerZoneRootNoteEditEligible(context, device, zoneIndex);
}
export function isHumanVariantSamplerZoneLowerKeyValid(device: HumanVariantDeviceOriginal, zoneIndex: number, lowerKey: number): boolean {
  const value = HumanVariantSamplerZoneLowerKeySchema.safeParse(lowerKey), slot = HumanVariantSamplerZoneIndexSchema.safeParse(zoneIndex), sampler = device.sampler;
  if (!value.success || !slot.success || !sampler?.keyZones?.[slot.data]) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...device, sampler: { ...sampler,
    keyZones: sampler.keyZones.map((zone, index) => index === slot.data ? { ...zone, lowerKey: value.data } : zone) } }).success;
}


/** One recorded upper MIDI key; validate the complete Sampler mapping. */
export const HumanVariantSamplerZoneUpperKeySchema = z.number().finite().int().min(0).max(127);
export function isHumanVariantSamplerZoneUpperKeyEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return isHumanVariantSamplerZoneRootNoteEditEligible(context, device, zoneIndex);
}
export function isHumanVariantSamplerZoneUpperKeyValid(device: HumanVariantDeviceOriginal, zoneIndex: number, upperKey: number): boolean {
  const value = HumanVariantSamplerZoneUpperKeySchema.safeParse(upperKey), slot = HumanVariantSamplerZoneIndexSchema.safeParse(zoneIndex), sampler = device.sampler;
  if (!value.success || !slot.success || !sampler?.keyZones?.[slot.data]) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...device, sampler: { ...sampler,
    keyZones: sampler.keyZones.map((zone, index) => index === slot.data ? { ...zone, upperKey: value.data } : zone) } }).success;
}


/** One recorded optional zone name; empty text clears only that name. */
export const HumanVariantSamplerZoneNameSchema = z.string().max(80).refine(value => value.length <= 80, 'Name exceeds 80 UTF-16 code units.');
export function isHumanVariantSamplerZoneNameEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return isHumanVariantSamplerZoneRootNoteEditEligible(context, device, zoneIndex);
}
export function isHumanVariantSamplerZoneNameValid(device: HumanVariantDeviceOriginal, zoneIndex: number, name: string): boolean {
  const value = HumanVariantSamplerZoneNameSchema.safeParse(name), slot = HumanVariantSamplerZoneIndexSchema.safeParse(zoneIndex), sampler = device.sampler;
  if (!value.success || !slot.success || !sampler?.keyZones?.[slot.data]) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...device, sampler: { ...sampler,
    keyZones: sampler.keyZones.map((zone, index) => {
      if (index !== slot.data) return zone;
      const next = { ...zone }; if (value.data === '') delete next.name; else next.name = value.data; return next;
    }) } }).success;
}


/** Switch one recorded zone between shared and static per-zone note envelope. */
export const HumanVariantSamplerZoneEnvelopeModeSchema = z.enum(['shared', 'zone']);
export function isHumanVariantSamplerZoneEnvelopeModeEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return isHumanVariantSamplerZoneRootNoteEditEligible(context, device, zoneIndex);
}
export function isHumanVariantSamplerZoneEnvelopeModeValid(device: HumanVariantDeviceOriginal, zoneIndex: number, mode: string): boolean {
  const value = HumanVariantSamplerZoneEnvelopeModeSchema.safeParse(mode), slot = HumanVariantSamplerZoneIndexSchema.safeParse(zoneIndex), sampler = device.sampler;
  if (!value.success || !slot.success || !sampler?.keyZones?.[slot.data]) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...device, sampler: { ...sampler,
    keyZones: sampler.keyZones.map((zone, index) => {
      if (index !== slot.data) return zone;
      const next = { ...zone };
      if (value.data === 'shared') delete next.envelope;
      else next.envelope = { attackSeconds: device.parameters.attack?.value ?? 0.005, releaseSeconds: device.parameters.release?.value ?? 0.2 };
      return next;
    }) } }).success;
}


/** Change attack only in one recorded, already configured Zone envelope. */
export const HumanVariantSamplerZoneAttackSchema = z.number().finite().min(0).max(5);
export function isHumanVariantSamplerZoneAttackEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return isHumanVariantSamplerZoneRootNoteEditEligible(context, device, zoneIndex) && Boolean(device.sampler?.keyZones?.[zoneIndex]?.envelope);
}
export function isHumanVariantSamplerZoneAttackValid(device: HumanVariantDeviceOriginal, zoneIndex: number, attackSeconds: number): boolean {
  const original = HumanVariantDeviceOriginalSchema.safeParse(device), value = HumanVariantSamplerZoneAttackSchema.safeParse(attackSeconds), slot = HumanVariantSamplerZoneIndexSchema.safeParse(zoneIndex);
  if (!original.success || !value.success || !slot.success) return false;
  const sampler = original.data.sampler, zone = sampler?.keyZones?.[slot.data];
  if (!sampler || !zone?.envelope) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...original.data, sampler: { ...sampler,
    keyZones: sampler.keyZones!.map((row, index) => index === slot.data ? { ...row, envelope: { ...row.envelope!, attackSeconds: value.data } } : row) } }).success;
}


/** Change release only in one recorded, already configured Zone envelope. */
export const HumanVariantSamplerZoneReleaseSchema = z.number().finite().min(0).max(10);
export function isHumanVariantSamplerZoneReleaseEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return isHumanVariantSamplerZoneRootNoteEditEligible(context, device, zoneIndex) && Boolean(device.sampler?.keyZones?.[zoneIndex]?.envelope);
}
export function isHumanVariantSamplerZoneReleaseValid(device: HumanVariantDeviceOriginal, zoneIndex: number, releaseSeconds: number): boolean {
  const original = HumanVariantDeviceOriginalSchema.safeParse(device), value = HumanVariantSamplerZoneReleaseSchema.safeParse(releaseSeconds), slot = HumanVariantSamplerZoneIndexSchema.safeParse(zoneIndex);
  if (!original.success || !value.success || !slot.success) return false;
  const sampler = original.data.sampler, zone = sampler?.keyZones?.[slot.data];
  if (!sampler || !zone?.envelope) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...original.data, sampler: { ...sampler,
    keyZones: sampler.keyZones!.map((row, index) => index === slot.data ? { ...row, envelope: { ...row.envelope!, releaseSeconds: value.data } } : row) } }).success;
}


/** Change decay only in one recorded, already configured Zone envelope. */
export const HumanVariantSamplerZoneDecaySchema = z.number().finite().min(0).max(10);
export function isHumanVariantSamplerZoneDecayEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return isHumanVariantSamplerZoneRootNoteEditEligible(context, device, zoneIndex) && Boolean(device.sampler?.keyZones?.[zoneIndex]?.envelope);
}
export function isHumanVariantSamplerZoneDecayValid(device: HumanVariantDeviceOriginal, zoneIndex: number, decaySeconds: number): boolean {
  const original = HumanVariantDeviceOriginalSchema.safeParse(device), value = HumanVariantSamplerZoneDecaySchema.safeParse(decaySeconds), slot = HumanVariantSamplerZoneIndexSchema.safeParse(zoneIndex);
  if (!original.success || !value.success || !slot.success) return false;
  const sampler = original.data.sampler, zone = sampler?.keyZones?.[slot.data];
  if (!sampler || !zone?.envelope) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...original.data, sampler: { ...sampler,
    keyZones: sampler.keyZones!.map((row, index) => index === slot.data ? { ...row, envelope: { ...row.envelope!, decaySeconds: value.data } } : row) } }).success;
}


/** Change sustain only in one recorded, already configured Zone envelope. */
export const HumanVariantSamplerZoneSustainSchema = z.number().finite().min(0).max(1);
export function isHumanVariantSamplerZoneSustainEditEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return isHumanVariantSamplerZoneRootNoteEditEligible(context, device, zoneIndex) && Boolean(device.sampler?.keyZones?.[zoneIndex]?.envelope);
}
export function isHumanVariantSamplerZoneSustainValid(device: HumanVariantDeviceOriginal, zoneIndex: number, sustainLevel: number): boolean {
  const original = HumanVariantDeviceOriginalSchema.safeParse(device), value = HumanVariantSamplerZoneSustainSchema.safeParse(sustainLevel), slot = HumanVariantSamplerZoneIndexSchema.safeParse(zoneIndex);
  if (!original.success || !value.success || !slot.success) return false;
  const sampler = original.data.sampler, zone = sampler?.keyZones?.[slot.data];
  if (!sampler || !zone?.envelope) return false;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...original.data, sampler: { ...sampler,
    keyZones: sampler.keyZones!.map((row, index) => index === slot.data ? { ...row, envelope: { ...row.envelope!, sustainLevel: value.data } } : row) } }).success;
}


/** Remove optional decay/sustain from one recorded existing Zone envelope only. */
export function isHumanVariantSamplerZoneEnvelopeShapeResetEligible(context: HumanVariantDeviceBypassEditContext, device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  return isHumanVariantSamplerZoneRootNoteEditEligible(context, device, zoneIndex) && isHumanVariantSamplerZoneEnvelopeShapeResetValid(device, zoneIndex);
}
export function isHumanVariantSamplerZoneEnvelopeShapeResetValid(device: HumanVariantDeviceOriginal, zoneIndex: number): boolean {
  const original = HumanVariantDeviceOriginalSchema.safeParse(device), slot = HumanVariantSamplerZoneIndexSchema.safeParse(zoneIndex);
  if (!original.success || !slot.success) return false;
  const sampler = original.data.sampler, zone = sampler?.keyZones?.[slot.data];
  if (!sampler || !zone?.envelope || (zone.envelope.decaySeconds === undefined && zone.envelope.sustainLevel === undefined)) return false;
  const envelope = { ...zone.envelope }; delete envelope.decaySeconds; delete envelope.sustainLevel;
  return HumanVariantDeviceOriginalSchema.safeParse({ ...original.data, sampler: { ...sampler,
    keyZones: sampler.keyZones!.map((row, index) => index === slot.data ? { ...row, envelope } : row) } }).success;
}

const ObservedVariant = { expectedProject: HumanVariantProjectFrameSchema, expectedVariant: VariantFrame };
export function isHumanVariantAutomationLaneCreationEligible(context: HumanVariantAutomationPointEditContext, trackId: string, target: HumanVariantAutomationLaneOriginal['target']): boolean {
  if (target.kind === 'device' && target.samplerZoneId !== undefined) return false;
  const owner = context.tracks.find(track => track.id === trackId);
  if (!owner || owner.kind === 'folder' || !target || target.kind !== 'track' && target.kind !== 'device') return false;
  if (context.lanes.some(lane => {
    const original = lane.target;
    return lane.trackId === trackId && (target.kind === 'track' ? original.kind === 'track' && original.parameter === target.parameter
      : original.kind === 'device' && original.deviceId === target.deviceId && original.parameterId === target.parameterId && original.samplerZoneId === target.samplerZoneId);
  })) return false;
  if (target.kind === 'track') return target.parameter === 'gainDb' || target.parameter === 'pan';
  const device = context.devices.find(row => row.id === target.deviceId), parameter = device?.parameters.find(entry => entry.key === target.parameterId)?.parameter;
  return Boolean(device && device.trackId === owner.id && owner.deviceIds.includes(device.id) && parameter && parameter.id === target.parameterId && parameter.automatable);
}

const ComparedVariant = { ...ObservedVariant, expectedComparison: VariantComparisonCaptureSchema };
export const HumanVariantRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('remove'), expectedProject: HumanVariantProjectFrameSchema, expectedProjectName: AIMuseProjectSchema.shape.name, expectedVariant: HumanInactiveVariantOriginalSchema, retention: z.literal('preserve-snapshots') }).strict(),
  z.object({ action: z.literal('create'), expectedProject: HumanVariantProjectFrameSchema, name: Name }).strict(),
  z.object({ action: z.literal('compare'), ...ObservedVariant }).strict(),
  z.object({ action: z.literal('merge'), ...ComparedVariant, selection: VariantMergeSelectionSchema.optional() }).strict(),
  z.object({ action: z.literal('edit-track-name'), ...ComparedVariant, expectedTrack: VariantTrackFrame, name: Name }).strict(),
  z.object({ action: z.literal('add-track'), ...ComparedVariant, expectedTrackCreation: HumanVariantTrackCreationContextSchema, kind: z.enum(['audio', 'instrument']), name: Name, color: z.string().max(40).refine(value => value.length <= 40, 'Color exceeds 40 UTF-16 code units.') }).strict(),
  z.object({ action: z.literal('delete-track'), ...ComparedVariant, expectedTrackRemoval: HumanVariantTrackRemovalContextSchema, expectedTrack: VariantTrackFrame }).strict(),
  z.object({ action: z.literal('delete-clip'), ...ComparedVariant, expectedClipRemoval: HumanVariantClipRemovalContextSchema, expectedClip: VariantClipFrame }).strict(),
  z.object({ action: z.literal('delete-midi-pitch-bend'), ...ComparedVariant, expectedMidiPitchBendRemoval: HumanVariantMidiNoteCreationContextSchema, expectedClip: HumanVariantMidiNoteCreationClipSchema, expectedPitchBend: HumanVariantMidiPitchBendOriginalSchema }).strict(),
  z.object({ action: z.literal('delete-midi-control'), ...ComparedVariant, expectedMidiControlRemoval: HumanVariantMidiNoteCreationContextSchema, expectedClip: HumanVariantMidiNoteCreationClipSchema, expectedControl: HumanVariantMidiControlOriginalSchema }).strict(),
  z.object({ action: z.literal('delete-midi-note'), ...ComparedVariant, expectedMidiNoteRemoval: HumanVariantMidiNoteCreationContextSchema, expectedClip: HumanVariantMidiNoteCreationClipSchema, expectedNote: HumanVariantMidiNoteOriginalSchema }).strict(),
  z.object({ action: z.literal('edit-midi-note'), ...ComparedVariant, expectedMidiNoteEdit: HumanVariantMidiNoteCreationContextSchema, expectedClip: HumanVariantMidiNoteCreationClipSchema, expectedNote: HumanVariantMidiNoteOriginalSchema, note: HumanVariantMidiNoteCreationValueSchema }).strict(),
  z.object({ action: z.literal('move-device-owner'), ...ComparedVariant, expectedDeviceOwnerMove: HumanVariantDeviceRemovalContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, expectedSourceOwner: HumanVariantAutomationOwnerSchema, expectedDestinationOwner: HumanVariantAutomationOwnerSchema, index: HumanVariantDeviceChainIndexSchema }).strict(),
  z.object({ action: z.literal('add-builtin-device'), ...ComparedVariant, expectedDeviceCreation: HumanVariantDeviceBypassEditContextSchema, expectedOwner: HumanVariantAutomationOwnerSchema, builtinKind: HumanVariantBuiltinDeviceKindSchema }).strict(),
  z.object({ action: z.literal('delete-device'), ...ComparedVariant, expectedDeviceRemoval: HumanVariantDeviceRemovalContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema }).strict(),
  z.object({ action: z.literal('move-device-chain'), ...ComparedVariant, expectedDeviceChainMove: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, index: HumanVariantDeviceChainIndexSchema }).strict(),
  z.object({ action: z.literal('delete-sfx-deliverable'), ...ComparedVariant, expectedSfxDeliverableEdit: HumanVariantSfxDeliverableEditContextSchema, expectedDeliverable: HumanVariantSfxDeliverableOriginalSchema }).strict(),
  z.object({ action: z.literal('add-sfx-deliverable'), ...ComparedVariant, expectedSfxDeliverableEdit: HumanVariantSfxDeliverableEditContextSchema, value: HumanVariantSfxDeliverableCreationValueSchema }).strict(),
  z.object({ action: z.literal('edit-sfx-deliverable-custom-loop-range'), ...ComparedVariant, expectedSfxDeliverableLoopRangeEdit: HumanVariantSfxDeliverableLoopRangeEditContextSchema, expectedDeliverable: HumanVariantSfxDeliverableOriginalSchema, customLoopRange: HumanVariantSfxDeliverableCustomLoopRangeSchema }).strict(),
  z.object({ action: z.literal('edit-sfx-deliverable-loop-end-sample'), ...ComparedVariant, expectedSfxDeliverableEdit: HumanVariantSfxDeliverableEditContextSchema, expectedDeliverable: HumanVariantSfxDeliverableOriginalSchema, loopEndSample: HumanVariantSfxDeliverableLoopEndSampleSchema }).strict(),
  z.object({ action: z.literal('edit-sfx-deliverable-loop-start-sample'), ...ComparedVariant, expectedSfxDeliverableEdit: HumanVariantSfxDeliverableEditContextSchema, expectedDeliverable: HumanVariantSfxDeliverableOriginalSchema, loopStartSample: HumanVariantSfxDeliverableLoopStartSampleSchema }).strict(),
  z.object({ action: z.literal('edit-sfx-deliverable-seamless-loop'), ...ComparedVariant, expectedSfxDeliverableEdit: HumanVariantSfxDeliverableEditContextSchema, expectedDeliverable: HumanVariantSfxDeliverableOriginalSchema, seamlessLoop: HumanVariantSfxDeliverableSeamlessLoopSchema }).strict(),
  z.object({ action: z.literal('edit-sfx-deliverable-end-tick'), ...ComparedVariant, expectedSfxDeliverableEdit: HumanVariantSfxDeliverableEditContextSchema, expectedDeliverable: HumanVariantSfxDeliverableOriginalSchema, endTick: HumanVariantSfxDeliverableEndTickSchema }).strict(),
  z.object({ action: z.literal('edit-sfx-deliverable-start-tick'), ...ComparedVariant, expectedSfxDeliverableEdit: HumanVariantSfxDeliverableEditContextSchema, expectedDeliverable: HumanVariantSfxDeliverableOriginalSchema, startTick: HumanVariantSfxDeliverableStartTickSchema }).strict(),
  z.object({ action: z.literal('edit-sfx-deliverable-tags'), ...ComparedVariant, expectedSfxDeliverableEdit: HumanVariantSfxDeliverableEditContextSchema, expectedDeliverable: HumanVariantSfxDeliverableOriginalSchema, tags: HumanVariantSfxDeliverableTagsSchema }).strict(),
  z.object({ action: z.literal('edit-sfx-deliverable-tail'), ...ComparedVariant, expectedSfxDeliverableEdit: HumanVariantSfxDeliverableEditContextSchema, expectedDeliverable: HumanVariantSfxDeliverableOriginalSchema, tailMilliseconds: HumanVariantSfxDeliverableTailSchema }).strict(),
  z.object({ action: z.literal('edit-sfx-deliverable-seed'), ...ComparedVariant, expectedSfxDeliverableEdit: HumanVariantSfxDeliverableEditContextSchema, expectedDeliverable: HumanVariantSfxDeliverableOriginalSchema, seed: HumanVariantSfxDeliverableSeedSchema }).strict(),
  z.object({ action: z.literal('edit-sfx-deliverable-timing-range'), ...ComparedVariant, expectedSfxDeliverableEdit: HumanVariantSfxDeliverableEditContextSchema, expectedDeliverable: HumanVariantSfxDeliverableOriginalSchema, timingRangeMilliseconds: HumanVariantSfxDeliverableTimingRangeSchema }).strict(),
  z.object({ action: z.literal('edit-sfx-deliverable-gain-range'), ...ComparedVariant, expectedSfxDeliverableEdit: HumanVariantSfxDeliverableEditContextSchema, expectedDeliverable: HumanVariantSfxDeliverableOriginalSchema, gainRangeDb: HumanVariantSfxDeliverableGainRangeSchema }).strict(),
  z.object({ action: z.literal('edit-sfx-deliverable-pitch-range'), ...ComparedVariant, expectedSfxDeliverableEdit: HumanVariantSfxDeliverableEditContextSchema, expectedDeliverable: HumanVariantSfxDeliverableOriginalSchema, pitchRangeSemitones: HumanVariantSfxDeliverablePitchRangeSchema }).strict(),
  z.object({ action: z.literal('edit-sfx-deliverable-naming-template'), ...ComparedVariant, expectedSfxDeliverableEdit: HumanVariantSfxDeliverableEditContextSchema, expectedDeliverable: HumanVariantSfxDeliverableOriginalSchema, namingTemplate: HumanVariantSfxDeliverableNamingTemplateSchema }).strict(),
  z.object({ action: z.literal('edit-sfx-deliverable-target-lufs'), ...ComparedVariant, expectedSfxDeliverableEdit: HumanVariantSfxDeliverableEditContextSchema, expectedDeliverable: HumanVariantSfxDeliverableOriginalSchema, targetLufs: HumanVariantSfxDeliverableTargetLufsSchema }).strict(),
  z.object({ action: z.literal('duplicate-midi-notes'), ...ComparedVariant, expectedMidiNoteOffsetDuplication: HumanVariantMidiNoteOffsetDuplicationContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantMidiNoteOffsetDuplicationOriginalSchema, noteIds: HumanVariantMidiNoteOffsetDuplicationNoteIdsSchema, offsetTicks: HumanVariantMidiNoteOffsetDuplicationOffsetTicksSchema }).strict(),
  z.object({ action: z.literal('move-midi-events'), ...ComparedVariant, expectedMidiEventGroupMove: HumanVariantMidiEventGroupMoveContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantMidiEventGroupMoveOriginalSchema, eventKind: HumanVariantMidiEventGroupMoveKindSchema, eventIds: HumanVariantMidiEventGroupMoveEventIdsSchema, deltaTicks: HumanVariantMidiEventGroupMoveDeltaTicksSchema, deltaValue: HumanVariantMidiEventGroupMoveDeltaValueSchema }).strict(),
  z.object({ action: z.literal('delete-midi-events'), ...ComparedVariant, expectedMidiEventPhraseRemoval: HumanVariantMidiEventPhraseRemovalContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantMidiEventPhraseRemovalOriginalSchema, eventKind: HumanVariantMidiEventPhraseRemovalKindSchema, eventIds: HumanVariantMidiEventPhraseRemovalEventIdsSchema }).strict(),
  z.object({ action: z.literal('resize-midi-notes'), ...ComparedVariant, expectedMidiNoteResize: HumanVariantMidiNoteResizeContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantMidiNoteResizeOriginalSchema, noteIds: HumanVariantMidiNoteResizeNoteIdsSchema, deltaTicks: HumanVariantMidiNoteResizeDeltaSchema }).strict(),
  z.object({ action: z.literal('move-midi-notes'), ...ComparedVariant, expectedMidiNoteMove: HumanVariantMidiNoteMoveContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantMidiNoteMoveOriginalSchema, noteIds: HumanVariantMidiNoteMoveNoteIdsSchema, deltaTicks: HumanVariantMidiNoteMoveDeltasSchema.shape.deltaTicks, deltaPitch: HumanVariantMidiNoteMoveDeltasSchema.shape.deltaPitch }).strict(),
  z.object({ action: z.literal('shift-midi-note-velocities'), ...ComparedVariant, expectedMidiNoteVelocityShift: HumanVariantMidiNoteVelocityShiftContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantMidiNoteVelocityShiftOriginalSchema, noteIds: HumanVariantMidiNoteVelocityShiftNoteIdsSchema, velocityDelta: HumanVariantMidiNoteVelocityShiftDeltaSchema }).strict(),
  z.object({ action: z.literal('edit-midi-note-group-property'), ...ComparedVariant, expectedMidiNoteGroupProperty: HumanVariantMidiNoteGroupPropertyContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantMidiNoteGroupPropertyOriginalSchema, noteIds: HumanVariantMidiNoteGroupPropertyNoteIdsSchema, primaryNoteId: HumanVariantMidiNoteGroupPropertyPrimaryIdSchema, change: HumanVariantMidiNoteGroupPropertyChangeSchema }).strict(),
  z.object({ action: z.literal('delete-midi-notes'), ...ComparedVariant, expectedMidiNotePhraseRemoval: HumanVariantMidiNotePhraseRemovalContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantMidiNotePhraseRemovalOriginalSchema, noteIds: HumanVariantMidiNotePhraseRemovalNoteIdsSchema }).strict(),
  z.object({ action: z.literal('arpeggiate-midi-notes'), ...ComparedVariant, expectedMidiNoteArpeggiation: HumanVariantMidiNoteArpeggiationContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantMidiNoteArpeggiationOriginalSchema, noteIds: HumanVariantMidiNoteArpeggiationNoteIdsSchema, stepTicks: HumanVariantMidiNoteArpeggiationStepTicksSchema }).strict(),
  z.object({ action: z.literal('legato-midi-notes'), ...ComparedVariant, expectedMidiNoteLegato: HumanVariantMidiNoteLegatoContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantMidiNoteLegatoOriginalSchema, noteIds: HumanVariantMidiNoteLegatoNoteIdsSchema, gapTicks: HumanVariantMidiNoteLegatoGapTicksSchema }).strict(),
  z.object({ action: z.literal('humanize-midi-notes'), ...ComparedVariant, expectedMidiNoteHumanization: HumanVariantMidiNoteHumanizationContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantMidiNoteHumanizationOriginalSchema, noteIds: HumanVariantMidiNoteHumanizationNoteIdsSchema, ...HumanVariantMidiNoteHumanizationSettingsSchema.shape }).strict(),
  z.object({ action: z.literal('transpose-midi-notes'), ...ComparedVariant, expectedMidiNoteTransposition: HumanVariantMidiNoteTranspositionContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantMidiNoteTranspositionOriginalSchema, noteIds: HumanVariantMidiNoteTranspositionNoteIdsSchema, semitones: HumanVariantMidiNoteTranspositionSemitonesSchema }).strict(),
  MidiGrooveInputSchema.safeExtend({ action: z.literal('groove-midi-notes'), ...ComparedVariant, expectedMidiGroove: HumanVariantMidiGrooveContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantMidiGrooveOriginalSchema }).strict(),
  z.object({ action: z.literal('quantize-midi-notes'), ...ComparedVariant, expectedMidiNoteQuantization: HumanVariantMidiNoteQuantizationContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantMidiNoteQuantizationOriginalSchema, noteIds: HumanVariantMidiNoteQuantizationNoteIdsSchema, ...HumanVariantMidiNoteQuantizationSettingsSchema.shape }).strict(),
  z.object({ action: z.literal('transform-midi-event-phrase'), ...ComparedVariant, expectedMidiEventPhraseTransform: HumanVariantMidiEventPhraseTransformContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantMidiEventPhraseTransformOriginalSchema, eventKind: HumanVariantMidiEventPhraseTransformKindSchema, eventIds: HumanVariantMidiEventPhraseTransformEventIdsSchema, ...HumanVariantMidiEventPhraseTransformSettingsSchema.shape }).strict(),
  z.object({ action: z.literal('duplicate-midi-event-phrase'), ...ComparedVariant, expectedMidiEventPhraseDuplication: HumanVariantMidiEventPhraseDuplicationContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantMidiEventPhraseDuplicationOriginalSchema, eventKind: HumanVariantMidiEventPhraseDuplicationKindSchema, eventIds: HumanVariantMidiEventPhraseDuplicationEventIdsSchema, destinationTick: HumanVariantMidiEventPhraseDuplicationDestinationSchema }).strict(),
  z.object({ action: z.literal('duplicate-midi-note-phrase'), ...ComparedVariant, expectedMidiNotePhraseDuplication: HumanVariantMidiNotePhraseDuplicationContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantMidiNotePhraseDuplicationOriginalSchema, noteIds: HumanVariantMidiNotePhraseDuplicationNoteIdsSchema, destinationTick: HumanVariantMidiNotePhraseDuplicationDestinationSchema }).strict(),
  z.object({ action: z.literal('split-audio-clip-midpoint'), ...ComparedVariant, expectedAudioClipMidpointSplit: HumanVariantAudioClipMidpointSplitContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantAudioClipMidpointSplitOriginalSchema }).strict(),
  z.object({ action: z.literal('split-midi-clip-midpoint'), ...ComparedVariant, expectedMidiClipMidpointSplit: HumanVariantMidiClipMidpointSplitContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantMidiClipMidpointSplitOriginalSchema }).strict(),
  z.object({ action: z.literal('assign-clip-take-lane'), ...ComparedVariant, expectedClipTakeLaneAssignment: HumanVariantClipTakeLaneAssignmentContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedClip: HumanVariantClipTakeLaneAssignmentOriginalSchema, expectedTakeLane: HumanVariantClipTakeLaneAssignmentLaneSchema.nullable() }).strict(),
  z.object({ action: z.literal('select-take-lane'), ...ComparedVariant, expectedTakeLaneSelection: HumanVariantTakeLaneSelectionContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedTakeLane: HumanVariantTakeLaneSelectionOriginalSchema.nullable() }).strict(),
  z.object({ action: z.literal('edit-audio-comp-playback'), ...ComparedVariant, expectedAudioCompPlayback: HumanVariantAudioCompPlaybackContextSchema, expectedTrack: HumanVariantSendEndpointSchema, compPlaybackEnabled: HumanVariantAudioCompPlaybackEnabledSchema }).strict(),
  z.object({ action: z.literal('move-track-sibling'), ...ComparedVariant, expectedTrackSiblingEdit: HumanVariantSendCreationContextSchema, expectedTrack: HumanVariantSendEndpointSchema, direction: HumanVariantTrackSiblingDirectionSchema }).strict(),
  z.object({ action: z.literal('move-track-parent'), ...ComparedVariant, expectedTrackParentEdit: HumanVariantSendCreationContextSchema, expectedTrack: HumanVariantSendEndpointSchema, expectedParent: HumanVariantSendEndpointSchema.nullable() }).strict(),
  z.object({ action: z.literal('edit-track-armed'), ...ComparedVariant, expectedTrackArmedEdit: HumanVariantSendCreationContextSchema, expectedTrack: HumanVariantSendEndpointSchema, armed: HumanVariantTrackArmedSchema }).strict(),
  z.object({ action: z.literal('edit-track-collapsed'), ...ComparedVariant, expectedTrackCollapsedEdit: HumanVariantSendCreationContextSchema, expectedTrack: HumanVariantSendEndpointSchema, collapsed: HumanVariantTrackCollapsedSchema }).strict(),
  z.object({ action: z.literal('edit-track-output'), ...ComparedVariant, expectedTrackOutputEdit: HumanVariantSendCreationContextSchema, expectedSource: HumanVariantSendEndpointSchema, expectedDestination: HumanVariantSendEndpointSchema }).strict(),
  z.object({ action: z.literal('add-sidechain'), ...ComparedVariant, expectedSidechainCreation: HumanVariantSendCreationContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, expectedSource: HumanVariantSendEndpointSchema }).strict(),
  z.object({ action: z.literal('edit-sidechain-source'), ...ComparedVariant, expectedSidechainSourceEdit: HumanVariantSendCreationContextSchema, expectedRoute: HumanVariantSidechainOriginalSchema, expectedSource: HumanVariantSendEndpointSchema }).strict(),
  z.object({ action: z.literal('delete-sidechain'), ...ComparedVariant, expectedSidechainRemoval: HumanVariantSendCreationContextSchema, expectedRoute: HumanVariantSidechainOriginalSchema }).strict(),
  z.object({ action: z.literal('edit-sidechain-enabled'), ...ComparedVariant, expectedSidechainEnabledEdit: HumanVariantSendCreationContextSchema, expectedRoute: HumanVariantSidechainOriginalSchema, enabled: HumanVariantSidechainEnabledSchema }).strict(),
  z.object({ action: z.literal('add-return-send'), ...ComparedVariant, expectedReturnSendCreation: HumanVariantSendCreationContextSchema, expectedSource: HumanVariantSendEndpointSchema }).strict(),
  z.object({ action: z.literal('edit-send-destination'), ...ComparedVariant, expectedSendDestinationEdit: HumanVariantSendCreationContextSchema, expectedSend: HumanVariantSendOriginalSchema, expectedDestination: HumanVariantSendEndpointSchema }).strict(),
  z.object({ action: z.literal('add-send'), ...ComparedVariant, expectedSendCreation: HumanVariantSendCreationContextSchema, expectedSource: HumanVariantSendEndpointSchema, expectedDestination: HumanVariantSendEndpointSchema }).strict(),
  z.object({ action: z.literal('delete-send'), ...ComparedVariant, expectedSendEdit: HumanVariantSendEditContextSchema, expectedSend: HumanVariantSendOriginalSchema }).strict(),
  z.object({ action: z.literal('edit-send-enabled'), ...ComparedVariant, expectedSendEdit: HumanVariantSendEditContextSchema, expectedSend: HumanVariantSendOriginalSchema, enabled: HumanVariantSendEnabledSchema }).strict(),
  z.object({ action: z.literal('edit-send-pre-fader'), ...ComparedVariant, expectedSendEdit: HumanVariantSendEditContextSchema, expectedSend: HumanVariantSendOriginalSchema, preFader: HumanVariantSendPreFaderSchema }).strict(),
  z.object({ action: z.literal('edit-send-gain'), ...ComparedVariant, expectedSendEdit: HumanVariantSendEditContextSchema, expectedSend: HumanVariantSendOriginalSchema, gainDb: HumanVariantSendGainSchema }).strict(),
  z.object({ action: z.literal('edit-sfx-deliverable-export-format'), ...ComparedVariant, expectedSfxDeliverableEdit: HumanVariantSfxDeliverableEditContextSchema, expectedDeliverable: HumanVariantSfxDeliverableOriginalSchema, exportFormat: HumanVariantSfxDeliverableExportFormatSchema }).strict(),
  z.object({ action: z.literal('edit-sfx-deliverable-variant-count'), ...ComparedVariant, expectedSfxDeliverableEdit: HumanVariantSfxDeliverableEditContextSchema, expectedDeliverable: HumanVariantSfxDeliverableOriginalSchema, variantCount: HumanVariantSfxDeliverableVariantCountSchema }).strict(),
  z.object({ action: z.literal('edit-sfx-deliverable-name'), ...ComparedVariant, expectedSfxDeliverableEdit: HumanVariantSfxDeliverableEditContextSchema, expectedDeliverable: HumanVariantSfxDeliverableOriginalSchema, name: HumanVariantSfxDeliverableNameSchema }).strict(),
  z.object({ action: z.literal('edit-soundfont-library'), ...ComparedVariant, expectedSoundFontLibraryEdit: HumanVariantSoundFontLibraryEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, librarySelection: HumanVariantSoundFontLibrarySelectionSchema }).strict(),
  z.object({ action: z.literal('edit-imported-soundfont-preset'), ...ComparedVariant, expectedImportedSoundFontPresetEdit: HumanVariantImportedSoundFontPresetEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, preset: HumanVariantSoundFontPresetOriginalSchema }).strict(),
  z.object({ action: z.literal('edit-soundfont-preset'), ...ComparedVariant, expectedSoundFontPresetEdit: HumanVariantSoundFontPresetEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, preset: HumanVariantSoundFontPresetOriginalSchema }).strict(),
  z.object({ action: z.literal('edit-device-parameter'), ...ComparedVariant, expectedDeviceParameterEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, expectedParameter: HumanVariantDeviceParameterOriginalSchema, value: HumanVariantDeviceParameterValueSchema }).strict(),
  z.object({ action: z.literal('edit-sampler-reverse'), ...ComparedVariant, expectedSamplerReverseEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, reverse: HumanVariantSamplerReverseSchema }).strict(),
  z.object({ action: z.literal('edit-sampler-loop'), ...ComparedVariant, expectedSamplerLoopEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, loopEnabled: HumanVariantSamplerLoopEnabledSchema }).strict(),
  z.object({ action: z.literal('edit-sampler-root-note'), ...ComparedVariant, expectedSamplerRootNoteEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, rootNote: HumanVariantSamplerRootNoteSchema }).strict(),
  z.object({ action: z.literal('edit-sampler-zone-root-note'), ...ComparedVariant, expectedSamplerZoneRootNoteEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema, rootNote: HumanVariantSamplerRootNoteSchema }).strict(),
  z.object({ action: z.literal('edit-sampler-zone-tune'), ...ComparedVariant, expectedSamplerZoneTuneEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema, tuneSemitones: HumanVariantSamplerZoneTuneSchema }).strict(),
  z.object({ action: z.literal('edit-sampler-zone-reverse'), ...ComparedVariant, expectedSamplerZoneReverseEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema, reverse: HumanVariantSamplerZoneReverseSchema }).strict(),
  z.object({ action: z.literal('remove-sampler-zone'), ...ComparedVariant, expectedSamplerZoneRemoval: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema }).strict(),
  z.object({ action: z.literal('move-sampler-zone'), ...ComparedVariant, expectedSamplerZoneMoveEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema, direction: HumanVariantSamplerZoneMoveDirectionSchema }).strict(),
  z.object({ action: z.literal('edit-sampler-zone-loop'), ...ComparedVariant, expectedSamplerZoneLoopEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema, loopEnabled: HumanVariantSamplerZoneLoopSchema }).strict(),
  z.object({ action: z.literal('edit-sampler-zone-crossfade'), ...ComparedVariant, expectedSamplerZoneCrossfadeEdit: HumanVariantSamplerSourceContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema, loopCrossfadeSamples: HumanVariantSamplerZoneCrossfadeSchema }).strict(),
  z.object({ action: z.literal('edit-sampler-crossfade'), ...ComparedVariant, expectedSamplerCrossfadeEdit: HumanVariantSamplerSourceContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, loopCrossfadeSamples: HumanVariantSamplerCrossfadeSchema }).strict(),
  z.object({ action: z.literal('reset-sampler-zone-region'), ...ComparedVariant, expectedSamplerZoneRegionReset: HumanVariantSamplerSourceContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema }).strict(),
  z.object({ action: z.literal('reset-sampler-region'), ...ComparedVariant, expectedSamplerRegionReset: HumanVariantSamplerSourceContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema }).strict(),
  z.object({ action: z.literal('edit-sampler-region'), ...ComparedVariant, expectedSamplerRegionEdit: HumanVariantSamplerSourceContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, sourceStartSample: HumanVariantSamplerSourceStartSchema, sourceDurationSamples: HumanVariantSamplerSourceDurationSchema }).strict(),
  z.object({ action: z.literal('edit-sampler-zone-region'), ...ComparedVariant, expectedSamplerZoneRegionEdit: HumanVariantSamplerSourceContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema, sourceStartSample: HumanVariantSamplerZoneSourceStartSchema, sourceDurationSamples: HumanVariantSamplerZoneSourceDurationSchema }).strict(),
  z.object({ action: z.literal('edit-drum-pad-tune'), ...ComparedVariant, expectedDrumPadTuneEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, padNote: HumanVariantDrumPadNoteSchema, expectedPad: HumanVariantDrumPadOriginalSchema, tuneSemitones: HumanVariantDrumPadTuneSchema }).strict(),
  z.object({ action: z.literal('edit-drum-pad-choke'), ...ComparedVariant, expectedDrumPadChokeEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, padNote: HumanVariantDrumPadNoteSchema, expectedPad: HumanVariantDrumPadOriginalSchema, chokeGroup: HumanVariantDrumPadChokeSchema }).strict(),
  z.object({ action: z.literal('reset-drum-layer-level-tune'), ...ComparedVariant, expectedDrumLayerLevelTuneReset: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, padNote: HumanVariantDrumPadNoteSchema, expectedPad: HumanVariantDrumPadOriginalSchema, layerIndex: HumanVariantDrumLayerIndexSchema, expectedLayer: HumanVariantDrumLayerOriginalSchema }).strict(),
  z.object({ action: z.literal('remove-drum-layer'), ...ComparedVariant, expectedDrumLayerRemoval: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, padNote: HumanVariantDrumPadNoteSchema, expectedPad: HumanVariantDrumPadOriginalSchema, layerIndex: HumanVariantDrumLayerIndexSchema, expectedLayer: HumanVariantDrumLayerOriginalSchema }).strict(),
  z.object({ action: z.literal('edit-drum-layer-band'), ...ComparedVariant, expectedDrumLayerBandEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, padNote: HumanVariantDrumPadNoteSchema, expectedPad: HumanVariantDrumPadOriginalSchema, layerIndex: HumanVariantDrumLayerIndexSchema, expectedLayer: HumanVariantDrumLayerOriginalSchema, lower: HumanVariantDrumLayerVelocitySchema, upper: HumanVariantDrumLayerVelocitySchema }).strict(),
  z.object({ action: z.literal('edit-drum-layer-name'), ...ComparedVariant, expectedDrumLayerNameEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, padNote: HumanVariantDrumPadNoteSchema, expectedPad: HumanVariantDrumPadOriginalSchema, layerIndex: HumanVariantDrumLayerIndexSchema, expectedLayer: HumanVariantDrumLayerOriginalSchema, name: HumanVariantDrumLayerNameSchema }).strict(),
  z.object({ action: z.literal('edit-drum-layer-tune'), ...ComparedVariant, expectedDrumLayerTuneEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, padNote: HumanVariantDrumPadNoteSchema, expectedPad: HumanVariantDrumPadOriginalSchema, layerIndex: HumanVariantDrumLayerIndexSchema, expectedLayer: HumanVariantDrumLayerOriginalSchema, tuneSemitones: HumanVariantDrumLayerTuneSchema }).strict(),
  z.object({ action: z.literal('edit-drum-layer-gain'), ...ComparedVariant, expectedDrumLayerGainEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, padNote: HumanVariantDrumPadNoteSchema, expectedPad: HumanVariantDrumPadOriginalSchema, layerIndex: HumanVariantDrumLayerIndexSchema, expectedLayer: HumanVariantDrumLayerOriginalSchema, gainDb: HumanVariantDrumLayerGainSchema }).strict(),
  z.object({ action: z.literal('create-drum-pad'), ...ComparedVariant, expectedDrumPadCreation: HumanVariantDrumSourceContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, padNote: HumanVariantDrumPadNoteSchema, assetId: HumanVariantDrumPadSourceAssetIdSchema, expectedSource: HumanVariantDrumSourceOriginalSchema }).strict(),
  z.object({ action: z.literal('create-drum-layer'), ...ComparedVariant, expectedDrumLayerCreation: HumanVariantDrumSourceContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, padNote: HumanVariantDrumPadNoteSchema, expectedPad: HumanVariantDrumPadOriginalSchema, layer: HumanVariantDrumLayerOriginalSchema, expectedSource: HumanVariantDrumSourceOriginalSchema }).strict(),
  z.object({ action: z.literal('edit-drum-layer-source'), ...ComparedVariant, expectedDrumLayerSourceEdit: HumanVariantDrumSourceContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, padNote: HumanVariantDrumPadNoteSchema, expectedPad: HumanVariantDrumPadOriginalSchema, layerIndex: HumanVariantDrumLayerIndexSchema, expectedLayer: HumanVariantDrumLayerOriginalSchema, assetId: HumanVariantDrumPadSourceAssetIdSchema, expectedSource: HumanVariantDrumSourceOriginalSchema }).strict(),
  z.object({ action: z.literal('edit-drum-pad-source'), ...ComparedVariant, expectedDrumPadSourceEdit: HumanVariantDrumSourceContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, padNote: HumanVariantDrumPadNoteSchema, expectedPad: HumanVariantDrumPadOriginalSchema, assetId: HumanVariantDrumPadSourceAssetIdSchema, expectedSource: HumanVariantDrumSourceOriginalSchema }).strict(),
  z.object({ action: z.literal('remove-drum-pad'), ...ComparedVariant, expectedDrumPadRemoval: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, padNote: HumanVariantDrumPadNoteSchema, expectedPad: HumanVariantDrumPadOriginalSchema }).strict(),
  z.object({ action: z.literal('edit-drum-pad-gain'), ...ComparedVariant, expectedDrumPadGainEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, padNote: HumanVariantDrumPadNoteSchema, expectedPad: HumanVariantDrumPadOriginalSchema, gainDb: HumanVariantDrumPadGainSchema }).strict(),
  z.object({ action: z.literal('edit-sampler-zone-gain'), ...ComparedVariant, expectedSamplerZoneGainEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema, gainDb: HumanVariantSamplerZoneGainSchema }).strict(),
  z.object({ action: z.literal('edit-sampler-zone-lower-velocity'), ...ComparedVariant, expectedSamplerZoneLowerVelocityEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema, lowerVelocity: HumanVariantSamplerZoneLowerVelocitySchema }).strict(),
  z.object({ action: z.literal('edit-sampler-zone-upper-velocity'), ...ComparedVariant, expectedSamplerZoneUpperVelocityEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema, upperVelocity: HumanVariantSamplerZoneUpperVelocitySchema }).strict(),
  z.object({ action: z.literal('edit-sampler-zone-lower-key'), ...ComparedVariant, expectedSamplerZoneLowerKeyEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema, lowerKey: HumanVariantSamplerZoneLowerKeySchema }).strict(),
  z.object({ action: z.literal('edit-sampler-zone-upper-key'), ...ComparedVariant, expectedSamplerZoneUpperKeyEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema, upperKey: HumanVariantSamplerZoneUpperKeySchema }).strict(),
  z.object({ action: z.literal('edit-sampler-zone-name'), ...ComparedVariant, expectedSamplerZoneNameEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema, name: HumanVariantSamplerZoneNameSchema }).strict(),
  z.object({ action: z.literal('edit-sampler-zone-envelope-mode'), ...ComparedVariant, expectedSamplerZoneEnvelopeModeEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema, mode: HumanVariantSamplerZoneEnvelopeModeSchema }).strict(),
  z.object({ action: z.literal('edit-sampler-zone-attack'), ...ComparedVariant, expectedSamplerZoneAttackEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema, attackSeconds: HumanVariantSamplerZoneAttackSchema }).strict(),
  z.object({ action: z.literal('edit-sampler-zone-release'), ...ComparedVariant, expectedSamplerZoneReleaseEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema, releaseSeconds: HumanVariantSamplerZoneReleaseSchema }).strict(),
  z.object({ action: z.literal('edit-sampler-zone-decay'), ...ComparedVariant, expectedSamplerZoneDecayEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema, decaySeconds: HumanVariantSamplerZoneDecaySchema }).strict(),
  z.object({ action: z.literal('edit-sampler-zone-sustain'), ...ComparedVariant, expectedSamplerZoneSustainEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema, sustainLevel: HumanVariantSamplerZoneSustainSchema }).strict(),
  z.object({ action: z.literal('reset-sampler-zone-envelope-shape'), ...ComparedVariant, expectedSamplerZoneEnvelopeShapeReset: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, zoneIndex: HumanVariantSamplerZoneIndexSchema, expectedZone: HumanVariantSamplerKeyZoneOriginalSchema }).strict(),
  z.object({ action: z.literal('edit-device-bypass'), ...ComparedVariant, expectedDeviceBypassEdit: HumanVariantDeviceBypassEditContextSchema, expectedDevice: HumanVariantDeviceOriginalSchema, bypassed: HumanVariantDeviceBypassSchema }).strict(),
  z.object({ action: z.literal('edit-automation-lane-bypass'), ...ComparedVariant, expectedAutomationLaneBypassEdit: HumanVariantAutomationPointEditContextSchema, expectedLane: HumanVariantAutomationLaneOriginalSchema, bypassed: HumanVariantAutomationLaneBypassSchema }).strict(),
  z.object({ action: z.literal('delete-automation-lane'), ...ComparedVariant, expectedAutomationLaneRemoval: HumanVariantAutomationPointEditContextSchema, expectedLane: HumanVariantAutomationLaneOriginalSchema }).strict(),
  z.object({ action: z.literal('edit-automation-lane'), ...ComparedVariant, expectedAutomationLaneEdit: HumanVariantAutomationPointEditContextSchema, expectedLane: HumanVariantAutomationLaneOriginalSchema, flags: HumanVariantAutomationLaneFlagsSchema }).strict(),
  z.object({ action: z.literal('add-automation-lane'), ...ComparedVariant, expectedAutomationLaneCreation: HumanVariantAutomationPointEditContextSchema, expectedTrack: HumanVariantAutomationOwnerSchema, target: HumanVariantAutomationTargetSchema }).strict(),
  z.object({ action: z.literal('add-automation-point'), ...ComparedVariant, expectedAutomationPointCreation: HumanVariantAutomationPointEditContextSchema, expectedLane: HumanVariantAutomationLaneOriginalSchema, point: HumanVariantAutomationPointValueSchema }).strict(),
  z.object({ action: z.literal('copy-automation-points-to-lane'), ...ComparedVariant, expectedAutomationPointLaneCopy: HumanVariantAutomationPointLaneCopyContextSchema, expectedSourceLane: HumanVariantAutomationLaneOriginalSchema, expectedDestinationLane: HumanVariantAutomationLaneOriginalSchema, pointIds: HumanVariantAutomationPointLaneCopyPointIdsSchema, destinationTick: HumanVariantAutomationPointLaneCopyDestinationTickSchema }).strict(),
  z.object({ action: z.literal('scale-automation-points'), ...ComparedVariant, expectedAutomationPointGroupScale: HumanVariantAutomationPointGroupScaleContextSchema, expectedLane: HumanVariantAutomationLaneOriginalSchema, pointIds: HumanVariantAutomationPointGroupScalePointIdsSchema, settings: HumanVariantAutomationPointGroupScaleSettingsSchema }).strict(),
  z.object({ action: z.literal('duplicate-automation-points'), ...ComparedVariant, expectedAutomationPointGroupDuplication: HumanVariantAutomationPointGroupDuplicationContextSchema, expectedLane: HumanVariantAutomationLaneOriginalSchema, pointIds: HumanVariantAutomationPointGroupDuplicationPointIdsSchema, destinationTick: HumanVariantAutomationPointGroupDuplicationDestinationTickSchema }).strict(),
  z.object({ action: z.literal('edit-automation-point-group'), ...ComparedVariant, expectedAutomationPointGroupProperty: HumanVariantAutomationPointGroupPropertyContextSchema, expectedLane: HumanVariantAutomationLaneOriginalSchema, pointIds: HumanVariantAutomationPointGroupPropertyPointIdsSchema, primaryPointId: HumanVariantAutomationPointGroupPropertyPrimaryIdSchema, change: HumanVariantAutomationPointGroupPropertyChangeSchema }).strict(),
  z.object({ action: z.literal('move-automation-points'), ...ComparedVariant, expectedAutomationPointGroupMove: HumanVariantAutomationPointGroupMoveContextSchema, expectedLane: HumanVariantAutomationLaneOriginalSchema, pointIds: HumanVariantAutomationPointGroupMovePointIdsSchema, deltaTicks: HumanVariantAutomationPointGroupMoveDeltaTicksSchema, deltaValue: HumanVariantAutomationPointGroupMoveDeltaValueSchema }).strict(),
  z.object({ action: z.literal('delete-automation-points'), ...ComparedVariant, expectedAutomationPointGroupRemoval: HumanVariantAutomationPointGroupRemovalContextSchema, expectedLane: HumanVariantAutomationLaneOriginalSchema, pointIds: HumanVariantAutomationPointGroupRemovalPointIdsSchema }).strict(),
  z.object({ action: z.literal('delete-automation-point'), ...ComparedVariant, expectedAutomationPointRemoval: HumanVariantAutomationPointEditContextSchema, expectedLane: HumanVariantAutomationLaneOriginalSchema, expectedPoint: HumanVariantAutomationPointOriginalSchema }).strict(),
  z.object({ action: z.literal('edit-automation-point'), ...ComparedVariant, expectedAutomationPointEdit: HumanVariantAutomationPointEditContextSchema, expectedLane: HumanVariantAutomationLaneOriginalSchema, expectedPoint: HumanVariantAutomationPointOriginalSchema, point: HumanVariantAutomationPointValueSchema }).strict(),
  z.object({ action: z.literal('edit-midi-pitch-bend'), ...ComparedVariant, expectedMidiPitchBendEdit: HumanVariantMidiNoteCreationContextSchema, expectedClip: HumanVariantMidiNoteCreationClipSchema, expectedPitchBend: HumanVariantMidiPitchBendOriginalSchema, pitchBend: HumanVariantMidiPitchBendCreationValueSchema }).strict(),
  z.object({ action: z.literal('edit-midi-control'), ...ComparedVariant, expectedMidiControlEdit: HumanVariantMidiNoteCreationContextSchema, expectedClip: HumanVariantMidiNoteCreationClipSchema, expectedControl: HumanVariantMidiControlOriginalSchema, control: HumanVariantMidiControlCreationValueSchema }).strict(),
  z.object({ action: z.literal('add-midi-note'), ...ComparedVariant, expectedMidiNoteCreation: HumanVariantMidiNoteCreationContextSchema, expectedClip: HumanVariantMidiNoteCreationClipSchema, note: HumanVariantMidiNoteCreationValueSchema }).strict(),
  z.object({ action: z.literal('add-midi-pitch-bend'), ...ComparedVariant, expectedMidiPitchBendCreation: HumanVariantMidiNoteCreationContextSchema, expectedClip: HumanVariantMidiNoteCreationClipSchema, pitchBend: HumanVariantMidiPitchBendCreationValueSchema }).strict(),
  z.object({ action: z.literal('add-midi-control'), ...ComparedVariant, expectedMidiControlCreation: HumanVariantMidiNoteCreationContextSchema, expectedClip: HumanVariantMidiNoteCreationClipSchema, control: HumanVariantMidiControlCreationValueSchema }).strict(),
  z.object({ action: z.literal('add-midi-clip'), ...ComparedVariant, expectedMidiClipCreation: HumanVariantMidiClipCreationContextSchema, expectedTrack: HumanVariantMidiClipCreationTrackSchema, name: z.string().min(1).max(200).refine(value => Boolean(value.trim()), 'A MIDI clip needs a name.'), range: HumanVariantMidiClipCreationRangeSchema }).strict(),
  z.object({ action: z.literal('add-take-lane'), ...ComparedVariant, expectedTrack: VariantTrackFrame, name: Name }).strict(),
  z.object({ action: z.literal('delete-take-lane'), ...ComparedVariant, expectedTakeLane: VariantTakeLaneFrame }).strict(),
  z.object({ action: z.literal('edit-take-lane-name'), ...ComparedVariant, expectedTakeLane: VariantTakeLaneFrame, name: Name }).strict(),
  z.object({ action: z.literal('edit-take-lane-active'), ...ComparedVariant, expectedTakeLane: VariantTakeLaneFrame, active: z.boolean() }).strict(),
  z.object({ action: z.literal('add-comp-segment'), ...ComparedVariant, expectedTrack: VariantTrackFrame, expectedTakeLane: VariantTakeLaneFrame, startTick: VariantCompSegmentTick, endTick: VariantCompSegmentTick }).strict().refine(request => request.endTick > request.startTick, 'A comp segment end must follow its start.'),
  z.object({ action: z.literal('delete-comp-segment'), ...ComparedVariant, expectedCompSegment: VariantCompSegmentFrame }).strict(),
  z.object({ action: z.literal('edit-comp-segment-take-lane'), ...ComparedVariant, expectedCompSegment: VariantCompSegmentFrame, expectedTakeLane: VariantTakeLaneFrame }).strict(),
  z.object({ action: z.literal('edit-comp-segment-range'), ...ComparedVariant, expectedCompSegment: VariantCompSegmentFrame, startTick: VariantCompSegmentTick, endTick: VariantCompSegmentTick }).strict().refine(request => request.endTick > request.startTick, 'A comp segment end must follow its start.'),
  z.object({ action: z.literal('edit-take-lane-clip-order'), ...ComparedVariant, expectedTakeLane: VariantTakeLaneFrame, clipIds: z.array(Id).max(100_000) }).strict(),
  z.object({ action: z.literal('edit-clip-name'), ...ComparedVariant, expectedClip: VariantClipFrame, name: Name }).strict(),
  z.object({ action: z.literal('edit-clip-color'), ...ComparedVariant, expectedClip: VariantClipFrame, color: z.string().max(40).refine(value => value.length <= 40, 'Color exceeds 40 UTF-16 code units.') }).strict(),
  z.object({ action: z.literal('edit-clip-gain'), ...ComparedVariant, expectedClip: VariantClipFrame, gainDb: z.number().finite().min(-120).max(24) }).strict(),
  z.object({ action: z.literal('edit-clip-loop'), ...ComparedVariant, expectedClip: VariantClipFrame, loopEnabled: z.boolean() }).strict(),
  z.object({ action: z.literal('edit-clip-reverse'), ...ComparedVariant, expectedClip: VariantClipFrame, reverse: z.boolean() }).strict(),
  z.object({ action: z.literal('edit-clip-transpose'), ...ComparedVariant, expectedClip: VariantClipFrame, transposeSemitones: z.number().finite().min(-48).max(48) }).strict(),
  z.object({ action: z.literal('edit-clip-stretch-mode'), ...ComparedVariant, expectedClip: VariantClipFrame, stretchMode: z.enum(['repitch', 'stretch']) }).strict(),
  z.object({ action: z.literal('edit-clip-source-start'), ...ComparedVariant, expectedClip: VariantClipFrame, sourceStartSample: z.number().int().nonnegative().safe() }).strict(),
  z.object({ action: z.literal('edit-clip-source-duration'), ...ComparedVariant, expectedClip: VariantClipFrame, sourceDurationSamples: z.number().int().positive().safe() }).strict(),
  z.object({ action: z.literal('edit-clip-warp-marker'), ...ComparedVariant, expectedClip: VariantClipFrame, expectedWarpMarker: VariantWarpMarkerFrame, sourceSample: z.number().int().nonnegative().safe(), projectTick: z.number().int().nonnegative().safe() }).strict(),
  z.object({ action: z.literal('edit-clip-mute'), ...ComparedVariant, expectedClip: VariantClipFrame, muted: z.boolean() }).strict(),
  z.object({ action: z.literal('edit-clip-start'), ...ComparedVariant, expectedClip: VariantClipFrame, startTick: z.number().int().nonnegative().safe() }).strict(),
  z.object({ action: z.literal('edit-clip-fade-in'), ...ComparedVariant, expectedClip: VariantClipFrame, fadeInDurationTicks: z.number().int().nonnegative().safe() }).strict(),
  z.object({ action: z.literal('edit-clip-fade-out'), ...ComparedVariant, expectedClip: VariantClipFrame, fadeOutDurationTicks: z.number().int().nonnegative().safe() }).strict(),
  z.object({ action: z.literal('edit-clip-fade-out-curve'), ...ComparedVariant, expectedClip: VariantClipFrame, fadeOutCurve: z.enum(['linear', 'equal-power', 's-curve']) }).strict(),
  z.object({ action: z.literal('edit-clip-fade-in-curve'), ...ComparedVariant, expectedClip: VariantClipFrame, fadeInCurve: z.enum(['linear', 'equal-power', 's-curve']) }).strict(),
  z.object({ action: z.literal('edit-clip-duration'), ...ComparedVariant, expectedClip: VariantClipFrame, durationTicks: z.number().int().positive().safe() }).strict(),
  z.object({ action: z.literal('edit-clip-loop-length'), ...ComparedVariant, expectedClip: VariantClipFrame, loopLengthTicks: z.number().int().positive().safe() }).strict(),
  z.object({ action: z.literal('edit-track-color'), ...ComparedVariant, expectedTrack: VariantTrackFrame, color: z.string().max(40).refine(value => value.length <= 40, 'Color exceeds 40 UTF-16 code units.') }).strict(),
  z.object({ action: z.literal('edit-track-gain'), ...ComparedVariant, expectedTrack: VariantTrackFrame, gainDb: z.number().finite().min(-120).max(24) }).strict(),
  z.object({ action: z.literal('edit-track-pan'), ...ComparedVariant, expectedTrack: VariantTrackFrame, pan: z.number().finite().min(-1).max(1) }).strict(),
  z.object({ action: z.literal('edit-track-mute'), ...ComparedVariant, expectedTrack: VariantTrackFrame, mute: z.boolean() }).strict(),
  z.object({ action: z.literal('edit-track-solo'), ...ComparedVariant, expectedTrack: VariantTrackFrame, solo: z.boolean() }).strict(),
  z.object({ action: z.literal('edit-section-name'), ...ComparedVariant, expectedSection: VariantSectionFrame, name: Name }).strict(),
  z.object({ action: z.literal('edit-section-color'), ...ComparedVariant, expectedSection: VariantSectionFrame, color: z.string().max(40).refine(value => value.length <= 40, 'Color exceeds 40 UTF-16 code units.') }).strict(),
  z.object({ action: z.literal('edit-section-range'), ...ComparedVariant, expectedSection: VariantSectionFrame, startTick: VariantSectionTick, endTick: VariantSectionTick }).strict().refine(request => request.endTick > request.startTick, 'A section end must follow its start.'),
  z.object({ action: z.literal('edit-section-prompt'), ...ComparedVariant, expectedSection: VariantSectionFrame, prompt: z.string().max(10_000) }).strict(),
  z.object({ action: z.literal('edit-section-energy'), ...ComparedVariant, expectedSection: VariantSectionFrame, energy: z.number().finite().min(0).max(1) }).strict(),
  z.object({ action: z.literal('delete-section'), ...ComparedVariant, expectedSection: VariantSectionFrame }).strict(),
  z.object({ action: z.literal('add-section'), ...ComparedVariant, name: Name, color: z.string().max(40).refine(value => value.length <= 40, 'Color exceeds 40 UTF-16 code units.'), startTick: VariantSectionTick, endTick: VariantSectionTick }).strict().refine(request => request.endTick > request.startTick, 'A section end must follow its start.'),
  z.object({ action: z.literal('add-marker'), ...ComparedVariant, name: Name, kind: z.enum(['marker', 'region', 'cue']), color: z.string().max(40).refine(value => value.length <= 40, 'Color exceeds 40 UTF-16 code units.'), tick: VariantMarkerTick, endTick: VariantMarkerTick.nullable() }).strict().refine(request => request.endTick === null || request.endTick > request.tick, 'A marker end must follow its start.'),
  z.object({ action: z.literal('delete-marker'), ...ComparedVariant, expectedMarker: VariantMarkerFrame }).strict(),
  z.object({ action: z.literal('edit-marker-name'), ...ComparedVariant, expectedMarker: VariantMarkerFrame, name: Name }).strict(),
  z.object({ action: z.literal('edit-marker-style'), ...ComparedVariant, expectedMarker: VariantMarkerFrame, kind: z.enum(['marker', 'region', 'cue']), color: z.string().max(40).refine(value => value.length <= 40, 'Color exceeds 40 UTF-16 code units.') }).strict(),
  z.object({ action: z.literal('edit-marker-range'), ...ComparedVariant, expectedMarker: VariantMarkerFrame, tick: VariantMarkerTick, endTick: VariantMarkerTick.nullable() }).strict().refine(request => request.endTick === null || request.endTick > request.tick, 'A marker end must follow its start.'),
  z.object({ action: z.literal('edit-settings'), ...ComparedVariant, settings: HumanVariantProjectSettingsSchema }).strict(),
  z.object({ action: z.literal('edit-project-name'), ...ComparedVariant, name: Name }).strict(),
  z.object({ action: z.literal('edit-lyrics'), ...ComparedVariant, lyrics: z.string().max(200_000) }).strict(),
  z.object({ action: z.literal('edit-tempo'), ...ComparedVariant, expectedTempoEvent: VariantTempoEventFrame, bpm: z.number().finite().min(20).max(400), curve: z.enum(['step', 'linear']).optional(), tick: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional() }).strict(),
  z.object({ action: z.literal('add-tempo'), ...ComparedVariant, tick: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), bpm: z.number().finite().min(20).max(400), curve: z.enum(['step', 'linear']) }).strict(),
  z.object({ action: z.literal('delete-tempo'), ...ComparedVariant, expectedTempoEvent: VariantTempoEventFrame }).strict(),
  z.object({ action: z.literal('edit-meter'), ...ComparedVariant, expectedMeterEvent: VariantMeterEventFrame, numerator: z.number().int().min(1).max(32), denominator: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8), z.literal(16), z.literal(32)]), tick: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional() }).strict(),
  z.object({ action: z.literal('add-meter'), ...ComparedVariant, tick: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), numerator: z.number().int().min(1).max(32), denominator: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8), z.literal(16), z.literal(32)]) }).strict(),
  z.object({ action: z.literal('delete-meter'), ...ComparedVariant, expectedMeterEvent: VariantMeterEventFrame }).strict(),
  z.object({ action: z.literal('rename'), ...ObservedVariant, name: Name }).strict(),
  z.object({ action: z.literal('discard'), ...ObservedVariant }).strict(),
]);

export type HumanVariantProjectFrame = z.infer<typeof HumanVariantProjectFrameSchema>;
export type HumanVariantFrame = z.infer<typeof VariantFrame>;
export type HumanVariantRequest = z.infer<typeof HumanVariantRequestSchema>;
export interface HumanVariantTempoEvent extends Pick<TempoEvent, 'createdAt' | 'revision' | 'tick' | 'bpm' | 'curve'> { eventId: string }
export interface HumanVariantMeterEvent extends Pick<TimeSignatureEvent, 'createdAt' | 'revision' | 'tick' | 'numerator' | 'denominator'> { eventId: string }
export const HumanVariantTextChangeSchema = z.object({ base: z.string(), main: z.string(), variant: z.string() }).strict();
export type HumanVariantTextChange = z.infer<typeof HumanVariantTextChangeSchema>;
export const HumanVariantSettingsChangeSchema = z.object({ base: AIMuseProjectSchema.shape.settings, main: AIMuseProjectSchema.shape.settings, variant: AIMuseProjectSchema.shape.settings }).strict();
export type HumanVariantSettingsChange = z.infer<typeof HumanVariantSettingsChangeSchema>;
const HumanVariantComparisonCountSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const HumanVariantComparisonRootSchema = z.object({ branchChanged: z.boolean(), mainChanged: z.boolean(), conflict: z.boolean() }).strict();
/** Review summary and captured entity details; authoring contexts and other optional DTOs keep their existing validation responsibilities. */
export const HumanVariantComparisonSummarySchema = z.object({
  variantId: Id,
  changes: z.record(z.string(), z.object({ added: HumanVariantComparisonCountSchema, removed: HumanVariantComparisonCountSchema, changed: HumanVariantComparisonCountSchema }).strict()),
  rootChanges: z.object({
    name: HumanVariantComparisonRootSchema, settings: HumanVariantComparisonRootSchema, lyrics: HumanVariantComparisonRootSchema,
    tempoOrder: HumanVariantComparisonRootSchema, timeSignatureOrder: HumanVariantComparisonRootSchema, markerOrder: HumanVariantComparisonRootSchema,
    sectionOrder: HumanVariantComparisonRootSchema, trackOrder: HumanVariantComparisonRootSchema,
  }).strict(),
  comparisonCapture: VariantComparisonCaptureSchema,
  conflicts: z.array(z.string()),
  textChanges: z.object({ name: HumanVariantTextChangeSchema.optional(), lyrics: HumanVariantTextChangeSchema.optional() }).strict().optional(),
  settingsChanges: HumanVariantSettingsChangeSchema.optional(),
  orderChanges: HumanVariantOrderChangesSchema.optional(),
  trackChanges: z.array(HumanVariantTrackChangeSchema).optional(),
  clipChanges: z.array(HumanVariantClipChangeSchema).optional(),
  takeLaneChanges: z.array(HumanVariantTakeLaneChangeSchema).optional(),
  compSegmentChanges: z.array(HumanVariantCompSegmentChangeSchema).optional(),
  deviceChanges: z.array(HumanVariantDeviceChangeSchema).optional(),
  routingChanges: z.array(HumanVariantRoutingChangeSchema).optional(),
  automationChanges: z.array(HumanVariantAutomationChangeSchema).optional(),
  markerChanges: z.array(HumanVariantMarkerChangeSchema).optional(),
  sectionChanges: z.array(HumanVariantSectionChangeSchema).optional(),
  timingChanges: z.array(HumanVariantTimingChangeSchema).optional(),
  sfxChanges: z.array(HumanVariantSfxChangeSchema).optional(),
}).passthrough();
type HumanVariantComparisonSummary = Pick<z.infer<typeof HumanVariantComparisonSummarySchema>, 'variantId' | 'changes' | 'rootChanges' | 'comparisonCapture' | 'conflicts' | 'textChanges' | 'settingsChanges' | 'orderChanges' | 'trackChanges' | 'clipChanges' | 'takeLaneChanges' | 'compSegmentChanges' | 'deviceChanges' | 'routingChanges' | 'automationChanges' | 'markerChanges' | 'sectionChanges' | 'timingChanges' | 'sfxChanges'>;
export interface HumanVariantComparison extends HumanVariantComparisonSummary {
  selectiveMergeChoices?: SelectiveVariantMergeChoices;
  variantTrackCreationContext?: HumanVariantTrackCreationContext;
  variantTrackRemovalContext?: HumanVariantTrackRemovalContext;
  variantClipRemovalContext?: HumanVariantClipRemovalContext;
  variantMidiClipCreationContext?: HumanVariantMidiClipCreationContext;
  variantMidiNoteCreationContext?: HumanVariantMidiNoteCreationContext;
  variantDeviceRemovalContext?: HumanVariantDeviceRemovalContext;
  variantDeviceBypassEditContext?: HumanVariantDeviceBypassEditContext;
  variantImportedSoundFontPresetEditContext?: HumanVariantImportedSoundFontPresetEditContext;
  variantSoundFontLibraryEditContext?: HumanVariantSoundFontLibraryEditContext;
  variantAutomationPointLaneCopyContext?: HumanVariantAutomationPointLaneCopyContext;
  variantAutomationPointGroupScaleContext?: HumanVariantAutomationPointGroupScaleContext;
  variantAutomationPointGroupDuplicationContext?: HumanVariantAutomationPointGroupDuplicationContext;
  variantAutomationPointGroupPropertyContext?: HumanVariantAutomationPointGroupPropertyContext;
  variantAutomationPointGroupMoveContext?: HumanVariantAutomationPointGroupMoveContext;
  variantAutomationPointGroupRemovalContext?: HumanVariantAutomationPointGroupRemovalContext;
  variantMidiNoteOffsetDuplicationContext?: HumanVariantMidiNoteOffsetDuplicationContext;
  variantMidiEventGroupMoveContext?: HumanVariantMidiEventGroupMoveContext;
  variantMidiEventPhraseRemovalContext?: HumanVariantMidiEventPhraseRemovalContext;
  variantMidiNoteResizeContext?: HumanVariantMidiNoteResizeContext;
  variantMidiNoteMoveContext?: HumanVariantMidiNoteMoveContext;
  variantMidiNoteVelocityShiftContext?: HumanVariantMidiNoteVelocityShiftContext;
  variantMidiNoteGroupPropertyContext?: HumanVariantMidiNoteGroupPropertyContext;
  variantMidiNotePhraseRemovalContext?: HumanVariantMidiNotePhraseRemovalContext;
  variantMidiNoteArpeggiationContext?: HumanVariantMidiNoteArpeggiationContext;
  variantMidiNoteLegatoContext?: HumanVariantMidiNoteLegatoContext;
  variantMidiNoteHumanizationContext?: HumanVariantMidiNoteHumanizationContext;
  variantMidiNoteTranspositionContext?: HumanVariantMidiNoteTranspositionContext;
  variantMidiGrooveContext?: HumanVariantMidiGrooveContext;
  variantMidiNoteQuantizationContext?: HumanVariantMidiNoteQuantizationContext;
  variantMidiEventPhraseTransformContext?: HumanVariantMidiEventPhraseTransformContext;
  variantMidiEventPhraseDuplicationContext?: HumanVariantMidiEventPhraseDuplicationContext;
  variantMidiNotePhraseDuplicationContext?: HumanVariantMidiNotePhraseDuplicationContext;
  variantAudioClipMidpointSplitContext?: HumanVariantAudioClipMidpointSplitContext;
  variantMidiClipMidpointSplitContext?: HumanVariantMidiClipMidpointSplitContext;
  variantClipTakeLaneAssignmentContext?: HumanVariantClipTakeLaneAssignmentContext;
  variantTakeLaneSelectionContext?: HumanVariantTakeLaneSelectionContext;
  variantAudioCompPlaybackContext?: HumanVariantAudioCompPlaybackContext;
  variantSendCreationContext?: HumanVariantSendCreationContext;
  variantSendEditContext?: HumanVariantSendEditContext;
  variantSfxDeliverableEditContext?: HumanVariantSfxDeliverableEditContext;
  variantSfxDeliverableLoopRangeEditContext?: HumanVariantSfxDeliverableLoopRangeEditContext;
  variantSamplerSourceContext?: HumanVariantSamplerSourceContext;
  variantDrumSourceContext?: HumanVariantDrumSourceContext;
  variantAutomationPointEditContext?: HumanVariantAutomationPointEditContext;
  variantSamplerZoneAutomationPointEditContext?: HumanVariantAutomationPointEditContext;
  variantTakeLaneRemovalValues?: HumanVariantTakeLaneRemoval[];
  variantTakeLaneCreationTracks?: HumanVariantTakeLaneCreationTrack[];
  variantTrackNames?: HumanVariantTrackName[];
  variantTrackColors?: HumanVariantTrackColor[];
  variantTrackGains?: HumanVariantTrackGain[];
  variantTrackPans?: HumanVariantTrackPan[];
  variantTrackMutes?: HumanVariantTrackMute[];
  variantTrackSolos?: HumanVariantTrackSolo[];
  variantCompSegments?: HumanVariantCompSegment[];
  variantTakeLaneNames?: HumanVariantTakeLaneName[];
  variantAudioCompTakeLanes?: HumanVariantAudioCompTakeLane[];
  variantClipNames?: HumanVariantClipName[];
  variantClipColors?: HumanVariantClipColor[];
  variantClipGains?: HumanVariantClipGain[];
  variantClipMutes?: HumanVariantClipMute[];
  variantClipStarts?: HumanVariantClipStart[];
  variantClipDurations?: HumanVariantClipDuration[];
  variantClipLoops?: HumanVariantClipLoop[];
  variantClipLoopLengths?: HumanVariantClipLoopLength[];
  variantClipFadeIns?: HumanVariantClipFadeIn[];
  variantClipFadeOuts?: HumanVariantClipFadeOut[];
  variantClipFadeOutCurves?: HumanVariantClipFadeOutCurve[];
  variantClipReverses?: HumanVariantClipReverse[];
  variantClipTransposes?: HumanVariantClipTranspose[];
  variantClipStretchModes?: HumanVariantClipStretchMode[];
  variantClipSourceStarts?: HumanVariantClipSourceStart[];
  variantClipSourceDurations?: HumanVariantClipSourceDuration[];
  variantClipWarpMarkers?: HumanVariantClipWarpMarkers[];
  variantClipFadeInCurves?: HumanVariantClipFadeInCurve[];
  variantSections?: HumanVariantSection[];
  variantMarkers?: HumanVariantMarker[];
  variantSettings?: ProjectSettings;
  variantProjectName?: string;
  variantLyrics?: string;
  variantTempoEvents?: HumanVariantTempoEvent[];
  variantMeterEvents?: HumanVariantMeterEvent[];
}
export const HumanVariantCreatedResponseSchema = z.object({
  kind: z.literal('created'), variantId: Id, checkpointId: Id,
}).strict();

export const HumanVariantEditResponseSchema = z.object({
  kind: z.literal('edit'),
  result: z.object({
    status: z.enum(['committed', 'duplicate', 'conflict', 'busy', 'locked', 'cancelled', 'engine-error']),
    revision: Revision.optional(), transactionId: Id.optional(), checkpointId: Id.optional(), message: z.string().optional(),
    conflict: z.object({
      operationIndex: Revision.optional(), entityId: Id.optional(), expectedRevision: Revision.optional(), actualRevision: Revision.optional(),
      retryable: z.boolean(),
    }).strict().optional(),
    conflicts: z.array(z.string()).optional(),
  }).strict(),
}).strict();

export type HumanVariantResponse =
  | z.infer<typeof HumanVariantCreatedResponseSchema>
  | { kind: 'comparison'; comparison: HumanVariantComparison }
  | z.infer<typeof HumanVariantEditResponseSchema>;

/** Preserve every existing clip-ID occurrence; this predicate changes no record. */
export function sameVariantTakeLaneClipMembers(current: readonly string[], proposed: readonly string[]): boolean {
  if (!Array.isArray(current) || !Array.isArray(proposed) || current.length !== proposed.length) return false;
  const counts = new Map<string, number>();
  for (const id of current) { if (typeof id !== 'string') return false; counts.set(id, (counts.get(id) ?? 0) + 1); }
  for (const id of proposed) {
    if (typeof id !== 'string') return false;
    const count = counts.get(id) ?? 0;
    if (!count) return false;
    if (count === 1) counts.delete(id); else counts.set(id, count - 1);
  }
  return counts.size === 0;
}
