export interface AudioTrimOptions { thresholdDb: number; preRollMilliseconds: number; postRollMilliseconds: number }
export interface AudioTrimRequest extends AudioTrimOptions {
  projectId: string; assetId: string; expectedAssetRevision: number; expectedAssetSha256: string;
  sourceStartFrame: number; sourceEndFrame: number;
}
export interface AudioTrimResult {
  request: AudioTrimRequest; sourceSha256: string; sampleRate: number; channels: number; frames: number;
  activity?: { startFrame: number; endFrame: number };
  trim?: { startFrame: number; endFrame: number };
}
