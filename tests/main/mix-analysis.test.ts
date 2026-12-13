import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { createProject, createTrack, entityBase, type AudioClip } from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { renderProjectToWav, type ProjectRenderResult } from '../../src/main/project-renderer';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { measureLoudness } from '../../src/main/loudness';

describe('revision-bound rendered mix measurements', () => {
  let root: string;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-mix-measurement-')); });
  afterEach(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });
  async function fixture() {
    const project = createProject('song'); const track = project.tracks[project.trackOrder[0]]; const master = Object.values(project.tracks).find(track => track.kind === 'master')!;
    const source = Float32Array.from({ length: 48000 }, (_, i) => 0.2 * Math.sin(2 * Math.PI * 1000 * i / 48000));
    const bytes = encodeFloat32Wav([source, Float32Array.from(source, value => -value / 2)], 48000);
    const path = join(root, 'input.wav'); await writeFile(path, bytes);
    const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Probe.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked' as const, externalPath: path };
    project.assets[asset.id] = asset;
    const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', name: 'Probe', trackId: track.id, color: track.color, startTick: 0, durationTicks: 1920, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, assetId: asset.id, sourceStartSample: 0, sourceDurationSamples: 48000, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] };
    project.clips[clip.id] = clip; track.clipIds.push(clip.id);
    return { project, track, master };
  }

  it('measures actual track/bus/master PCM without creating a file or mutating the source', async () => {
    const { project, track, master } = await fixture(); const bus = createTrack('aux', 'Bus', '#fff'); bus.gainDb = -6; project.tracks[bus.id] = bus; project.trackOrder.push(bus.id); track.routing.outputTrackId = bus.id; track.gainDb = -6; master.pan = 0.5;
    const before = structuredClone(project); const existingFiles = await readdir(root);
    const result = await renderProjectToWav({ project, destination: join(root, 'must-not-exist.wav'), endTick: 1920, analysisOnly: true });
    expect(project).toEqual(before); expect(await readdir(root)).toEqual(existingFiles);
    const analysis = result.analysis!;
    expect(analysis).toMatchObject({ projectId: project.id, revision: project.revision, startTick: 0, endTick: 1920, durationSamples: 48000 });
    expect(analysis.tracks[track.id].peakL).toBeCloseTo(0.2 * 10 ** (-6 / 20), 7);
    expect(analysis.tracks[track.id].peakR).toBeCloseTo(analysis.tracks[track.id].peakL / 2, 7);
    expect(analysis.tracks[track.id].rmsL).toBeCloseTo(analysis.tracks[track.id].peakL / Math.sqrt(2), 6);
    expect(analysis.tracks[bus.id].peakL).toBeCloseTo(analysis.tracks[track.id].peakL * 10 ** (-6 / 20), 7);
    const destination = join(root, 'reference.wav'); await renderProjectToWav({ project, destination, endTick: 1920 });
    const pcm = decodeWav(await readFile(destination)); const loudness = measureLoudness(pcm);
    expect(analysis.master.integratedLufs).toBe(loudness.integratedLufs); expect(analysis.master.samplePeak).toBe(loudness.samplePeak);
    expect(analysis.master.waveformPeaks).toHaveLength(160); expect(Math.max(...analysis.master.waveformPeaks)).toBe(analysis.master.samplePeak);
  });

  it('reports silence and unsupported processing honestly', async () => {
    const { project, track } = await fixture(); const audio = new AudioEngineController(); track.mute = true;
    const analysis = await audio.analyzeMix(project);
    expect(analysis.master.integratedLufs).toBeNull(); expect(analysis.master.samplePeak).toBe(0);
    expect(Object.values(analysis.tracks).every(level => Object.values(level).every(value => value === 0))).toBe(true);
    track.mute = false;
    const device = { ...entityBase('device'), trackId: track.id, name: 'Unsupported third-party processor', format: 'vst3' as const, pluginId: 'fixture-unsupported-vst3', bypassed: false, degraded: false, latencySamples: 0, parameters: {} };
    project.devices[device.id] = device; track.deviceIds.push(device.id);
    await expect(audio.analyzeMix(project)).rejects.toMatchObject({ code: 'unsupported-audio-render' });
    device.bypassed = true; expect((await audio.analyzeMix(project)).master.samplePeak).toBeGreaterThan(0);
    await audio.stop();
  });

  it('returns measurements and source identity failures through the real bundled render worker', async () => {
    const { project } = await fixture(); const path = join(root, 'worker.cjs');
    await build({ entryPoints: [resolve('src/main/playback-render-worker.ts')], outfile: path, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' });
    const audio = new AudioEngineController(undefined, 'test', join(root, 'cache'), path);
    try {
      const result = await audio.analyzeMix(project);
      expect(result.master.samplePeak).toBeCloseTo(0.2, 6); expect(result.projectId).toBe(project.id);
      const sourcePath = join(root, 'input.wav'); const bytes = await readFile(sourcePath);
      bytes.writeFloatLE(0.125, bytes.length - 4); await writeFile(sourcePath, bytes);
      await expect(audio.analyzeMix(project)).rejects.toThrow(/Probe\.wav:.*recorded asset identity.*Reimport/);
      expect(await readdir(root)).toEqual(['input.wav', 'worker.cjs']);
    } finally { await audio.stop(); }
  });

  it('limits concurrent work, snapshots the revision and settles measurement before shutdown', async () => {
    const { project } = await fixture(); const audio = new AudioEngineController();
    let finish!: (result: ProjectRenderResult) => void;
    const pending = new Promise<ProjectRenderResult>(resolve => { finish = resolve; });
    const render = vi.spyOn(audio, 'render').mockReturnValue(pending);
    const task = audio.analyzeMix(project); project.revision++;
    expect(render.mock.calls[0][0].revision).toBe(project.revision - 1);
    await expect(audio.analyzeMix(project)).rejects.toThrow('already running');
    let stopped = false; const stop = audio.stop().then(() => { stopped = true; });
    await Promise.resolve(); expect(stopped).toBe(false);
    await expect(audio.analyzeMix(project)).rejects.toThrow('stopping');
    const result = await renderProjectToWav({ project: render.mock.calls[0][0], destination: '', analysisOnly: true }); finish(result);
    expect((await task).revision).toBe(project.revision - 1); await stop; expect(stopped).toBe(true);
  });
});
