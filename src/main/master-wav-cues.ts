import { createTempoMap, MAX_WAV_CUE_POINTS, type AIMuseProject, type Marker } from '@aimuse/core';
import { isWavCueLabel } from './wav';

export interface MasterWavCuePoint { cueId: number; marker: Marker; frame: number; label?: string; labelOmission?: string }
export interface MasterWavCueOmission { marker: Marker; reason: string; frame?: number }
export interface MasterWavCueMetadata {
  projectId: string; revision: number; startTick: number; endTick: number; sampleRate: number; durationSamples: number;
  cuePoints: MasterWavCuePoint[]; cueOmissions: MasterWavCueOmission[]; warnings: string[];
}

/** Point Cue markers use the same rounded absolute frames as the captured master range. */
export function mapMasterWavCues(project: AIMuseProject, startTick = 0, endTick?: number): MasterWavCueMetadata {
  const end = endTick ?? Math.max(project.settings.ppq * 4, ...Object.values(project.clips).map(clip => clip.startTick + clip.durationTicks), ...Object.values(project.sfxDeliverables).map(value => value.endTick));
  const sampleRate = project.settings.sampleRate;
  if (!Number.isSafeInteger(startTick) || !Number.isSafeInteger(end) || startTick < 0 || end <= startTick || !Number.isSafeInteger(sampleRate) || sampleRate < 1) throw new Error('Master WAV cues require a positive whole-tick range and sample rate.');
  const selected: Marker[] = [];
  for (const id of project.markerOrder) {
    const marker = project.markers[id];
    if (!marker || marker.kind !== 'cue' || marker.tick < startTick || marker.tick >= end) continue;
    selected.push(marker);
    if (selected.length > MAX_WAV_CUE_POINTS) throw new Error(`Master WAV cue export supports at most ${MAX_WAV_CUE_POINTS} selected Cue markers; choose a smaller range.`);
  }
  const tempo = createTempoMap(project); const frameAt = (tick: number) => Math.round(tempo.secondsAtTick(tick) * sampleRate);
  const startFrame = frameAt(startTick); const endFrame = frameAt(end);
  // Match the existing origin-preroll slice, including a sub-frame range at zero.
  const durationSamples = Math.max(1, endFrame) - startFrame;
  if (!Number.isSafeInteger(startFrame) || !Number.isSafeInteger(endFrame) || startFrame < 0 || !Number.isSafeInteger(durationSamples) || durationSamples < 0 || durationSamples > 0xffff_ffff) throw new Error('Master WAV cue range is not representable in whole output frames.');
  const cuePoints: MasterWavCuePoint[] = []; const cueOmissions: MasterWavCueOmission[] = []; const warnings: string[] = [];
  let cueId = 2;
  for (const source of selected) {
    const marker = structuredClone(source); const id = cueId++;
    if (marker.endTick !== undefined) { cueOmissions.push({ marker, reason: 'Ranged Cue markers are not point cues.' }); continue; }
    const frame = frameAt(marker.tick) - startFrame;
    if (!Number.isSafeInteger(frame) || frame < 0 || frame >= durationSamples) { cueOmissions.push({ marker, frame, reason: 'Cue rounds outside the exported frames.' }); continue; }
    const label = isWavCueLabel(marker.name) ? marker.name : undefined;
    const labelOmission = label === undefined ? 'WAV label omitted: name is not printable ISO-8859-1; complete name remains in export cue metadata.' : undefined;
    cuePoints.push({ cueId: id, marker, frame, ...(label !== undefined ? { label } : { labelOmission }) });
    if (labelOmission) warnings.push(`${marker.name}: ${labelOmission}`);
  }
  warnings.push(...cueOmissions.map(omission => `${omission.marker.name}: ${omission.reason}`));
  return { projectId: project.id, revision: project.revision, startTick, endTick: end, sampleRate, durationSamples, cuePoints, cueOmissions, warnings };
}
