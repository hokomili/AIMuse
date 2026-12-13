import { z } from 'zod';
import type { AudioClip, Clip, ClipAssetReference, ClipTrackReference, WarpMarker } from '@aimuse/core';
import type { MidiNoteValues } from './midi-note-clipboard';
import type { MidiControlValues, MidiBendValues } from './midi-event-clipboard';

export const CLIP_CLIPBOARD_MAX_CLIPS = 128;
export const CLIP_CLIPBOARD_MAX_EVENTS = 16_384;
export const CLIP_CLIPBOARD_MAX_TEXT = 4_194_304;
export type ClipClipboardTrack = { id: string } & Omit<ClipTrackReference, 'revision'>;
export type ClipClipboardAsset = { id: string } & Omit<ClipAssetReference, 'revision'>;
type ClipValues = Pick<Clip, 'trackId' | 'name' | 'color' | 'startTick' | 'durationTicks' | 'muted' | 'gainDb' | 'fadeIn' | 'fadeOut' | 'loopEnabled' | 'loopLengthTicks'>;
export type ClipClipboardContent = ClipValues & (
  { kind: 'midi'; notes: MidiNoteValues[]; controls: MidiControlValues[]; pitchBends: MidiBendValues[] }
  | Pick<AudioClip, 'kind' | 'assetId' | 'sourceStartSample' | 'sourceDurationSamples' | 'transposeSemitones' | 'stretchMode' | 'reverse'> & { warpMarkers: Pick<WarpMarker, 'sourceSample' | 'projectTick'>[] }
);
export interface ClipClipboard { format: 'aimuse-arrangement-clips'; version: 1; ppq: 960; projectId: string; tracks: ClipClipboardTrack[]; assets: ClipClipboardAsset[]; clips: ClipClipboardContent[] }

const id = z.string().min(1).max(240);
const tick = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const duration = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const unit = z.number().min(0).max(1);
const channel = z.number().int().min(0).max(15);
const fade = z.object({ durationTicks: tick, curve: z.enum(['linear', 'equal-power', 's-curve']) }).strict();
const base = { trackId: id, name: z.string().min(1).max(200), color: z.string().max(40), startTick: tick, durationTicks: duration, muted: z.boolean(), gainDb: z.number().min(-120).max(24), fadeIn: fade, fadeOut: fade, loopEnabled: z.boolean(), loopLengthTicks: duration.optional() };
const note = z.object({ startTick: tick, durationTicks: duration, pitch: z.number().int().min(0).max(127), velocity: unit, releaseVelocity: unit, channel, probability: unit }).strict();
const control = z.object({ tick, controller: z.number().int().min(0).max(127), value: unit, channel }).strict();
const bend = z.object({ tick, value: z.number().min(-1).max(1), channel }).strict();
const warp = z.object({ sourceSample: tick, projectTick: tick }).strict();
const content = z.discriminatedUnion('kind', [
  z.object({ ...base, kind: z.literal('midi'), notes: z.array(note).max(CLIP_CLIPBOARD_MAX_EVENTS), controls: z.array(control).max(CLIP_CLIPBOARD_MAX_EVENTS), pitchBends: z.array(bend).max(CLIP_CLIPBOARD_MAX_EVENTS) }).strict(),
  z.object({ ...base, kind: z.literal('audio'), assetId: id, sourceStartSample: tick, sourceDurationSamples: duration, transposeSemitones: z.number().min(-48).max(48), stretchMode: z.enum(['repitch', 'stretch']), reverse: z.boolean(), warpMarkers: z.array(warp).max(CLIP_CLIPBOARD_MAX_EVENTS) }).strict(),
]);
const identity = { id, createdAt: z.string().datetime(), createdBy: id };
const schema = z.object({
  format: z.literal('aimuse-arrangement-clips'), version: z.literal(1), ppq: z.literal(960), projectId: id,
  tracks: z.array(z.object({ ...identity, kind: z.enum(['audio', 'instrument', 'midi']) }).strict()).min(1).max(CLIP_CLIPBOARD_MAX_CLIPS),
  assets: z.array(z.object({ ...identity, kind: z.enum(['audio', 'audition']), sha256: z.string().regex(/^[a-f0-9]{64}$/i), byteLength: tick, sampleRate: duration.optional(), channels: z.number().int().min(1).max(64).optional(), durationSamples: tick.optional() }).strict()).max(CLIP_CLIPBOARD_MAX_CLIPS),
  clips: z.array(content).min(1).max(CLIP_CLIPBOARD_MAX_CLIPS),
}).strict();

/** Bound nested work before validation, including direct structured IPC input. */
export function validateClipClipboard(value: unknown): ClipClipboard {
  const raw = value as { clips?: unknown } | null;
  if (!raw || !Array.isArray(raw.clips) || !raw.clips.length || raw.clips.length > CLIP_CLIPBOARD_MAX_CLIPS) throw new Error('Copy between 1 and 128 arrangement clips at a time.');
  let count = 0;
  for (const clip of raw.clips) {
    if (!clip || typeof clip !== 'object') continue;
    for (const key of ['notes', 'controls', 'pitchBends', 'warpMarkers']) {
      const events = (clip as Record<string, unknown>)[key]; if (Array.isArray(events)) count += events.length;
      if (count > CLIP_CLIPBOARD_MAX_EVENTS) throw new Error('Copy up to 16,384 clip events at a time.');
    }
  }
  const result = schema.safeParse(value); if (!result.success) throw new Error('Clipboard contains unsupported or invalid AIMuse arrangement clip fields. Copy the clips again.');
  const phrase = result.data;
  if (!phrase.clips.some(clip => clip.startTick === 0)) throw new Error('Clipboard clips must begin at relative tick zero.');
  const tracks = new Map(phrase.tracks.map(track => [track.id, track])); const assets = new Map(phrase.assets.map(asset => [asset.id, asset])); const usedTracks = new Set<string>(); const usedAssets = new Set<string>();
  if (tracks.size !== phrase.tracks.length || assets.size !== phrase.assets.length) throw new Error('Clipboard references must be unique. Copy the clips again.');
  for (const clip of phrase.clips) {
    const track = tracks.get(clip.trackId); usedTracks.add(clip.trackId);
    if (!track || (clip.kind === 'audio' ? track.kind !== 'audio' : !['instrument', 'midi'].includes(track.kind))) throw new Error('Clipboard target tracks are missing or incompatible. Copy the clips again.');
    if (!Number.isSafeInteger(clip.startTick + clip.durationTicks)) throw new Error('Clipboard clip timing exceeds exact tick limits.');
    if (clip.kind === 'midi') {
      if (clip.notes.some(note => !Number.isSafeInteger(note.startTick + note.durationTicks))) throw new Error('Clipboard note timing exceeds exact tick limits.');
    } else {
      usedAssets.add(clip.assetId); if (!assets.has(clip.assetId)) throw new Error('Clipboard audio source references are incomplete. Copy the clips again.');
      if (!Number.isSafeInteger(clip.sourceStartSample + clip.sourceDurationSamples)) throw new Error('Clipboard audio source timing exceeds exact frame limits.');
    }
  }
  if (usedTracks.size !== tracks.size || usedAssets.size !== assets.size) throw new Error('Clipboard contains unused track or source references. Copy the clips again.');
  return phrase;
}

export function parseClipClipboard(text: unknown): ClipClipboard {
  if (typeof text !== 'string' || !text.length) throw new Error('Clipboard does not contain AIMuse arrangement clips.');
  if (text.length > CLIP_CLIPBOARD_MAX_TEXT) throw new Error('Clipboard text is too large for AIMuse arrangement clips.');
  let value: unknown; try { value = JSON.parse(text); } catch { throw new Error('Clipboard does not contain AIMuse arrangement clips.'); }
  return validateClipClipboard(value);
}
export function serializeClipClipboard(value: unknown): string {
  const text = JSON.stringify(validateClipClipboard(value)); if (text.length > CLIP_CLIPBOARD_MAX_TEXT) throw new Error('Clipboard text is too large for AIMuse arrangement clips.'); return text;
}
