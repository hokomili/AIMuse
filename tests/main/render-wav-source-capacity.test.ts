import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject, entityBase, type MediaAsset } from '@aimuse/core';
import { readRenderWav } from '../../src/main/render-wav-source';
import * as Wav from '../../src/main/wav';
import * as Inspection from '../../src/main/wav-inspection';
import * as Bytes from '../../src/main/read-wav-bytes';

vi.mock('node:fs/promises', async importOriginal => { const actual = await importOriginal<typeof fs>(); return { ...actual, open: vi.fn(actual.open) }; });
const originalFs = await vi.importActual<typeof fs>('node:fs/promises');
const LIMIT = 268_435_456;
describe('verified WAV render source capacity', () => {
  let root: string;
  const handles: Awaited<ReturnType<typeof fs.open>>[] = [];
  beforeAll(async () => { root = process.env.AIMUSE_RENDER_CAPACITY_EVIDENCE_DIR ?? await fs.mkdtemp(join(tmpdir(), 'aimuse-render-capacity-')); await fs.mkdir(root, { recursive: true }); });
  beforeEach(() => { vi.mocked(fs.open).mockImplementation(originalFs.open); });
  afterEach(async () => { vi.restoreAllMocks(); vi.mocked(fs.open).mockReset(); for (const handle of handles.splice(0)) await handle.close().catch(() => undefined); });
  async function fixture() {
    const directory = await fs.mkdtemp(join(root, 'source-')); const source = join(directory, 'Render source.wav'); const samples = [Float32Array.from([0, 0.25, -0.5, 1.25])]; const bytes = Wav.encodeFloat32Wav(samples, 48000, false); await fs.writeFile(source, bytes);
    const project = createProject('song'); const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Render source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'managed-cache', externalPath: source, sampleRate: 48000, channels: 1, durationSamples: 4, source: 'render' }; project.assets[asset.id] = asset;
    return { source, bytes, samples, project, asset };
  }
  it.each([undefined, LIMIT * 2])('uses the fixed file ceiling for original override %s', async override => {
    const h = await fixture(); const read = vi.spyOn(Bytes, 'readBoundedWavBytes'); expect((await readRenderWav(h.project, h.asset, override)).data).toEqual(h.samples); expect(read.mock.calls[0][1]).toBe(LIMIT);
  });
  it.each([undefined, LIMIT * 2])('refuses actual stat size above the ceiling before source allocation for override %s', async override => {
    const h = await fixture(); const handle = await fs.open(h.source, 'r'); handles.push(handle); const info = await handle.stat(); const virtual = Object.assign(Object.create(Object.getPrototypeOf(info)), info, { size: LIMIT + 1 }); vi.spyOn(handle, 'stat').mockResolvedValueOnce(virtual); vi.mocked(fs.open).mockResolvedValueOnce(handle); h.asset.byteLength = LIMIT + 1;
    const reads = vi.spyOn(handle, 'read'), close = vi.spyOn(handle, 'close'); const originalAlloc = Buffer.alloc; const alloc = vi.spyOn(Buffer, 'alloc').mockImplementation((size, fill, encoding) => { if (size > 4096) throw new Error('Capacity fixture prevented a large allocation.'); return originalAlloc(size, fill, encoding); }); const decode = vi.spyOn(Wav, 'decodeWav');
    await expect(readRenderWav(h.project, h.asset, override)).rejects.toThrow(/Render source\.wav: WAV file bytes.*256 MiB.*smaller source file/i); expect(reads).not.toHaveBeenCalled(); expect(close).toHaveBeenCalledOnce(); expect(alloc).not.toHaveBeenCalled(); expect(decode).not.toHaveBeenCalled(); expect(await fs.readFile(h.source)).toEqual(h.bytes);
  });
  it('admits the exact file boundary to the allocator probe without making a giant buffer', async () => {
    const h = await fixture(); const handle = await fs.open(h.source, 'r'); handles.push(handle); const info = await handle.stat(); vi.spyOn(handle, 'stat').mockResolvedValueOnce(Object.assign(Object.create(Object.getPrototypeOf(info)), info, { size: LIMIT })); vi.mocked(fs.open).mockResolvedValueOnce(handle); h.asset.byteLength = LIMIT;
    const originalAlloc = Buffer.alloc; const alloc = vi.spyOn(Buffer, 'alloc').mockImplementation((size, fill, encoding) => { if (size > 4096) throw new Error('Exact-boundary allocator probe.'); return originalAlloc(size, fill, encoding); });
    await expect(readRenderWav(h.project, h.asset)).rejects.toThrow('Render source.wav: Exact-boundary allocator probe.'); expect(alloc.mock.calls.some(([size]) => size === LIMIT)).toBe(true);
  });
  it('keeps a smaller caller cap and identifies file capacity before PCM work', async () => {
    const h = await fixture(); const alloc = vi.spyOn(Buffer, 'alloc'); const decode = vi.spyOn(Wav, 'decodeWav'); await expect(readRenderWav(h.project, h.asset, h.bytes.length - 1)).rejects.toThrow(/Render source\.wav: WAV file bytes.*limit.*smaller source file/i); expect(alloc).not.toHaveBeenCalled(); expect(decode).not.toHaveBeenCalled();
  });
  it('refuses malformed original overrides before opening the source', async () => {
    const h = await fixture(); vi.mocked(fs.open).mockClear(); for (const limit of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) await expect(readRenderWav(h.project, h.asset, limit)).rejects.toThrow(/Render source\.wav: WAV byte limit.*positive safe integer/i); expect(fs.open).not.toHaveBeenCalled();
  });
  it('does not lose recorded-length validation through the new default', async () => {
    const h = await fixture(); vi.mocked(fs.open).mockClear(); for (const length of [undefined, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) { h.asset.byteLength = length as number; await expect(readRenderWav(h.project, h.asset)).rejects.toThrow(/Render source\.wav: WAV recorded byte length.*nonnegative safe integer/i); } expect(fs.open).not.toHaveBeenCalled();
  });
  it.each([1, 2])('refuses oversized decoded %i-channel header geometry before the decoder despite tiny catalogue dimensions', async channels => {
    const h = await fixture(); const before = structuredClone(h.project); const header = Inspection.inspectWav(h.bytes); const inspect = vi.spyOn(Inspection, 'inspectWav').mockReturnValue({ ...header, channels, frames: LIMIT / (channels * 4) + 1 }); const decode = vi.spyOn(Wav, 'decodeWav').mockReturnValue({ sampleRate: 48000, channels: 1, frames: 4, data: h.samples });
    await expect(readRenderWav(h.project, h.asset)).rejects.toThrow(/Render source\.wav: WAV decoded Float32 audio.*256 MiB.*smaller source file/i); expect(inspect).toHaveBeenCalledWith(h.bytes); expect(decode).not.toHaveBeenCalled(); expect(h.project).toEqual(before); expect(await fs.readFile(h.source)).toEqual(h.bytes);
  });
  it('keeps render format admission before decoded capacity and hash refusal before both', async () => {
    const h = await fixture(); const header = Inspection.inspectWav(h.bytes); const inspect = vi.spyOn(Inspection, 'inspectWav').mockReturnValue({ ...header, channels: 3, frames: LIMIT }); const decode = vi.spyOn(Wav, 'decodeWav'); await expect(readRenderWav(h.project, h.asset)).rejects.toThrow('rendering supports mono/stereo WAV at 8–192 kHz.'); expect(decode).not.toHaveBeenCalled(); inspect.mockClear(); const changed = Buffer.from(h.bytes); changed.writeFloatLE(0.5, 58); await fs.writeFile(h.source, changed); await expect(readRenderWav(h.project, h.asset)).rejects.toThrow('recorded asset identity'); expect(inspect).not.toHaveBeenCalled(); expect(decode).not.toHaveBeenCalled();
  });
  it('keeps actual within-limit signed PCM16 samples with uppercase identity and stale catalogue geometry', async () => {
    const h = await fixture(); const values = [0, 8192, -16384, 32767]; const bytes = Buffer.alloc(44 + values.length * 2); bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(48000, 24); bytes.writeUInt32LE(96000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(values.length * 2, 40); values.forEach((value, i) => bytes.writeInt16LE(value, 44 + i * 2)); await fs.writeFile(h.source, bytes); Object.assign(h.asset, { byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex').toUpperCase(), channels: 2, sampleRate: 8000, durationSamples: 1 }); const before = structuredClone(h.project);
    const decoded = await readRenderWav(h.project, h.asset); expect(decoded).toEqual({ channels: 1, sampleRate: 48000, frames: 4, data: [Float32Array.from(values, x => x / 32768)] }); expect(h.project).toEqual(before); expect(await fs.readFile(h.source)).toEqual(bytes);
  });
});
