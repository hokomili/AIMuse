import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Midi } from '@tonejs/midi';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { RecoveryJournal } from '../../src/main/journal';
import { MediaManager, type MediaImportFileEffect } from '../../src/main/media-manager';
import { MAX_MIDI_IMPORT_BYTES } from '../../src/main/midi-import';
import { ProjectService } from '../../src/main/project-service';
import { bundledSoundFontPath, MAX_SOUNDFONT_BYTES } from '../../src/main/soundfont-bank';
import { TransactionTraceStore } from '../../src/main/trace-store';

vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof fs>();
  return { ...actual, open: vi.fn(actual.open) };
});
const originalFs = await vi.importActual<typeof fs>('node:fs/promises');
const formats = [{ kind: 'MIDI', extension: 'mid', limit: MAX_MIDI_IMPORT_BYTES }, { kind: 'SoundFont', extension: 'sf2', limit: MAX_SOUNDFONT_BYTES }] as const;

describe('bounded binary import decoder admission', () => {
  let root: string; let audio: AudioEngineController; let projects: ProjectService;
  const handles: Awaited<ReturnType<typeof fs.open>>[] = [];
  beforeEach(async () => {
    vi.mocked(fs.open).mockImplementation(originalFs.open); root = await fs.mkdtemp(join(tmpdir(), 'aimuse-binary-import-')); audio = new AudioEngineController();
    projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio }); await projects.initialize();
  });
  afterEach(async () => { vi.restoreAllMocks(); vi.mocked(fs.open).mockReset(); for (const handle of handles.splice(0)) await handle.close().catch(() => undefined); await audio.stop(); await fs.rm(root, { recursive: true, force: true }); });
  async function input(format: typeof formats[number]) {
    const midi = new Midi(); midi.addTrack().addNote({ midi: 60, ticks: 0, durationTicks: 240 });
    const bytes = format.kind === 'MIDI' ? Buffer.from(midi.toArray()) : await fs.readFile(bundledSoundFontPath());
    const source = join(root, `source.${format.extension}`); await fs.writeFile(source, bytes); const hash = createHash('sha256').update(bytes).digest('hex'); return { source, bytes, cache: join(root, 'managed', 'media', hash) };
  }

  for (const format of formats) {
    it.each(['oversized', 'recorded length', 'truncated', 'grown', 'read failure', 'nonregular'] as const)(`rejects ${format.kind} %s decoder input before project submission and retains promoted cache`, async mode => {
      const { source, bytes, cache } = await input(format); const before = projects.getActiveProject()!; const apply = vi.spyOn(projects, 'apply'); const effects: MediaImportFileEffect[] = []; let reads: ReturnType<typeof vi.spyOn> | undefined; let close: ReturnType<typeof vi.spyOn> | undefined;
      vi.mocked(fs.open).mockImplementation(async (...args) => {
        const handle = await originalFs.open(...args); if (args[0] !== cache) return handle; handles.push(handle); const stat = handle.stat.bind(handle); reads = vi.spyOn(handle, 'read'); close = vi.spyOn(handle, 'close');
        if (mode === 'read failure') reads.mockRejectedValueOnce(new Error('Injected binary import read failure.'));
        else vi.spyOn(handle, 'stat').mockImplementationOnce(async () => { const info = await stat(); if (mode === 'nonregular') Object.defineProperty(info, 'isFile', { value: () => false }); else if (mode === 'oversized' || mode === 'recorded length') Object.defineProperty(info, 'size', { value: mode === 'oversized' ? format.limit + 1 : bytes.length + 1 }); else await fs.truncate(cache, mode === 'truncated' ? bytes.length - 1 : bytes.length + 1); return info; });
        return handle;
      });
      const result = await new MediaManager(join(root, 'managed'), projects, new AuthorityManager()).importPaths(before.id, [source], undefined, false, effect => effects.push(effect));
      const expected = mode === 'oversized' ? `${format.limit / (1024 * 1024)} MiB limit` : mode === 'recorded length' ? 'recorded asset identity' : mode === 'read failure' ? 'Injected binary import read failure' : mode === 'nonregular' ? 'regular file' : 'size changed while reading';
      expect(result.imported).toHaveLength(0); expect(result.warnings.join(' ')).toContain(expected); expect(close).toBeDefined(); expect(close).toHaveBeenCalledOnce(); if (mode === 'oversized' || mode === 'recorded length' || mode === 'nonregular') expect(reads).not.toHaveBeenCalled();
      expect(apply).not.toHaveBeenCalled(); expect(projects.getActiveProject()).toEqual(before); expect(effects.at(-1)).toMatchObject({ outcome: 'warning', cache: 'retained', projectTransaction: 'unchanged', assetSource: 'unchanged' }); expect(await fs.readdir(join(root, 'managed', 'media'))).toEqual([createHash('sha256').update(bytes).digest('hex')]);
      if (mode !== 'truncated' && mode !== 'grown') expect((await fs.readFile(cache)).equals(bytes)).toBe(true);
    });

    it(`rejects ${format.kind} growth reported by hashing before copying or decoder allocation`, async () => {
      const before = projects.getActiveProject()!; const copyToCache = vi.fn(); const readSource = vi.fn(); const effects: MediaImportFileEffect[] = [];
      const media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager(), { importRuntime: { statSource: async () => ({ isFile: () => true, size: 12 }), hashSource: async () => ({ sha256: 'a'.repeat(64), byteLength: format.limit + 1 }), copyToCache, readSource } });
      const result = await media.importPaths(before.id, [join(root, `growing.${format.extension}`)], undefined, false, effect => effects.push(effect));
      expect(result.imported).toHaveLength(0); expect(result.warnings.join(' ')).toContain(`${format.limit / (1024 * 1024)} MiB`); expect(copyToCache).not.toHaveBeenCalled(); expect(readSource).not.toHaveBeenCalled(); expect(projects.getActiveProject()).toEqual(before); expect(effects.at(-1)).toMatchObject({ outcome: 'warning', sourceRead: 'completed', cache: 'unchanged', projectTransaction: 'unchanged', assetSource: 'unchanged' }); expect(await fs.readdir(join(root, 'managed', 'media'))).toEqual([]);
    });
  }

  it('continues the same batch after a rejected decoder read and commits the next valid MIDI file', async () => {
    const broken = await input(formats[1]); const good = await input(formats[0]); const before = projects.getActiveProject()!; const effects: MediaImportFileEffect[] = [];
    vi.mocked(fs.open).mockImplementation(async (...args) => { const handle = await originalFs.open(...args); if (args[0] === broken.cache) { handles.push(handle); const stat = handle.stat.bind(handle); vi.spyOn(handle, 'stat').mockImplementationOnce(async () => { const info = await stat(); Object.defineProperty(info, 'size', { value: MAX_SOUNDFONT_BYTES + 1 }); return info; }); } return handle; });
    const result = await new MediaManager(join(root, 'managed'), projects, new AuthorityManager()).importPaths(before.id, [broken.source, good.source], undefined, false, effect => effects.push(effect));
    expect(result.warnings).toHaveLength(1); expect(result.warnings[0]).toContain('256 MiB limit'); expect(result.imported).toHaveLength(1); expect(result.imported[0].asset).toMatchObject({ kind: 'midi', sha256: createHash('sha256').update(good.bytes).digest('hex') }); expect(projects.getActiveProject()!.revision).toBe(before.revision + 1); expect(effects.findLast(effect => effect.index === 0)).toMatchObject({ outcome: 'warning', cache: 'retained', projectTransaction: 'unchanged', assetSource: 'unchanged' }); expect(effects.at(-1)).toMatchObject({ outcome: 'imported', cache: 'retained', projectTransaction: 'committed', assetSource: 'registered' }); expect((await fs.readFile(broken.cache)).equals(broken.bytes)).toBe(true);
  });
});
