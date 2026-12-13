import { readFile } from 'node:fs/promises';
import { endTickAfterSeconds, type AIMuseProject, type SfxDeliverable, type WavSampleLoop } from '@aimuse/core';
import { atomicWriteFile } from './persistence';
import { normalizeLoudness, type LoudnessNormalization } from './loudness-normalization';
import { decodeWav, encodeFloat32Wav } from './wav';
import { mapSfxCues, type SfxCueOmission, type SfxCuePoint } from './sfx-cues';

function variationRandom(deliverable: SfxDeliverable, index: number): () => number {
  let state = deliverable.variation.seed >>> 0;
  for (const character of `${deliverable.id}:${index}`) state = Math.imul(state ^ character.charCodeAt(0), 0x45d9f3b) >>> 0;
  if (state === 0) state = 0x9e3779b9;
  return () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) / 0x1_0000_0000; };
}

async function applySfxVariation(path: string, deliverable: SfxDeliverable, index: number): Promise<{ variation: { pitchSemitones: number; gainDb: number; timingMilliseconds: number; frames: number }; sourceFrames: number }> {
  const decoded = decodeWav(await readFile(path));
  const random = variationRandom(deliverable, index);
  const pitchSemitones = index === 1 ? 0 : (random() * 2 - 1) * deliverable.variation.pitchRangeSemitones;
  const gainDb = index === 1 ? 0 : (random() * 2 - 1) * deliverable.variation.gainRangeDb;
  const timingMilliseconds = index === 1 ? 0 : (random() * 2 - 1) * deliverable.variation.timingRangeMilliseconds;
  const ratio = 2 ** (pitchSemitones / 12); const gain = 10 ** (gainDb / 20); const offset = timingMilliseconds * decoded.sampleRate / 1_000;
  let data = decoded.data.map((source) => { const output = new Float32Array(decoded.frames); for (let frame = 0; frame < output.length; frame += 1) { const position = (frame - offset) * ratio; const left = Math.floor(position); const fraction = position - left; if (left < 0 || left >= source.length) continue; const a = source[left] ?? 0; const b = source[Math.min(source.length - 1, left + 1)] ?? a; output[frame] = (a + (b - a) * fraction) * gain; } return output; });
  if (deliverable.seamlessLoop) {
    const start = deliverable.loopStartSample ?? 0; const end = deliverable.loopEndSample ?? data[0].length;
    if (start < 0 || end <= start || end > data[0].length) throw new Error(`${deliverable.name}: loop sample range exceeds the rendered deliverable.`);
    data = data.map((channel) => channel.slice(start, end));
    // Short cosine boundary fades run after pitch/timing variation and preserve duration.
    // They make each exact splice endpoint-continuous; no listening verdict is implied.
    const width = Math.min(Math.round(decoded.sampleRate * 0.01), Math.floor(data[0].length / 2));
    for (const channel of data) {
      if (channel.length < 4) { channel.fill(channel.reduce((sum, value) => sum + value, 0) / channel.length); continue; }
      for (let frame = 0; frame < width; frame += 1) {
        const gain = 0.5 - 0.5 * Math.cos(Math.PI * frame / (width - 1));
        channel[frame] *= gain; channel[channel.length - 1 - frame] *= gain;
      }
    }
  }
  await atomicWriteFile(path, encodeFloat32Wav(data, decoded.sampleRate));
  return { variation: { pitchSemitones, gainDb, timingMilliseconds, frames: data[0]?.length ?? 0 }, sourceFrames: decoded.frames };
}


export function sfxRenderEndTick(project: AIMuseProject, deliverable: SfxDeliverable): number {
  return deliverable.seamlessLoop ? deliverable.endTick : endTickAfterSeconds(project, deliverable.endTick, deliverable.tailMilliseconds / 1_000);
}

export interface ProcessedSfxWav {
  variation: { pitchSemitones: number; gainDb: number; timingMilliseconds: number; frames: number };
  loudness: LoudnessNormalization; warnings: string[]; seamJump: number;
  frames: number; sampleRate: number; channels: number; sampleLoop?: WavSampleLoop;
  cuePoints: SfxCuePoint[]; cueOmissions: SfxCueOmission[];
}

/** Shared export/preview processing of one captured deliverable variant. */
export async function processSfxWav(path: string, deliverable: SfxDeliverable, index: number, project: AIMuseProject): Promise<ProcessedSfxWav> {
  const { variation, sourceFrames } = await applySfxVariation(path, deliverable, index);
  const normalized = normalizeLoudness(decodeWav(await readFile(path)), deliverable.targetLufs);
  await atomicWriteFile(path, normalized.wav);
  const finalPcm = decodeWav(await readFile(path));
  const seamJump = Math.max(...finalPcm.data.map(channel => Math.abs(channel[0] - channel[channel.length - 1])));
  if (deliverable.seamlessLoop && (!Number.isFinite(seamJump) || seamJump > 1e-6)) throw new Error(`${deliverable.name} variant ${index}: final PCM failed loop-boundary verification.`);
  const sampleLoop = deliverable.seamlessLoop ? { startFrame: 0, endFrame: finalPcm.frames } : undefined;
  const { cuePoints, cueOmissions, warnings } = mapSfxCues(project, deliverable, variation, finalPcm.sampleRate, sourceFrames, finalPcm.frames);
  if (sampleLoop || cuePoints.length) await atomicWriteFile(path, encodeFloat32Wav(finalPcm.data, finalPcm.sampleRate, false, sampleLoop, cuePoints.map(cue => ({ id: cue.cueId, frame: cue.frame, label: cue.label }))));
  return { variation, loudness: normalized.loudness, warnings: [...normalized.warnings, ...warnings], seamJump, frames: finalPcm.frames, sampleRate: finalPcm.sampleRate, channels: finalPcm.channels, cuePoints, cueOmissions, ...(sampleLoop ? { sampleLoop } : {}) };
}
