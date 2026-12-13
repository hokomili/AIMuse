import type { MixAnalysis, RenderedTrackLevels } from '../common/mix-analysis';

export interface MixBaseline { analysis: MixAnalysis; trackNames: Record<string, string> }
interface TrackSummary { peak: number; rms: number }
export interface MixComparisonRow { id: string; presence: 'shared' | 'added' | 'removed'; before?: TrackSummary; after?: TrackSummary; peakDeltaDb?: number; rmsDeltaDb?: number }
export type MixComparison = { compatible: false; reason: string } | { compatible: true; loudnessDeltaLu?: number; peakDeltaDb?: number; tracks: MixComparisonRow[]; waveform: { before: number[]; after: number[]; maximum: number } };
const finiteLevel = (value: number) => Number.isFinite(value) && value >= 0;
const whole = (value: number, minimum: number) => Number.isSafeInteger(value) && value >= minimum;
const identity = (value: string) => typeof value === 'string' && value.length > 0 && value.length <= 256;

function validMeasurement(value: MixAnalysis): boolean {
  if (!value || !identity(value.projectId) || !whole(value.revision, 0) || !whole(value.startTick, 0) || !whole(value.endTick, 1) || value.endTick <= value.startTick || !whole(value.sampleRate, 8000) || value.sampleRate > 192000 || !whole(value.durationSamples, 1)) return false;
  if (!value.tracks || typeof value.tracks !== 'object' || Array.isArray(value.tracks)) return false;
  const tracks = Object.entries(value.tracks); if (tracks.length > 4096 || tracks.some(([id, levels]) => !identity(id) || !levels || !(['peakL', 'peakR', 'rmsL', 'rmsR'] as const).every(key => finiteLevel(levels[key])))) return false;
  const master = value.master;
  return Boolean(master && finiteLevel(master.samplePeak) && (master.integratedLufs === null || Number.isFinite(master.integratedLufs)) && typeof master.shortBlockPadded === 'boolean' && Array.isArray(master.waveformPeaks) && master.waveformPeaks.length > 0 && master.waveformPeaks.length <= 1024 && master.waveformPeaks.every(finiteLevel) && Array.isArray(value.warnings) && value.warnings.length <= 128 && value.warnings.every(warning => typeof warning === 'string' && warning.length <= 4096));
}

/** Copy declared bounded measurements, excluding unrelated fields or authority. */
export function captureMixBaseline(value: MixAnalysis): MixAnalysis {
  if (!validMeasurement(value)) throw new Error('Mix measurement is incomplete. Measure again before keeping a baseline.');
  return { projectId: value.projectId, revision: value.revision, startTick: value.startTick, endTick: value.endTick, sampleRate: value.sampleRate, durationSamples: value.durationSamples, tracks: Object.fromEntries(Object.entries(value.tracks).map(([id, levels]) => [id, { peakL: levels.peakL, peakR: levels.peakR, rmsL: levels.rmsL, rmsR: levels.rmsR }])), master: { integratedLufs: value.master.integratedLufs, samplePeak: value.master.samplePeak, shortBlockPadded: value.master.shortBlockPadded, waveformPeaks: [...value.master.waveformPeaks] }, warnings: [...value.warnings] };
}
const deltaDb = (before?: number, after?: number) => before !== undefined && after !== undefined && before > 0 && after > 0 ? 20 * Math.log10(after) - 20 * Math.log10(before) : undefined;
const summary = (levels?: RenderedTrackLevels): TrackSummary | undefined => {
  if (!levels) return; const maximum = Math.max(levels.rmsL, levels.rmsR);
  return { peak: Math.max(levels.peakL, levels.peakR), rms: maximum ? maximum * Math.sqrt(((levels.rmsL / maximum) ** 2 + (levels.rmsR / maximum) ** 2) / 2) : 0 };
};

export function compareMixMeasurements(before: MixAnalysis, after: MixAnalysis): MixComparison {
  if (!validMeasurement(before) || !validMeasurement(after)) return { compatible: false, reason: 'Mix measurement is incomplete. Measure again before comparing.' };
  if (before.projectId !== after.projectId) return { compatible: false, reason: 'Measurements belong to different projects. Keep a baseline for this project.' };
  if (before.startTick !== after.startTick || before.endTick !== after.endTick || before.sampleRate !== after.sampleRate || before.durationSamples !== after.durationSamples || before.master.waveformPeaks.length !== after.master.waveformPeaks.length) return { compatible: false, reason: 'Time range, sample rate, rendered length or envelope geometry differs. Keep a new baseline for this range.' };
  const loudness = before.master.integratedLufs === null || after.master.integratedLufs === null ? undefined : after.master.integratedLufs - before.master.integratedLufs;
  const ids = [...new Set([...Object.keys(before.tracks), ...Object.keys(after.tracks)])];
  return { compatible: true, loudnessDeltaLu: loudness !== undefined && Number.isFinite(loudness) ? loudness : undefined, peakDeltaDb: deltaDb(before.master.samplePeak, after.master.samplePeak), tracks: ids.map(id => { const previous = summary(before.tracks[id]); const latest = summary(after.tracks[id]); return { id, presence: previous && latest ? 'shared' : previous ? 'removed' : 'added', before: previous, after: latest, peakDeltaDb: deltaDb(previous?.peak, latest?.peak), rmsDeltaDb: deltaDb(previous?.rms, latest?.rms) }; }), waveform: { before: [...before.master.waveformPeaks], after: [...after.master.waveformPeaks], maximum: Math.max(1, ...before.master.waveformPeaks, ...after.master.waveformPeaks) } };
}
