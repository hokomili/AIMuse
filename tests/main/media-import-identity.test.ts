import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Midi } from '@tonejs/midi';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { RecoveryJournal } from '../../src/main/journal';
import { MediaManager, type MediaImportFileEffect } from '../../src/main/media-manager';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { encodeFloat32Wav } from '../../src/main/wav';
import { MAX_MIDI_IMPORT_BYTES } from '../../src/main/midi-import';

describe('media import source identity', () => {
  let root: string; let audio: AudioEngineController; let projects: ProjectService;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'aimuse-import-identity-')); audio = new AudioEngineController(); await audio.start();
    projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize();
  });
  afterEach(async () => { await audio.stop(); await rm(root, { recursive: true, force: true }); });
  function midi(pitch: number) { const value = new Midi(); value.addTrack().addNote({ midi: pitch, ticks: 0, durationTicks: 240 }); return value.toArray(); }

  it('decodes the copied MIDI bytes when the external source changes after copying', async () => {
    const original = midi(60); const changed = midi(72); const source = join(root, 'changing.mid'); await writeFile(source, original);
    const manager = new MediaManager(join(root, 'managed'), projects, new AuthorityManager(), { importRuntime: { copyToCache: async (from, to) => { await copyFile(from, to); await writeFile(from, changed); } } });
    const result = await manager.importPaths(projects.getActiveProjectId()!, [source]); expect(result.warnings).toEqual([]);
    expect(await readFile(result.imported[0].managedPath)).toEqual(Buffer.from(original));
    const clip = Object.values(projects.getActiveProject()!.clips).find(clip => clip.kind === 'midi')!;
    expect(Object.values(clip.notes).map(note => note.pitch)).toEqual([60]);
  });

  it('rejects a changed copy without poisoning a previously admitted content-addressed cache file', async () => {
    const original = midi(60); const source = join(root, 'stable.mid'); await writeFile(source, original);
    const manager = new MediaManager(join(root, 'managed'), projects, new AuthorityManager());
    const admitted = await manager.importPaths(projects.getActiveProjectId()!, [source]); const before = projects.getActiveProject()!;
    const racing = new MediaManager(join(root, 'managed'), projects, new AuthorityManager(), { importRuntime: { copyToCache: async (_from, to) => { await writeFile(to, midi(72)); } } });
    const result = await racing.importPaths(before.id, [source]);
    expect(result.imported).toHaveLength(0); expect(result.warnings.join(' ')).toContain('changed while importing');
    expect(await readFile(admitted.imported[0].managedPath)).toEqual(Buffer.from(original));
    expect(projects.getActiveProject()).toEqual(before);
    expect(await readdir(join(root, 'managed', 'media'))).toEqual([admitted.imported[0].asset.sha256]);
  });

  it('reads audio metadata from the verified copy after the external WAV changes', async () => {
    const original = encodeFloat32Wav([new Float32Array(4410)], 44100); const source = join(root, 'changing.wav'); await writeFile(source, original);
    const manager = new MediaManager(join(root, 'managed'), projects, new AuthorityManager(), { importRuntime: { copyToCache: async (from, to) => { await copyFile(from, to); await writeFile(from, encodeFloat32Wav([new Float32Array(4800)], 48000)); } } });
    const result = await manager.importPaths(projects.getActiveProjectId()!, [source]);
    expect(result.warnings).toEqual([]); expect(result.imported[0].asset).toMatchObject({ sampleRate: 44100, durationSamples: 4410, channels: 1 });
  });

  it('rejects a decoded MIDI buffer that no longer matches the promoted cache identity', async () => {
    const source = join(root, 'buffer-race.mid'); await writeFile(source, midi(60)); const before = projects.getActiveProject()!;
    const manager = new MediaManager(join(root, 'managed'), projects, new AuthorityManager(), { importRuntime: { readSource: async () => Buffer.from(midi(72)) } });
    const result = await manager.importPaths(before.id, [source]); expect(result.imported).toHaveLength(0);
    expect(result.warnings.join(' ')).toContain('cache changed while importing'); expect(projects.getActiveProject()).toEqual(before);
  });

  it('rejects a truncated WAV before registration, retains its promoted cache and continues to a valid file', async () => {
    const valid = encodeFloat32Wav([new Float32Array(333)], 48000); const invalid = valid.subarray(0, valid.length - 1);
    const broken = join(root, 'broken.wav'); const good = join(root, 'good.wav'); await writeFile(broken, invalid); await writeFile(good, valid);
    const effects: MediaImportFileEffect[] = [];
    const manager = new MediaManager(join(root, 'managed'), projects, new AuthorityManager());
    const result = await manager.importPaths(projects.getActiveProjectId()!, [broken, good], undefined, false, effect => effects.push(effect));
    expect(result.imported).toHaveLength(1); expect(result.imported[0].asset).toMatchObject({ name: 'good.wav', sampleRate: 48000, durationSamples: 333, channels: 1 });
    expect(result.warnings).toHaveLength(1); expect(result.warnings[0]).toContain('broken.wav: Truncated WAV');
    expect(Object.values(projects.getActiveProject()!.assets).map(asset => asset.name)).toEqual(['good.wav']);
    expect(effects.findLast(effect => effect.index === 0)).toMatchObject({ outcome: 'warning', cache: 'retained', projectTransaction: 'unchanged', assetSource: 'unchanged' });
    const hash = createHash('sha256').update(invalid).digest('hex'); expect((await readFile(join(root, 'managed', 'media', hash))).equals(invalid)).toBe(true);
  });

  it('binds streamed WAV metadata to the actual cached bytes without reading the entire file into memory', async () => {
    const bytes = encodeFloat32Wav([new Float32Array(333)], 48000); const source = join(root, 'stream-race.wav'); await writeFile(source, bytes);
    const before = projects.getActiveProject()!; const readSource = vi.fn(); let streamedPath = '';
    const manager = new MediaManager(join(root, 'managed'), projects, new AuthorityManager(), { importRuntime: {
      readSource,
      streamSource: async function* (path) { streamedPath = path; const changed = await readFile(path); changed.writeFloatLE(0.5, 58); yield changed; },
    } });
    const result = await manager.importPaths(before.id, [source]);
    expect(result.imported).toHaveLength(0); expect(result.warnings.join(' ')).toContain('expected cache identity');
    expect(projects.getActiveProject()).toEqual(before); expect(readSource).not.toHaveBeenCalled();
    expect(streamedPath).toBe(join(root, 'managed', 'media', createHash('sha256').update(bytes).digest('hex')));
  });

  it('derives WAV duration from actual data frames rather than stale fact metadata', async () => {
    const bytes = encodeFloat32Wav([new Float32Array(333), new Float32Array(333)], 44100); bytes.writeUInt32LE(999999, 46);
    const source = join(root, 'stale-fact.wav'); await writeFile(source, bytes);
    const result = await new MediaManager(join(root, 'managed'), projects, new AuthorityManager()).importPaths(projects.getActiveProjectId()!, [source]);
    expect(result.warnings).toEqual([]); expect(result.imported[0].asset).toMatchObject({ channels: 2, sampleRate: 44100, durationSamples: 333 });
  });

  it('rejects oversized MIDI before source hashing or copying', async () => {
    const hashSource = vi.fn(); const copyToCache = vi.fn();
    const manager = new MediaManager(join(root, 'managed'), projects, new AuthorityManager(), { importRuntime: { statSource: async () => ({ isFile: () => true, size: MAX_MIDI_IMPORT_BYTES + 1 }), hashSource, copyToCache } });
    const result = await manager.importPaths(projects.getActiveProjectId()!, [join(root, 'oversized.mid')]);
    expect(result.imported).toHaveLength(0); expect(result.warnings.join(' ')).toContain('16 MiB'); expect(hashSource).not.toHaveBeenCalled(); expect(copyToCache).not.toHaveBeenCalled();
  });
});
