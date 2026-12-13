import type { AIMuseProject, AudioClip, WavCuePoint, WavSampleLoop } from '@aimuse/core';
import { transaction } from './editor-helpers';
import type { AudioTrimResult } from '../common/audio-source-trim';

export type AudioClipChanges = Partial<Pick<AudioClip, 'gainDb' | 'transposeSemitones' | 'reverse' | 'stretchMode' | 'fadeIn' | 'fadeOut' | 'sourceStartSample' | 'sourceDurationSamples'>>;
export interface AudioEditSnapshot {
  projectId: string;
  clip: Pick<AudioClip, 'id' | 'revision' | 'assetId' | 'sourceStartSample' | 'sourceDurationSamples' | 'fadeIn' | 'fadeOut'>;
  assetRevision?: number; assetSha256?: string; sourceSampleRate?: number; sourceChannels?: number; sourceFrames?: number; sampleLoop?: WavSampleLoop; sampleCues?: WavCuePoint[];
}

export function captureAudioEdit(project: AIMuseProject, clip: AudioClip): AudioEditSnapshot {
  const asset = project.assets[clip.assetId];
  return { projectId: project.id, clip: {
    id: clip.id, revision: clip.revision, assetId: clip.assetId,
    sourceStartSample: clip.sourceStartSample, sourceDurationSamples: clip.sourceDurationSamples,
    fadeIn: { ...clip.fadeIn }, fadeOut: { ...clip.fadeOut },
  }, assetRevision: asset?.revision, assetSha256: asset?.sha256, sourceSampleRate: asset?.sampleRate, sourceChannels: asset?.channels, sourceFrames: asset?.durationSamples, ...(asset?.sampleLoop ? { sampleLoop: { ...asset.sampleLoop } } : {}), ...(asset?.sampleCues ? { sampleCues: asset.sampleCues.map(point => ({ ...point })) } : {}) };
}

export function audioSourceRegion(snapshot: AudioEditSnapshot) {
  const { sourceStartSample: start, sourceDurationSamples: duration } = snapshot.clip;
  const end = start + duration;
  const frames = snapshot.sourceFrames;
  const hasFrames = Number.isSafeInteger(frames) && frames! > 0;
  const valid = hasFrames && Number.isSafeInteger(start) && start >= 0 && Number.isSafeInteger(duration) && duration > 0 && Number.isSafeInteger(end) && end <= frames!;
  return { start, end, frames, hasFrames, valid };
}

export function audioSourceChange(snapshot: AudioEditSnapshot, edge: 'start' | 'end' | 'reset', value = 0): AudioClipChanges {
  const region = audioSourceRegion(snapshot);
  if (!region.hasFrames || snapshot.assetRevision === undefined) throw new Error('Source frame metadata is unavailable. Reimport the WAV before trimming.');
  if (edge === 'reset') return { sourceStartSample: 0, sourceDurationSamples: region.frames! };
  if (!region.valid || !Number.isSafeInteger(value)) throw new Error('Choose a valid whole source frame, or reset the source range.');
  const start = edge === 'start' ? value : region.start;
  const end = edge === 'end' ? value : region.end;
  if (start < 0 || start >= end || end > region.frames!) throw new Error('The selected source range must be nonempty and inside the WAV.');
  return { sourceStartSample: start, sourceDurationSamples: end - start };
}

/** Translate the physical source window while preserving its captured length. */
export function audioSlipSourceChange(snapshot: AudioEditSnapshot, start: number): AudioClipChanges | undefined {
  const region = audioSourceRegion(snapshot);
  if (!region.hasFrames || snapshot.assetRevision === undefined) throw new Error('Source frame metadata is unavailable. Reimport the WAV before slipping.');
  if (!region.valid || !Number.isSafeInteger(start)) throw new Error('Choose a valid whole source frame, or reset the source range.');
  const end = start + snapshot.clip.sourceDurationSamples;
  if (start < 0 || !Number.isSafeInteger(end) || end > region.frames!) throw new Error('The complete source window must fit inside the WAV.');
  if (start === region.start) return;
  return { sourceStartSample: start };
}

export function audioEmbeddedLoopChange(snapshot: AudioEditSnapshot): AudioClipChanges {
  const region = audioSourceRegion(snapshot); const loop = snapshot.sampleLoop;
  if (!region.hasFrames || snapshot.assetRevision === undefined) throw new Error('Source frame metadata is unavailable. Reimport the WAV before trimming.');
  if (!loop || !Number.isSafeInteger(loop.startFrame) || !Number.isSafeInteger(loop.endFrame) || loop.startFrame < 0 || loop.startFrame >= loop.endFrame || loop.endFrame > region.frames!) throw new Error('A valid embedded source loop is unavailable. Reimport the WAV.');
  return { sourceStartSample: loop.startFrame, sourceDurationSamples: loop.endFrame - loop.startFrame };
}

export function audioCueSourceChange(snapshot: AudioEditSnapshot, cueId: number): AudioClipChanges {
  const points = snapshot.sampleCues?.filter(point => point.id === cueId);
  const frame = points?.[0]?.frame;
  if (!Number.isInteger(cueId) || cueId < 0 || cueId > 0xffff_ffff || points?.length !== 1 || !Number.isInteger(frame) || frame! < 0 || frame! > 0xffff_ffff) throw new Error('A valid imported source cue is unavailable. Choose a current cue or reimport the WAV.');
  return audioSourceChange(snapshot, 'start', frame!);
}

export function audioTrimSourceChange(snapshot: AudioEditSnapshot, result: AudioTrimResult): AudioClipChanges | undefined {
  const region = audioSourceRegion(snapshot); const request = result?.request;
  if (!region.valid || snapshot.assetRevision === undefined || !snapshot.assetSha256 || request?.projectId !== snapshot.projectId || request.assetId !== snapshot.clip.assetId || request.expectedAssetRevision !== snapshot.assetRevision || request.expectedAssetSha256?.toLowerCase() !== snapshot.assetSha256.toLowerCase() || request.sourceStartFrame !== region.start || request.sourceEndFrame !== region.end || result.sourceSha256?.toLowerCase() !== snapshot.assetSha256.toLowerCase() || result.frames !== region.frames || result.sampleRate !== snapshot.sourceSampleRate || result.channels !== snapshot.sourceChannels) throw new Error('Audio source trim no longer matches the selected source. Find a new proposal.');
  if (!result.activity && !result.trim) return undefined;
  const { activity, trim } = result;
  if (!activity || !trim || ![activity.startFrame, activity.endFrame, trim.startFrame, trim.endFrame].every(Number.isSafeInteger) || trim.startFrame < region.start || trim.endFrame > region.end || trim.startFrame >= trim.endFrame || activity.startFrame < trim.startFrame || activity.endFrame > trim.endFrame || activity.startFrame >= activity.endFrame) throw new Error('Audio source trim returned invalid frame bounds. Find a new proposal.');
  return { sourceStartSample: trim.startFrame, sourceDurationSamples: trim.endFrame - trim.startFrame };
}

export function audioClipEdit(project: AIMuseProject, snapshot: AudioEditSnapshot, label: string, changes: AudioClipChanges) {
  const current = project.clips[snapshot.clip.id];
  if (project.id !== snapshot.projectId || current?.kind !== 'audio' || current.revision !== snapshot.clip.revision) throw new Error('Audio clip changed. Retry from its current values.');
  const sourceEdit = changes.sourceStartSample !== undefined || changes.sourceDurationSamples !== undefined;
  if (sourceEdit) {
    const asset = project.assets[snapshot.clip.assetId];
    if (!asset || asset.revision !== snapshot.assetRevision || asset.durationSamples !== snapshot.sourceFrames) throw new Error('Audio source changed. Retry from its current values.');
    const region = audioSourceRegion({ ...snapshot, clip: { ...snapshot.clip, ...changes } });
    if (!region.valid) throw new Error('The selected source range must be nonempty and inside the WAV.');
  }
  return transaction(project, label, [{
    kind: 'clip.update', clipId: snapshot.clip.id, changes, expectedRevision: snapshot.clip.revision,
    ...(sourceEdit ? { expectedAssetRevision: snapshot.assetRevision } : {}),
  }]);
}
