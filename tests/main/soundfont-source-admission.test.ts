import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, entityBase, type MediaAsset, type SoundFontInstrument } from '@aimuse/core';
import { DEFAULT_SOUNDFONT } from '../../src/common/soundfont-library';
import { bundledSoundFontPath, loadSoundFont, MAX_SOUNDFONT_BYTES } from '../../src/main/soundfont-bank';

vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof fs>();
  return { ...actual, open: vi.fn(actual.open) };
});
const originalFs = await vi.importActual<typeof fs>('node:fs/promises');

describe('SoundFont render source admission', () => {
  let root: string; let source: string; let bytes: Buffer; let project: ReturnType<typeof createProject>; let settings: SoundFontInstrument;
  const handles: Awaited<ReturnType<typeof fs.open>>[] = [];
  beforeEach(async () => {
    vi.mocked(fs.open).mockImplementation(originalFs.open); root = await fs.mkdtemp(join(tmpdir(), 'aimuse-soundfont-admission-')); source = join(root, 'source.sf2'); bytes = Buffer.alloc(16, 1); await fs.writeFile(source, bytes); project = createProject('song');
    const asset: MediaAsset = { ...entityBase('asset'), kind: 'soundfont', name: 'Source.sf2', mimeType: 'audio/sf2', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked', externalPath: source }; project.assets[asset.id] = asset; settings = { source: 'asset', assetId: asset.id, bank: 0, program: 0 };
  });
  afterEach(async () => { vi.restoreAllMocks(); vi.mocked(fs.open).mockReset(); for (const handle of handles.splice(0)) await handle.close().catch(() => undefined); await fs.rm(root, { recursive: true, force: true }); });

  it.each(['oversized', 'recorded length', 'truncated', 'grown', 'read failure', 'nonregular'] as const)('rejects %s bank input at the admitted handle before parsing', async mode => {
    const handle = await fs.open(source, 'r'); handles.push(handle); const stat = handle.stat.bind(handle); vi.mocked(fs.open).mockResolvedValueOnce(handle); const reads = vi.spyOn(handle, 'read'); const close = vi.spyOn(handle, 'close'); const before = structuredClone(project);
    if (mode === 'read failure') reads.mockRejectedValueOnce(new Error('Injected SoundFont read failure.'));
    else vi.spyOn(handle, 'stat').mockImplementationOnce(async () => { const info = await stat(); if (mode === 'nonregular') Object.defineProperty(info, 'isFile', { value: () => false }); else if (mode === 'oversized' || mode === 'recorded length') Object.defineProperty(info, 'size', { value: mode === 'oversized' ? MAX_SOUNDFONT_BYTES + 1 : bytes.length + 1 }); else await fs.truncate(source, mode === 'truncated' ? bytes.length - 1 : bytes.length + 1); return info; });
    const expected = mode === 'oversized' ? '256 MiB limit' : mode === 'recorded length' ? 'recorded asset identity' : mode === 'read failure' ? 'Injected SoundFont read failure' : mode === 'nonregular' ? 'regular file' : 'size changed while reading';
    await expect(loadSoundFont(project, settings)).rejects.toThrow(expected); expect(close).toHaveBeenCalledOnce(); if (mode === 'oversized' || mode === 'recorded length' || mode === 'nonregular') expect(reads).not.toHaveBeenCalled(); expect(project).toEqual(before);
  });

  it('admits the pinned bundled length before payload reads without changing the bundled source', async () => {
    const handle = await fs.open(bundledSoundFontPath(), 'r'); handles.push(handle); const stat = handle.stat.bind(handle); vi.mocked(fs.open).mockResolvedValueOnce(handle); vi.spyOn(handle, 'stat').mockImplementationOnce(async () => { const info = await stat(); Object.defineProperty(info, 'size', { value: info.size + 1 }); return info; }); const reads = vi.spyOn(handle, 'read'); const close = vi.spyOn(handle, 'close');
    const error = await loadSoundFont(project, DEFAULT_SOUNDFONT).then(() => undefined, error => String(error)); expect(error).toContain('recorded asset identity'); expect(reads).not.toHaveBeenCalled(); expect(close).toHaveBeenCalledOnce();
  });

  it('retains SHA-256 rejection for same-length changed bytes before parsing', async () => {
    await fs.writeFile(source, Buffer.alloc(bytes.length, 2)); await expect(loadSoundFont(project, settings)).rejects.toThrow('SoundFont content changed');
  });
});
