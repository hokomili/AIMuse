import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readBoundedWavBytes } from '../../src/main/read-wav-bytes';

vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof fs>();
  return { ...actual, open: vi.fn(actual.open) };
});
const originalFs = await vi.importActual<typeof fs>('node:fs/promises');

describe('bounded WAV byte admission', () => {
  let root: string; let path: string;
  const handles: Awaited<ReturnType<typeof fs.open>>[] = [];
  beforeEach(async () => { vi.mocked(fs.open).mockImplementation(originalFs.open); root = await fs.mkdtemp(join(tmpdir(), 'aimuse-bounded-wav-')); path = join(root, 'source.wav'); await fs.writeFile(path, Buffer.from('0123456789abcdef')); });
  afterEach(async () => { vi.restoreAllMocks(); vi.mocked(fs.open).mockReset(); for (const handle of handles.splice(0)) await handle.close().catch(() => undefined); await fs.rm(root, { recursive: true, force: true }); });
  it('returns exact bytes at the limit and rejects a smaller cap or recorded length', async () => {
    expect(await readBoundedWavBytes(path, 16, 16)).toEqual(Buffer.from('0123456789abcdef'));
    expect(await readBoundedWavBytes(path, undefined, 16)).toEqual(Buffer.from('0123456789abcdef'));
    await expect(readBoundedWavBytes(path, undefined, 17)).rejects.toThrow('recorded asset identity');
    await expect(readBoundedWavBytes(path, 15)).rejects.toThrow('exceeds');
    await expect(readBoundedWavBytes(path, 32, 17)).rejects.toThrow('recorded asset identity');
    await expect(readBoundedWavBytes(path, 32, 33)).rejects.toThrow('exceeds');
    await expect(readBoundedWavBytes(root, 32)).rejects.toThrow();
  });
  it.each([0, -1, Infinity, 1.5])('rejects invalid limit %s before opening a path', async limit => {
    await expect(readBoundedWavBytes(join(root, 'absent'), limit)).rejects.toThrow('positive safe integer');
  });
  it('requires a safe recorded length without a separate cap and retains empty-byte admission', async () => {
    for (const length of [undefined, -1, Infinity, 1.5]) await expect(readBoundedWavBytes(join(root, 'absent'), undefined, length)).rejects.toThrow('recorded byte length');
    await fs.writeFile(path, Buffer.alloc(0)); expect(await readBoundedWavBytes(path, undefined, 0)).toEqual(Buffer.alloc(0));
  });
  it.skipIf(process.platform === 'win32')('rejects a FIFO without waiting for a writer', async () => {
    const fifo = join(root, 'pipe.wav'); await promisify(execFile)('mkfifo', [fifo]);
    await expect(readBoundedWavBytes(fifo, 32)).rejects.toThrow('regular file');
  });
  it.each([8, 64])('rejects a file resized to %i after admission and closes the handle', async size => {
    const handle = await fs.open(path, 'r'); handles.push(handle); const originalStat = handle.stat.bind(handle);
    vi.mocked(fs.open).mockResolvedValueOnce(handle);
    vi.spyOn(handle, 'stat').mockImplementationOnce(async () => { const info = await originalStat(); await fs.truncate(path, size); return info; });
    const reads = vi.spyOn(handle, 'read'); const close = vi.spyOn(handle, 'close');
    await expect(readBoundedWavBytes(path, 32)).rejects.toThrow('size changed while reading');
    expect(close).toHaveBeenCalledOnce();
    expect(reads.mock.calls.map(args => (args as unknown as [Buffer])[0].length).every(size => size <= 16)).toBe(true);
  });
  it('keeps reading the admitted handle when its path is replaced', async () => {
    const handle = await fs.open(path, 'r'); handles.push(handle); const originalStat = handle.stat.bind(handle);
    vi.mocked(fs.open).mockResolvedValueOnce(handle);
    vi.spyOn(handle, 'stat').mockImplementationOnce(async () => { const info = await originalStat(); await fs.rename(path, join(root, 'original.wav')); await fs.writeFile(path, Buffer.alloc(64, 7)); return info; });
    expect(await readBoundedWavBytes(path, 32)).toEqual(Buffer.from('0123456789abcdef'));
    expect((await fs.stat(path)).size).toBe(64);
  });
  it('closes a rejected oversized handle without reading payload bytes', async () => {
    const handle = await fs.open(path, 'r'); handles.push(handle); vi.mocked(fs.open).mockResolvedValueOnce(handle);
    const reads = vi.spyOn(handle, 'read'); const close = vi.spyOn(handle, 'close');
    await expect(readBoundedWavBytes(path, 8)).rejects.toThrow('exceeds');
    expect(reads).not.toHaveBeenCalled(); expect(close).toHaveBeenCalledOnce();
  });
  it('completes short positional reads and closes after a read failure', async () => {
    const handle = await fs.open(path, 'r'); handles.push(handle); const read = handle.read.bind(handle);
    vi.mocked(fs.open).mockResolvedValueOnce(handle);
    const limitedRead = (buffer: Buffer, offset: number, length: number, position: number) => read(buffer, offset, Math.min(length, 3), position);
    const reads = vi.spyOn(handle, 'read').mockImplementation(limitedRead as typeof handle.read);
    expect(await readBoundedWavBytes(path, 32)).toEqual(Buffer.from('0123456789abcdef')); expect(reads).toHaveBeenCalledTimes(7);
    const failed = await fs.open(path, 'r'); handles.push(failed); vi.mocked(fs.open).mockResolvedValueOnce(failed);
    vi.spyOn(failed, 'read').mockRejectedValueOnce(new Error('Injected read failure.')); const close = vi.spyOn(failed, 'close');
    await expect(readBoundedWavBytes(path, 32)).rejects.toThrow('Injected read failure'); expect(close).toHaveBeenCalledOnce();
  });
});
