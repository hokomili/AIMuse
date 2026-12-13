import { createTempoMap, endTickAfterSeconds, type AIMuseProject, type Marker, type SfxDeliverable } from '@aimuse/core';
import { isWavCueLabel } from './wav';

export interface SfxCuePoint { cueId: number; marker: Marker; sourceFrame: number; frame: number; label?: string; labelOmission?: string }
export interface SfxCueOmission { marker: Marker; reason: string; sourceFrame?: number; frame?: number }

/** Authored point cues follow the variant's affine source mapping, then loop crop. */
export function mapSfxCues(project: AIMuseProject, deliverable: SfxDeliverable, variation: { pitchSemitones: number; timingMilliseconds: number }, sampleRate: number, sourceFrames: number, frames: number): { cuePoints: SfxCuePoint[]; cueOmissions: SfxCueOmission[]; warnings: string[] } {
  const cuePoints: SfxCuePoint[] = []; const cueOmissions: SfxCueOmission[] = []; const warnings: string[] = [];
  const map = createTempoMap(project); const start = Math.round(map.secondsAtTick(deliverable.startTick) * sampleRate);
  const endTick = deliverable.seamlessLoop ? deliverable.endTick : endTickAfterSeconds(project, deliverable.endTick, deliverable.tailMilliseconds / 1_000);
  const ratio = 2 ** (variation.pitchSemitones / 12); const offset = variation.timingMilliseconds * sampleRate / 1_000;
  const cropStart = deliverable.seamlessLoop ? deliverable.loopStartSample ?? 0 : 0;
  let nextId = 2; // smpl owns 1; IDs remain stable across variant-specific omissions.
  for (const id of project.markerOrder) {
    const source = project.markers[id];
    if (!source || source.kind !== 'cue' || source.tick < deliverable.startTick || source.tick >= endTick) continue;
    const marker = structuredClone(source); const cueId = nextId++;
    if (marker.endTick !== undefined) { cueOmissions.push({ marker, reason: 'Ranged cue markers are not point cues.' }); continue; }
    const sourceFrame = Math.round(map.secondsAtTick(marker.tick) * sampleRate) - start;
    const frame = Math.round(sourceFrame / ratio + offset - cropStart);
    if (!Number.isSafeInteger(sourceFrame) || sourceFrame < 0 || sourceFrame >= sourceFrames) { cueOmissions.push({ marker, sourceFrame, frame, reason: 'Cue falls outside the raw rendered source.' }); continue; }
    if (!Number.isSafeInteger(frame) || frame < 0 || frame >= frames) { cueOmissions.push({ marker, sourceFrame, frame, reason: 'Cue falls outside the processed variant after variation and loop crop.' }); continue; }
    const label = isWavCueLabel(marker.name) ? marker.name : undefined;
    const labelOmission = label === undefined ? 'WAV label omitted: name is not printable ISO-8859-1; complete name remains in cue metadata.' : undefined;
    cuePoints.push({ cueId, marker, sourceFrame, frame, ...(label !== undefined ? { label } : { labelOmission }) });
    if (labelOmission) warnings.push(`${marker.name}: ${labelOmission}`);
  }
  warnings.push(...cueOmissions.map(omission => `${omission.marker.name}: ${omission.reason}`));
  return { cuePoints, cueOmissions, warnings };
}
