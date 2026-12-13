/** Independent limits for each verified source, not a process/graph memory budget. */
export const MAX_VERIFIED_WAV_FILE_BYTES = 256 * 1024 * 1024;
export const MAX_VERIFIED_WAV_PCM_BYTES = 256 * 1024 * 1024;

/** Preserve validation of the original arguments before supplying a default cap. */
export function renderWavSourceByteLimit(maxBytes: number | undefined, expectedByteLength: number | undefined): number {
  if (maxBytes === undefined) {
    if (!Number.isSafeInteger(expectedByteLength) || (expectedByteLength ?? -1) < 0) throw new Error('WAV recorded byte length must be a nonnegative safe integer when no byte limit is supplied.');
    return MAX_VERIFIED_WAV_FILE_BYTES;
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error('WAV byte limit must be a positive safe integer.');
  return Math.min(maxBytes, MAX_VERIFIED_WAV_FILE_BYTES);
}

export function wavFileCapacityMessage(byteLimit: number, sourceName?: string): string {
  return `${sourceName ? `${sourceName}: ` : ''}WAV file bytes exceed the ${byteLimit / (1024 * 1024)} MiB per-source limit. Use a smaller source file; an arrangement crop does not reduce whole-source reading.`;
}

/** Actual inspected frame/channel geometry; every decoded sample occupies four bytes. */
export function assertVerifiedWavPcmCapacity({ channels, frames }: { channels: number; frames: number }, sourceName?: string): void {
  if (!Number.isSafeInteger(channels) || channels < 1 || !Number.isSafeInteger(frames) || frames < 0) throw new Error(`${sourceName ? `${sourceName}: ` : ''}Invalid PCM dimensions for WAV capacity.`);
  // Division avoids overflow while retaining the inclusive summed-channel limit.
  if (frames > MAX_VERIFIED_WAV_PCM_BYTES / 4 / channels) throw new Error(`${sourceName ? `${sourceName}: ` : ''}WAV decoded Float32 audio exceeds the 256 MiB per-source limit. Use a smaller source file; an arrangement crop does not reduce whole-source decoding.`);
}

/** Local retained Float32 payload across distinct WAV assets in one sample bank. */
export const MAX_VERIFIED_WAV_BANK_PCM_BYTES = MAX_VERIFIED_WAV_PCM_BYTES;
export class WavPcmBankBudget {
  private reserved = 0;
  constructor(readonly limitBytes = MAX_VERIFIED_WAV_BANK_PCM_BYTES) {
    if (!Number.isSafeInteger(limitBytes) || limitBytes < 1 || limitBytes > MAX_VERIFIED_WAV_BANK_PCM_BYTES) throw new Error('Invalid decoded WAV sample-bank limit.');
  }
  get reservedBytes(): number { return this.reserved; }
  reserve({ channels, frames }: { channels: number; frames: number }): () => void {
    if (!Number.isSafeInteger(channels) || channels < 1 || !Number.isSafeInteger(frames) || frames < 0) throw new Error('Invalid decoded WAV sample-bank PCM dimensions.');
    if (frames > (this.limitBytes - this.reserved) / 4 / channels) throw new Error('Combined decoded Float32 WAV sources exceed the ' + (this.limitBytes / (1024 * 1024)).toString() + ' MiB sample-bank limit. Use fewer or smaller source files; trimming a source range does not reduce whole-source decoding.');
    const bytes = frames * channels * 4;
    this.reserved += bytes;
    let retained = true;
    return () => { if (retained) { retained = false; this.reserved -= bytes; } };
  }
}
