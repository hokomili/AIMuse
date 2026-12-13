import { readBoundedFileBytes } from './read-bounded-file-bytes';

/** Bound allocation to the admitted regular file, using one handle throughout. */
export async function readBoundedWavBytes(path: string, maxBytes: number | undefined, expectedByteLength?: number, capacityMessage?: string): Promise<Buffer> {
  return readBoundedFileBytes(path, maxBytes, expectedByteLength, 'WAV', undefined, capacityMessage);
}
