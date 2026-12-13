import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createProject, createTrack, entityBase, validateProject, type AIMuseProject, type MediaAsset } from '@aimuse/core';
import { MediaManager } from '../../src/main/media-manager';
import { ProjectService } from '../../src/main/project-service';
import type { AuthorityManager } from '../../src/main/authority-manager';
import * as Wav from '../../src/main/wav';
import { renderProjectToWav } from '../../src/main/project-renderer';
import { measureLoudness } from '../../src/main/loudness';
import { normalizeLoudness } from '../../src/main/loudness-normalization';

const ESTIMATOR_MODULE = '../../src/main/true-peak';

describe('explicit true-peak observation consumers', () => {
  let root: string; let sequence = 0;
  beforeAll(async () => { root = process.env.AIMUSE_TRUE_PEAK_CONSUMER_EVIDENCE_DIR ?? await mkdtemp(join(tmpdir(), 'aimuse-true-peak-consumers-')); await mkdir(root, { recursive: true }); });
  afterEach(() => vi.restoreAllMocks());

  async function fixture(channels: number, sampleRate: number) {
    const directory = await mkdtemp(join(root, `source-${sequence++}-`)); const source = join(directory, 'Analysis source.wav'); const managed = join(directory, 'managed');
    const data = Array.from({ length: channels }, (_, channel) => Float32Array.from({ length: 400 }, (_, n) => (channel % 2 ? -1 : 1) * (0.5 - 0.5 * Math.cos(2 * Math.PI * n / 399)) * Math.sin(Math.PI * n / 2 + Math.PI / 4))); const bytes = Wav.encodeFloat32Wav(data, sampleRate, false); await writeFile(source, bytes);
    const project = createProject('song'); const asset: MediaAsset = { ...entityBase('asset'), kind: 'audition', name: 'Analysis source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'managed-cache', externalPath: source, sampleRate, channels, durationSamples: 400, source: 'render' }; project.assets[asset.id] = asset; const parsed = validateProject(project);
    // Real service/reducer with inert graph/journal/trace dependencies; no native
    // engine instance, ProjectService.initialize or device starts.
    const audio = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); const journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) }; const trace = { append: vi.fn(async () => undefined) };
    const projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(directory, 'unused-checkpoints'), audio, journal, trace } as unknown as ConstructorParameters<typeof ProjectService>[0]);
    const state = projects as unknown as { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string }; state.projects.set(parsed.id, parsed); state.operationIds.set(parsed.id, new Map()); state.changes.set(parsed.id, []); state.activeProjectId = parsed.id; projects.registerAssetSource(asset.id, source);
    return { source, bytes, managed, projectId: parsed.id, asset: parsed.assets[asset.id], projects, audio, journal, trace, media: new MediaManager(managed, projects, {} as AuthorityManager) };
  }

  it('observes an intersample crest in explicit verified Media analysis without changing legacy values or source/project content', async () => {
    const h = await fixture(2, 48000); const before = h.projects.getProject(h.projectId)!; const decoded = Wav.decodeWav(h.bytes); const legacyLoudness = measureLoudness(decoded); const source = structuredClone(h.asset); const result = await h.media.analyze(h.projectId, h.asset.id);
    expect(result.analysis.truePeak?.amplitude).toBeGreaterThan(0.96); expect(result.analysis.truePeak).toMatchObject({ method: 'ITU-R BS.1770-5 Annex 2 example FIR 4x v1', inputSampleRate: 48000, oversampling: 4 }); expect(result.analysis.loudness).toEqual(legacyLoudness); expect(result.analysis.peakDbfs).toBeCloseTo(20 * Math.log10(legacyLoudness.samplePeak), 12); expect(result.analysis.rmsDbfs).toBeCloseTo(20 * Math.log10(Math.sqrt(decoded.data.reduce((sum, channel) => sum + channel.reduce((n, x) => n + x * x, 0), 0) / 800)), 12);
    const current = h.projects.getProject(h.projectId)!; expect(current.assets[h.asset.id]).toEqual(source); expect(current.clips).toEqual(before.clips); expect(current.tracks).toEqual(before.tracks); expect(h.journal.appendTransaction).toHaveBeenCalledOnce(); const retained = JSON.parse((await readFile(h.projects.getAssetSource(h.projectId, result.analysisAssetId)!)).toString()); expect(retained.truePeak).toEqual(result.analysis.truePeak); expect(await readFile(h.source)).toEqual(h.bytes);
  });
  it.each([8000, 384000])('retains real Media input at %i Hz and the explicit fixed-factor metadata', async sampleRate => { const h = await fixture(1, sampleRate); const result = await h.media.analyze(h.projectId, h.asset.id); expect(result.analysis.truePeak).toMatchObject({ inputSampleRate: sampleRate, oversampling: 4 }); expect(result.analysis.sampleRate).toBe(sampleRate); expect(result.analysis.truePeak?.amplitude).toBeGreaterThan(0.96); });
  function audioProject(h: Awaited<ReturnType<typeof fixture>>) {
    const project = h.projects.getProject(h.projectId)!; const masterId = project.trackOrder.at(-1)!; const track = createTrack('audio', 'Crest source', '#abc'); track.routing.outputTrackId = masterId; project.tracks[track.id] = track; project.trackOrder.splice(project.trackOrder.length - 1, 0, track.id);
    const clip = { ...entityBase('clip'), kind: 'audio' as const, trackId: track.id, assetId: h.asset.id, name: 'Crest', color: '#abc', startTick: 0, durationTicks: 16, sourceStartSample: 0, sourceDurationSamples: 400, muted: false, gainDb: 0, loopEnabled: false, fadeIn: { durationTicks: 0, curve: 'linear' as const }, fadeOut: { durationTicks: 0, curve: 'linear' as const }, reverse: false, transposeSemitones: 0, stretchMode: 'repitch' as const, warpMarkers: [] }; project.clips[clip.id] = clip; track.clipIds.push(clip.id); return validateProject(project);
  }
  it('observes an intersample crest in rendered master mix analysis without destination or project mutation', async () => {
    const h = await fixture(1, 48000); const project = audioProject(h); const before = structuredClone(project); const destination = join(h.managed, 'must-not-exist.wav'); const result = await renderProjectToWav({ project, destination, endTick: 16, analysisOnly: true }); expect(result.analysis?.master.truePeak?.amplitude).toBeGreaterThan(0.96); expect(result.analysis?.master.samplePeak).toBeLessThan(0.71); expect(result.analysis?.master.truePeak).toMatchObject({ inputSampleRate: 48000, oversampling: 4 }); expect(result.analysis).toMatchObject({ projectId: project.id, revision: project.revision, startTick: 0, endTick: 16, durationSamples: 400 }); expect(project).toEqual(before); await expect(access(destination)).rejects.toMatchObject({ code: 'ENOENT' }); expect(await readFile(h.source)).toEqual(h.bytes);
  });
  it('uses only the selected cropped mix PCM and performs no estimator work in ordinary render output', async () => {
    const h = await fixture(1, 48000); const project = audioProject(h); const estimator = await import(ESTIMATOR_MODULE) as typeof import('../../src/main/true-peak'); const estimate = vi.spyOn(estimator, 'estimateTruePeak'); const destination = join(h.managed, 'selected-output.wav'); const result = await renderProjectToWav({ project, destination, startTick: 4, endTick: 8, analysisOnly: true }); expect(estimate).toHaveBeenCalledOnce(); expect(estimate.mock.calls[0][0].frames).toBe(100); const selected = structuredClone(estimate.mock.calls[0][0]); estimate.mockClear(); await renderProjectToWav({ project, destination, startTick: 4, endTick: 8 }); expect(estimate).not.toHaveBeenCalled(); const output = Wav.decodeWav(await readFile(destination)); expect(output.data).toEqual(selected.data); expect(result.analysis?.master.truePeak).toEqual(estimator.estimateTruePeak(output)); expect(result.durationSamples).toBe(100); expect(await readFile(h.source)).toEqual(h.bytes);
  });
  it('keeps the generic loudness/normalization path free of estimator work and additive fields', async () => {
    const estimator = await import(ESTIMATOR_MODULE) as typeof import('../../src/main/true-peak'); const estimate = vi.spyOn(estimator, 'estimateTruePeak'); const decoded = { channels: 2, sampleRate: 48000, frames: 16, data: [new Float32Array(16), new Float32Array(16)] }; const expected = measureLoudness(decoded); const result = normalizeLoudness(decoded, -14); expect(estimate).not.toHaveBeenCalled(); expect(result.loudness.input).toEqual(expected); expect(result.loudness.appliedGainDb).toBe(0); expect(Wav.decodeWav(result.wav).data).toEqual(decoded.data); expect(Object.hasOwn(result.loudness.output, 'truePeak')).toBe(false);
  });
  it('retains existing non-finite Media refusal before any derived file/project effects', async () => {
    const h = await fixture(1, 48000); const before = h.projects.getProject(h.projectId)!; vi.spyOn(Wav, 'decodeWav').mockReturnValue({ channels: 1, sampleRate: 48000, frames: 2, data: [Float32Array.of(0.25, NaN)] }); await expect(h.media.analyze(h.projectId, h.asset.id)).rejects.toThrow(/non-finite PCM/i); expect(h.projects.getProject(h.projectId)).toEqual(before); expect(h.journal.appendTransaction).not.toHaveBeenCalled(); await expect(access(h.managed)).rejects.toMatchObject({ code: 'ENOENT' }); expect(await readFile(h.source)).toEqual(h.bytes);
  });
});
