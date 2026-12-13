import { open } from 'node:fs/promises';
import { constants } from 'node:fs';

/** Bound allocation to the admitted regular file, using one handle throughout. */
export async function readBoundedFileBytes(path: string, maxBytes: number | undefined, expectedByteLength?: number, kind = 'File', identityMessage = `${kind} source no longer matches its recorded asset identity. Reimport the file before rendering.`, capacityMessage?: string): Promise<Buffer> {
  if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 1)) throw new Error(`${kind} byte limit must be a positive safe integer.`);
  if (maxBytes === undefined && (!Number.isSafeInteger(expectedByteLength) || (expectedByteLength ?? -1) < 0)) throw new Error(`${kind} recorded byte length must be a nonnegative safe integer when no byte limit is supplied.`);
  // POSIX FIFOs must not block before the handle's regular-file check. These
  // optional flags are unavailable on Windows; regular reads remain read-only.
  const file = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOCTTY ?? 0));
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new Error(`${kind} source must be a regular file.`);
    if (maxBytes !== undefined && (info.size > maxBytes || (expectedByteLength !== undefined && expectedByteLength > maxBytes))) throw new Error(capacityMessage ?? `${kind} source exceeds the ${maxBytes / (1024 * 1024)} MiB limit.`);
    if (expectedByteLength !== undefined && info.size !== expectedByteLength) throw new Error(identityMessage);
    const bytes = Buffer.alloc(info.size); let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const extra = await file.read(Buffer.alloc(1), 0, 1, bytes.length);
    if (offset !== bytes.length || extra.bytesRead) throw new Error(`${kind} source size changed while reading. Retry or reimport the file.`);
    return bytes;
  } finally { await file.close(); }
}
