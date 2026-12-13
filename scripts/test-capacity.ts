import { availableParallelism, totalmem } from 'node:os';

// A source worker owns one isolated file. A browser worker owns one Chrome
// process with a fresh context per case. Reserve room for Node, the OS and
// Chrome's renderer processes, including on memory-limited Windows hosts.
export function testCapacity(platform = process.platform, cpus = availableParallelism(), bytes = totalmem()) {
  const windows = platform === 'win32';
  const gib = bytes / 1024 ** 3;
  const limit = (max: number, cpu: number, memory: number) =>
    Math.max(1, Math.floor(Math.min(max, cpu, memory)));
  return {
    files: limit(windows ? 6 : 3, cpus / 2, gib / 4),
    browsers: limit(windows ? 8 : 4, windows ? cpus * 2 / 3 : cpus / 2, gib / 3),
  };
}
