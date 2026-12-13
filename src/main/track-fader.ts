import type { AIMuseProject, Track } from '@aimuse/core';
import { gainFromDb, type Stereo } from './render-dsp';
import { renderAutomation, sampleTickReader, type TrackAutomationReaders } from './render-automation';

export function trackAutomation(project: AIMuseProject, track: Track): TrackAutomationReaders {
  return renderAutomation(project, track).track;
}

/** Automation replaces its static control after the first point, after inserts. */
export function applyTrackFader(data: Stereo, track: Track, project?: AIMuseProject, startSample = 0, prepared?: TrackAutomationReaders): void {
  const readers = prepared ?? (project ? trackAutomation(project, track) : {});
  const tickAt = project && (readers.gainDb || readers.pan) ? sampleTickReader(project) : undefined;
  const staticGain = gainFromDb(track.gainDb);
  if (!tickAt || track.mute) {
    const left = track.mute ? 0 : staticGain * (track.pan > 0 ? Math.cos(track.pan * Math.PI / 2) : 1);
    const right = track.mute ? 0 : staticGain * (track.pan < 0 ? Math.cos(track.pan * Math.PI / 2) : 1);
    for (let i = 0; i < data[0].length; i++) { data[0][i] *= left; data[1][i] *= right; }
    return;
  }
  for (let i = 0; i < data[0].length; i++) {
    const frame = startSample + i;
    const tick = tickAt?.(frame) ?? 0;
    const gainDb = readers.gainDb?.(frame, tick);
    const gain = track.mute ? 0 : gainDb === undefined ? staticGain : gainFromDb(gainDb);
    const pan = readers.pan?.(frame, tick) ?? track.pan;
    data[0][i] *= gain * (pan > 0 ? Math.cos(pan * Math.PI / 2) : 1);
    data[1][i] *= gain * (pan < 0 ? Math.cos(pan * Math.PI / 2) : 1);
  }
}
