import { AIMuseProjectSchema, type Track } from '@aimuse/core';
import { z } from 'zod';

export const HumanVariantTrackChangeKindSchema = z.enum(['unchanged', 'added', 'removed', 'changed']);
export type HumanVariantTrackChangeKind = z.infer<typeof HumanVariantTrackChangeKindSchema>;
export type HumanVariantTrackMix = Pick<Track, 'gainDb' | 'pan' | 'mute' | 'solo'>;
export type HumanVariantTrackProperties = Pick<Track, 'kind' | 'color' | 'armed' | 'frozen' | 'collapsed'>;
export type HumanVariantTrackRouting = Track['routing'];
export type HumanVariantTrackStructure = Pick<Track, 'parentId' | 'compPlaybackEnabled'>;
export const HUMAN_VARIANT_TRACK_MEMBER_FIELDS = ['clipIds', 'deviceIds', 'automationLaneIds', 'childTrackIds'] as const;
export type HumanVariantTrackMemberField = typeof HUMAN_VARIANT_TRACK_MEMBER_FIELDS[number];
const recordedTrack = AIMuseProjectSchema.shape.tracks.valueType.shape;
function recordedFrames<Schema extends z.ZodTypeAny>(value: Schema) {
  return z.object({ base: value.nullable(), main: value.nullable(), variant: value.nullable() }).strict();
}
export const HumanVariantTrackMemberFramesSchema = recordedFrames(z.array(z.string()));
export type HumanVariantTrackMemberFrames = z.infer<typeof HumanVariantTrackMemberFramesSchema>;
export const HumanVariantTrackMembersSchema = z.object({
  clipIds: HumanVariantTrackMemberFramesSchema.optional(), deviceIds: HumanVariantTrackMemberFramesSchema.optional(),
  automationLaneIds: HumanVariantTrackMemberFramesSchema.optional(), childTrackIds: HumanVariantTrackMemberFramesSchema.optional(),
}).strict();
export type HumanVariantTrackMembers = z.infer<typeof HumanVariantTrackMembersSchema>;
export const HumanVariantTrackStructureFramesSchema = recordedFrames(z.object({ parentId: recordedTrack.parentId, compPlaybackEnabled: recordedTrack.compPlaybackEnabled }).strict());
export type HumanVariantTrackStructureFrames = z.infer<typeof HumanVariantTrackStructureFramesSchema>;
export const HumanVariantTrackRoutingFramesSchema = recordedFrames(recordedTrack.routing);
export type HumanVariantTrackRoutingFrames = z.infer<typeof HumanVariantTrackRoutingFramesSchema>;
export const HumanVariantTrackPropertyFramesSchema = recordedFrames(z.object({ kind: recordedTrack.kind, color: recordedTrack.color, armed: recordedTrack.armed, frozen: recordedTrack.frozen, collapsed: recordedTrack.collapsed }).strict());
export type HumanVariantTrackPropertyFrames = z.infer<typeof HumanVariantTrackPropertyFramesSchema>;
export const HumanVariantTrackMixFramesSchema = recordedFrames(z.object({ gainDb: recordedTrack.gainDb, pan: recordedTrack.pan, mute: recordedTrack.mute, solo: recordedTrack.solo }).strict());
export type HumanVariantTrackMixFrames = z.infer<typeof HumanVariantTrackMixFramesSchema>;
export const HumanVariantTrackChangeSchema = z.object({
  trackId: z.string(),
  branchChange: HumanVariantTrackChangeKindSchema,
  mainChange: HumanVariantTrackChangeKindSchema,
  conflict: z.boolean(),
  names: recordedFrames(z.string()),
  mix: HumanVariantTrackMixFramesSchema.optional(),
  properties: HumanVariantTrackPropertyFramesSchema.optional(),
  routing: HumanVariantTrackRoutingFramesSchema.optional(),
  structure: HumanVariantTrackStructureFramesSchema.optional(),
  members: HumanVariantTrackMembersSchema.optional(),
}).strict();
export type HumanVariantTrackChange = z.infer<typeof HumanVariantTrackChangeSchema>;

function ownTrack(tracks: Record<string, Track>, id: string): Track | undefined {
  return Object.prototype.hasOwnProperty.call(tracks, id) ? tracks[id] : undefined;
}

function recordedMix(track: Track | undefined): HumanVariantTrackMix | null {
  return track ? { gainDb: track.gainDb, pan: track.pan, mute: track.mute, solo: track.solo } : null;
}

function recordedProperties(track: Track | undefined): HumanVariantTrackProperties | null {
  return track ? { kind: track.kind, color: track.color, armed: track.armed, frozen: track.frozen, collapsed: track.collapsed } : null;
}

function recordedRouting(track: Track | undefined): HumanVariantTrackRouting | null {
  if (!track) return null;
  const routing = track.routing;
  return { monitor: routing.monitor, ...(routing.outputTrackId === undefined ? {} : { outputTrackId: routing.outputTrackId }), ...(routing.inputDeviceId === undefined ? {} : { inputDeviceId: routing.inputDeviceId }), ...(routing.inputChannels === undefined ? {} : { inputChannels: [...routing.inputChannels] }), ...(routing.midiInputDeviceId === undefined ? {} : { midiInputDeviceId: routing.midiInputDeviceId }), ...(routing.midiOutputDeviceId === undefined ? {} : { midiOutputDeviceId: routing.midiOutputDeviceId }) };
}

function recordedStructure(track: Track | undefined): HumanVariantTrackStructure | null {
  return track ? { ...(track.parentId === undefined ? {} : { parentId: track.parentId }), ...(track.compPlaybackEnabled === undefined ? {} : { compPlaybackEnabled: track.compPlaybackEnabled }) } : null;
}

/** The service supplies its existing canonical comparator; these rows never select a merge rule. */
export function buildHumanVariantTrackChanges(base: Record<string, Track>, main: Record<string, Track>, variant: Record<string, Track>, sameContent: (left: unknown, right: unknown) => boolean): HumanVariantTrackChange[] {
  const change = (before: Track | undefined, after: Track | undefined): HumanVariantTrackChangeKind => sameContent(before, after) ? 'unchanged' : before === undefined ? 'added' : after === undefined ? 'removed' : 'changed';
  const rows: HumanVariantTrackChange[] = [];
  for (const trackId of new Set([...Object.keys(base), ...Object.keys(main), ...Object.keys(variant)])) {
    const original = ownTrack(base, trackId); const current = ownTrack(main, trackId); const proposed = ownTrack(variant, trackId);
    const branchChange = change(original, proposed); const mainChange = change(original, current);
    if (branchChange === 'unchanged' && mainChange === 'unchanged') continue;
    const mix = { base: recordedMix(original), main: recordedMix(current), variant: recordedMix(proposed) };
    const mixChanged = !sameContent(mix.base, mix.main) || !sameContent(mix.base, mix.variant);
    const properties = { base: recordedProperties(original), main: recordedProperties(current), variant: recordedProperties(proposed) };
    const propertiesChanged = !sameContent(properties.base, properties.main) || !sameContent(properties.base, properties.variant);
    const routing = { base: recordedRouting(original), main: recordedRouting(current), variant: recordedRouting(proposed) };
    const routingChanged = !sameContent(routing.base, routing.main) || !sameContent(routing.base, routing.variant);
    const structure = { base: recordedStructure(original), main: recordedStructure(current), variant: recordedStructure(proposed) };
    const structureChanged = !sameContent(structure.base, structure.main) || !sameContent(structure.base, structure.variant);
    const members: HumanVariantTrackMembers = {};
    for (const field of HUMAN_VARIANT_TRACK_MEMBER_FIELDS) {
      const values = { base: original ? [...original[field]] : null, main: current ? [...current[field]] : null, variant: proposed ? [...proposed[field]] : null };
      if (!sameContent(values.base, values.main) || !sameContent(values.base, values.variant)) members[field] = values;
    }
    rows.push({ trackId, branchChange, mainChange, conflict: branchChange !== 'unchanged' && mainChange !== 'unchanged' && !sameContent(current, proposed), names: { base: original?.name ?? null, main: current?.name ?? null, variant: proposed?.name ?? null }, ...(mixChanged ? { mix } : {}), ...(propertiesChanged ? { properties } : {}), ...(routingChanged ? { routing } : {}), ...(structureChanged ? { structure } : {}), ...(Object.keys(members).length ? { members } : {}) });
  }
  return rows;
}
