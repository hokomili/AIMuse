import type { WavCuePoint } from '@aimuse/core';
import { readFile } from 'node:fs/promises';
import { inspectWav } from './wav-inspection';

export interface DecodedWav { sampleRate: number; channels: number; frames: number; data: Float32Array[] }
/** Interleaved sample frames, with an exclusive end just like AIMuse loop ranges. */
export interface WavSampleLoop { startFrame: number; endFrame: number }
export type { WavCuePoint } from '@aimuse/core';

/** RIFF's default ISO-8859-1 text, excluding undefined/control code points. */
export function isWavCueLabel(value: string): boolean { return /^[\x20-\x7e\xa0-\xff]+$/u.test(value); }

function encodeCueChunks(cues: readonly WavCuePoint[]): Buffer[] {
  if (!cues.length) return [];
  // IBM/Microsoft RIFF (1991), sections 3-27–3-30: one uncompressed data block.
  // https://www.mmsp.ece.mcgill.ca/Documents/AudioFormats/WAVE/Docs/riffmci.pdf
  const table = Buffer.alloc(12 + cues.length * 24); table.write('cue '); table.writeUInt32LE(table.length - 8, 4); table.writeUInt32LE(cues.length, 8);
  const labels: Buffer[] = [];
  cues.forEach((cue, index) => {
    const offset = 12 + index * 24;
    table.writeUInt32LE(cue.id, offset); table.writeUInt32LE(cue.frame, offset + 4); table.write('data', offset + 8); table.writeUInt32LE(cue.frame, offset + 20);
    if (cue.label !== undefined) {
      const size = 4 + cue.label.length + 1; const label = Buffer.alloc(8 + size + size % 2);
      label.write('labl'); label.writeUInt32LE(size, 4); label.writeUInt32LE(cue.id, 8); label.write(cue.label, 12, 'latin1'); labels.push(label);
    }
  });
  if (!labels.length) return [table];
  const list = Buffer.concat([Buffer.alloc(12), ...labels]); list.write('LIST'); list.writeUInt32LE(list.length - 8, 4); list.write('adtl', 8);
  return [table, list];
}

export function encodeFloat32Wav(channels: Float32Array[], sampleRate: number, clamp = true, loop?: WavSampleLoop, cues: readonly WavCuePoint[] = []): Buffer {
  const channelCount = channels.length; const frames = channels[0]?.length ?? 0; const dataBytes = frames * channelCount * 4;
  if (loop && (!Number.isSafeInteger(loop.startFrame) || !Number.isSafeInteger(loop.endFrame) || loop.startFrame < 0 || loop.endFrame <= loop.startFrame || loop.endFrame > frames || loop.endFrame > 0x1_0000_0000 || channels.some(channel => channel.length !== frames))) throw new Error('WAV loop must use whole frames within every audio channel.');
  if (loop && (!Number.isSafeInteger(sampleRate) || sampleRate < 1 || sampleRate > 1_000_000_000)) throw new Error('WAV loop requires a positive sample rate representable in nanoseconds.');
  const cueIds = new Set<number>();
  for (const cue of cues) {
    if (!Number.isSafeInteger(cue.id) || cue.id < 0 || cue.id > 0xffff_ffff || cueIds.has(cue.id) || (loop && cue.id === 1)) throw new Error('WAV cue identifiers must be unique unsigned DWORDs, separate from loop identifier 1.');
    if (!Number.isSafeInteger(cue.frame) || cue.frame < 0 || cue.frame >= frames || cue.frame > 0xffff_ffff || channels.some(channel => channel.length !== frames)) throw new Error('WAV cues must use whole frames within every audio channel.');
    if (cue.label !== undefined && !isWavCueLabel(cue.label)) throw new Error('WAV cue labels require printable ISO-8859-1 text.');
    cueIds.add(cue.id);
  }
  const cueChunks = encodeCueChunks(cues); const cueBytes = cueChunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const loopBytes = loop ? 68 : 0;
  // IEEE float is non-PCM: WAVEFORMATEX (including cbSize=0) and fact are required.
  // Microsoft Multimedia Data Standards Update (1994), pp. 12 and 19.
  const output = Buffer.alloc(58 + dataBytes + loopBytes + cueBytes);
  output.write('RIFF', 0); output.writeUInt32LE(output.length - 8, 4); output.write('WAVE', 8); output.write('fmt ', 12); output.writeUInt32LE(18, 16);
  output.writeUInt16LE(3, 20); output.writeUInt16LE(channelCount, 22); output.writeUInt32LE(sampleRate, 24); output.writeUInt32LE(sampleRate * channelCount * 4, 28); output.writeUInt16LE(channelCount * 4, 32); output.writeUInt16LE(32, 34); output.writeUInt16LE(0, 36);
  output.write('fact', 38); output.writeUInt32LE(4, 42); output.writeUInt32LE(frames, 46);
  output.write('data', 50); output.writeUInt32LE(dataBytes, 54);
  let offset = 58;
  for (let frame = 0; frame < frames; frame += 1) for (let channel = 0; channel < channelCount; channel += 1) { const sample = channels[channel][frame] ?? 0; output.writeFloatLE(clamp ? Math.max(-1, Math.min(1, sample)) : sample, offset); offset += 4; }
  if (loop) {
    // Microsoft Multimedia Data Standards Update (1994), pp. 16–18:
    // https://www.mmsp.ece.mcgill.ca/Documents/AudioFormats/WAVE/Docs/RIFFNEW.pdf
    // One forward, infinite loop. smpl stores an inclusive final frame.
    output.write('smpl', offset); output.writeUInt32LE(60, offset + 4);
    output.writeUInt32LE(Math.floor(1_000_000_000 / sampleRate), offset + 16);
    output.writeUInt32LE(60, offset + 20); // Neutral playback reference, not detected musical pitch.
    output.writeUInt32LE(1, offset + 36);
    output.writeUInt32LE(1, offset + 44); // Reserved loop identifier; authored cues use separate IDs.
    output.writeUInt32LE(loop.startFrame, offset + 52);
    output.writeUInt32LE(loop.endFrame - 1, offset + 56);
    offset += loopBytes;
  }
  for (const chunk of cueChunks) { chunk.copy(output, offset); offset += chunk.length; }
  return output;
}

export function decodeWav(buffer: Buffer): DecodedWav {
  const { format, channels, sampleRate, bits, validBits, dataOffset, frames } = inspectWav(buffer);
  const bytesPerSample = bits / 8; const data = Array.from({ length: channels }, () => new Float32Array(frames));
  const paddingUnit = format === 1 && validBits !== undefined ? 2 ** (bits - validBits) : 1;
  let offset = dataOffset;
  for (let frame = 0; frame < frames; frame += 1) for (let channel = 0; channel < channels; channel += 1) {
    let value = 0;
    if (format === 3 && bits === 32) value = buffer.readFloatLE(offset);
    else if (format === 1) {
      const sample = buffer.readIntLE(offset, bytesPerSample);
      if (sample % paddingUnit !== 0) throw new Error('WAV extensible PCM has nonzero sample padding.');
      value = sample / 2 ** (bits - 1);
    }
    else throw new Error(`Unsupported WAV bit depth: ${bits}.`);
    data[channel][frame] = value; offset += bytesPerSample;
  }
  return { sampleRate, channels, frames, data };
}

export async function readWav(path: string): Promise<DecodedWav> { return decodeWav(await readFile(path)); }
