import { z } from 'zod';
import { isDeclaredIsoTimestamp } from './declared-values';
import type { AIMuseProject, CompSegment, EntityBase, Id } from './model';

const id = z.string().min(1).max(240), revision = z.number().int().nonnegative().safe();
const identity = { id, revision, createdAt: z.string().refine(isDeclaredIsoTimestamp, 'Invalid immutable creation timestamp.'), createdBy: id };
const ids = z.array(id).max(100_000).refine(values => new Set(values).size === values.length, 'Duplicate clip membership.');
const tick = z.number().int().nonnegative().safe();
const unique = <T extends { id: string }>(values: T[]) => new Set(values.map(value => value.id)).size === values.length;

/** A complete captured subject, not an authorization or a replacement for project integrity. */
export const AudioCompPlaybackCaptureSchema = z.object({
  projectId: id, projectCreatedAt: z.string().refine(isDeclaredIsoTimestamp),
  track: z.object({ ...identity, kind: z.literal('audio'), clipIds: ids, compPlaybackEnabled: z.boolean().optional() }).strict(),
  segments: z.array(z.object({ ...identity, trackId: id, takeLaneId: id, startTick: tick, endTick: tick }).strict()).max(100_000).refine(unique, 'Duplicate comp segments.'),
  lanes: z.array(z.object({ ...identity, trackId: id, active: z.boolean(), clipIds: ids }).strict()).max(100_000).refine(unique, 'Duplicate take lanes.'),
  clips: z.array(z.object({ ...identity, kind: z.enum(['audio', 'midi']), trackId: id, takeLaneId: id.optional(), assetId: id.optional() }).strict()).max(100_000).refine(unique, 'Duplicate clips.'),
}).strict();
export type AudioCompPlaybackCapture = z.infer<typeof AudioCompPlaybackCaptureSchema>;
const ref = (entity: EntityBase) => ({ id: entity.id, revision: entity.revision, createdAt: entity.createdAt, createdBy: entity.createdBy });
const ordered = <T extends { id: string }>(values: T[]): T[] => [...values].sort((a, b) => a.id.localeCompare(b.id));

/** Only the recorded fields read by capture and validation; no media access. */
export type AudioCompPlaybackProject = Pick<AIMuseProject, 'id' | 'createdAt' | 'tracks' | 'clips' | 'takeLanes' | 'compSegments'>;

/** Does not require non-overlap: a captured disable must remain possible after old comp edits. */
export function captureAudioCompPlayback(project: AudioCompPlaybackProject, trackId: Id): AudioCompPlaybackCapture {
  const track = project.tracks[trackId];
  if (!track || track.kind !== 'audio') throw new Error('Comp playback is supported only on an audio track.');
  return AudioCompPlaybackCaptureSchema.parse({
    projectId: project.id, projectCreatedAt: project.createdAt,
    track: { ...ref(track), kind: track.kind, clipIds: [...track.clipIds], ...(track.compPlaybackEnabled !== undefined ? { compPlaybackEnabled: track.compPlaybackEnabled } : {}) },
    segments: ordered(Object.values(project.compSegments).filter(segment => segment.trackId === trackId)).map(segment => ({ ...ref(segment), trackId: segment.trackId, takeLaneId: segment.takeLaneId, startTick: segment.startTick, endTick: segment.endTick })),
    lanes: ordered(Object.values(project.takeLanes).filter(lane => lane.trackId === trackId)).map(lane => ({ ...ref(lane), trackId: lane.trackId, active: lane.active, clipIds: [...lane.clipIds] })),
    clips: ordered(Object.values(project.clips).filter(clip => clip.trackId === trackId)).map(clip => ({ ...ref(clip), kind: clip.kind, trackId: clip.trackId, ...(clip.takeLaneId !== undefined ? { takeLaneId: clip.takeLaneId } : {}), ...(clip.kind === 'audio' ? { assetId: clip.assetId } : {}) })),
  });
}

export function assertAudioCompPlaybackCapture(project: AIMuseProject, trackId: Id, expectedRevision: number | undefined, expected: AudioCompPlaybackCapture | undefined): void {
  const parsed = AudioCompPlaybackCaptureSchema.safeParse(expected);
  if (!parsed.success || !Number.isSafeInteger(expectedRevision) || expectedRevision !== parsed.data.track.revision) throw new Error('Comp playback requires a complete captured audio subject and matching expected track revision.');
  const captured = parsed.data, current = captureAudioCompPlayback(project, trackId);
  const normalized = { ...captured, segments: ordered(captured.segments), lanes: ordered(captured.lanes), clips: ordered(captured.clips) };
  if (JSON.stringify(normalized) !== JSON.stringify(current)) throw new Error('Captured audio comp structure changed. Observe the track, lanes, clips and segments before choosing again.');
}

/** Validate the whole same-track subject, including intervals outside a requested render crop. */
export function audioCompPlaybackSegments(project: AudioCompPlaybackProject, trackId: Id): CompSegment[] {
  const captured = captureAudioCompPlayback(project, trackId), track = project.tracks[trackId];
  const clipIds = new Set(track.clipIds);
  if (captured.clips.length !== clipIds.size || captured.clips.some(clip => !clipIds.has(clip.id))) throw new Error('Audio comp track clip membership is incomplete or changed.');
  for (const clipId of track.clipIds) if (!project.clips[clipId] || project.clips[clipId].trackId !== trackId) throw new Error('Audio comp references a missing or foreign track clip.');
  const memberships = new Map(captured.lanes.map(lane => [lane.id, new Set(lane.clipIds)])), midiLanes = new Set<Id>();
  for (const lane of captured.lanes) for (const clipId of lane.clipIds) {
    const clip = project.clips[clipId]; if (!clip || clip.trackId !== trackId || clip.takeLaneId !== lane.id || !clipIds.has(clipId)) throw new Error('Audio comp take lane has invalid reciprocal clip membership.');
    if (clip.kind !== 'audio') midiLanes.add(lane.id);
  }
  for (const clip of captured.clips) if (clip.takeLaneId !== undefined) {
    const lane = project.takeLanes[clip.takeLaneId]; if (!lane || lane.trackId !== trackId || !memberships.get(lane.id)?.has(clip.id)) throw new Error('Audio comp clip references a missing, foreign or incomplete take lane.');
  }
  const segments = captured.segments.map(segment => project.compSegments[segment.id]).sort((a, b) => a.startTick - b.startTick || a.endTick - b.endTick || a.id.localeCompare(b.id));
  let previousEnd = -1;
  for (const segment of segments) {
    const lane = project.takeLanes[segment.takeLaneId];
    if (!lane || lane.trackId !== trackId) throw new Error('Audio comp segment references a missing or foreign take lane.');
    if (segment.endTick <= segment.startTick) throw new Error('Audio comp segments need a nonempty forward tick range.');
    if (segment.startTick < previousEnd) throw new Error('Audio comp segments overlap. Resolve their ranges before enabling or rendering comp playback.');
    if (midiLanes.has(lane.id)) throw new Error('Audio comp playback cannot select MIDI take content.');
    previousEnd = segment.endTick;
  }
  return segments.map(segment => ({ ...segment }));
}
