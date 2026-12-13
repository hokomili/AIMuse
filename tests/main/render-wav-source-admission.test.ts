import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject, entityBase, type MediaAsset } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { RecoveryJournal } from '../../src/main/journal';
import { MediaManager } from '../../src/main/media-manager';
import { ProjectService } from '../../src/main/project-service';
import { renderProjectToWav } from '../../src/main/project-renderer';
import { readRenderWav } from '../../src/main/render-wav-source';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';

vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof fs>();
  return { ...actual, open: vi.fn(actual.open) };
});
const originalFs = await vi.importActual<typeof fs>('node:fs/promises');

describe('WAV render source resolution and admission', () => {
  let root: string; let source: string; let bytes: Buffer; let project: ReturnType<typeof createProject>; let asset: MediaAsset;
  const handles: Awaited<ReturnType<typeof fs.open>>[] = [];
  beforeEach(async () => {
    vi.mocked(fs.open).mockImplementation(originalFs.open); root = await fs.mkdtemp(join(tmpdir(), 'aimuse-render-wav-admission-')); source = join(root, 'source.wav'); bytes = encodeFloat32Wav([new Float32Array(64).fill(0.25)], 48000); await fs.writeFile(source, bytes); project = createProject('song');
    asset = { ...entityBase('asset'), kind: 'audio', name: 'Source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked', externalPath: source, sampleRate: 48000, channels: 1, durationSamples: 64 };
  });
  afterEach(async () => { vi.restoreAllMocks(); vi.mocked(fs.open).mockReset(); for (const handle of handles.splice(0)) await handle.close().catch(() => undefined); await fs.rm(root, { recursive: true, force: true }); });

  it.each(['linked', 'managed-cache', 'embedded'] as const)('selects the %s descriptor source in a working project without substituting the other copy', async storage => {
    project.projectPath = join(root, 'Working.aimuse'); asset.storage = storage; asset.relativePath = join('assets', asset.sha256); const embedded = join(project.projectPath, asset.relativePath); await fs.mkdir(join(project.projectPath, 'assets'), { recursive: true }); const changed = encodeFloat32Wav([new Float32Array(64).fill(0.75)], 48000);
    await fs.writeFile(embedded, storage === 'embedded' ? bytes : changed); await fs.writeFile(source, storage === 'embedded' ? changed : bytes); const decoded = await readRenderWav(project, asset); expect(decoded.frames).toBe(64); expect(decoded.data[0].every(sample => sample === 0.25)).toBe(true);
  });

  it.each(['larger recorded length', 'smaller recorded length', 'truncated', 'grown', 'read failure', 'nonregular'] as const)('rejects %s default render input on the admitted handle before decoding', async mode => {
    const handle = await fs.open(source, 'r'); handles.push(handle); const stat = handle.stat.bind(handle); vi.mocked(fs.open).mockResolvedValueOnce(handle); const reads = vi.spyOn(handle, 'read'); const close = vi.spyOn(handle, 'close');
    if (mode === 'read failure') reads.mockRejectedValueOnce(new Error('Injected WAV render read failure.'));
    else vi.spyOn(handle, 'stat').mockImplementationOnce(async () => { const info = await stat(); if (mode === 'nonregular') Object.defineProperty(info, 'isFile', { value: () => false }); else if (mode === 'larger recorded length' || mode === 'smaller recorded length') Object.defineProperty(info, 'size', { value: mode === 'larger recorded length' ? bytes.length + 1 : bytes.length - 1 }); else await fs.truncate(source, mode === 'truncated' ? bytes.length - 1 : bytes.length + 1); return info; });
    const expected = mode.includes('recorded length') ? 'recorded asset identity' : mode === 'read failure' ? 'Injected WAV render read failure' : mode === 'nonregular' ? 'regular file' : 'size changed while reading'; const reading = readRenderWav(project, asset); await expect(reading).rejects.toThrow(expected); await expect(reading).rejects.toThrow('Source.wav:');
    // The name remains attached to actionable reader errors. Size admission and
    // regular-file rejection must precede payload allocation/reading.
    expect(close).toHaveBeenCalledOnce(); if (mode.includes('recorded length') || mode === 'nonregular') expect(reads).not.toHaveBeenCalled();
  });

  it('keeps reading the admitted render handle if its source path is replaced', async () => {
    const handle = await fs.open(source, 'r'); handles.push(handle); const stat = handle.stat.bind(handle); vi.mocked(fs.open).mockResolvedValueOnce(handle); const replacement = encodeFloat32Wav([new Float32Array(64).fill(0.75)], 48000); vi.spyOn(handle, 'stat').mockImplementationOnce(async () => { const info = await stat(); await fs.rename(source, join(root, 'admitted-original.wav')); await fs.writeFile(source, replacement); return info; });
    expect((await readRenderWav(project, asset)).data[0].every(sample => sample === 0.25)).toBe(true); expect(await fs.readFile(source)).toEqual(replacement);
  });

  it('renders newly imported managed WAV in an already-saved project before another Save', async () => {
    const audio = new AudioEngineController(); const projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio }); await projects.initialize(); const projectId = projects.getActiveProjectId()!;
    try {
      const saved = await projects.save(projectId, join(root, 'Saved.aimuse')); const media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager()); const imported = (await media.importPaths(projectId, [source])).imported[0]; const clip = await media.createAudioClip(projectId, imported.asset.id, undefined, 0); const current = projects.getProject(projectId)!; expect(current.projectPath).toBe(saved.projectPath); expect(current.assets[imported.asset.id].storage).toBe('managed-cache'); await expect(fs.access(join(saved.projectPath, 'assets', imported.asset.sha256))).rejects.toMatchObject({ code: 'ENOENT' }); const destination = join(root, 'after-import.wav'); await renderProjectToWav({ project: current, destination, endTick: clip.durationTicks }); const rendered = decodeWav(await fs.readFile(destination)); expect(rendered.frames).toBeGreaterThan(0); expect(rendered.data[0].some(sample => sample > 0.1)).toBe(true); expect(await fs.readFile(imported.managedPath)).toEqual(bytes); expect(projects.getProject(projectId)).toEqual(current);
    } finally { await audio.stop(); }
  });
});
