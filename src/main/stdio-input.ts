import { createReadStream } from 'node:fs';
import type { Readable } from 'node:stream';

// Windows Electron supplies an immediate-EOF process.stdin. Read the
// inherited pipe without taking ownership of the caller's descriptor.
export function standardInput(): Readable {
  return process.platform === 'win32' && process.versions.electron
    ? createReadStream('', { fd: 0, autoClose: false })
    : process.stdin;
}
