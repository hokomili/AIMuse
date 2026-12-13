import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createProject, entityBase, validateProject, type AIMuseProject, type MediaAsset } from '@aimuse/core';
import { MediaManager } from '../../src/main/media-manager';
import { ProjectService } from '../../src/main/project-service';
import type { AuthorityManager } from '../../src/main/authority-manager';
import * as Wav from '../../src/main/wav';
import * as Inspection from '../../src/main/wav-inspection';

describe('verified WAV analysis format admission before PCM allocation', () => {
  let root: string; let sequence = 0;
  beforeAll(async () => { root = process.env.AIMUSE_ANALYSIS_HEADER_EVIDENCE_DIR ?? await mkdtemp(join(tmpdir(), 'aimuse-analysis-header-')); await mkdir(root, { recursive: true }); });
  afterEach(() => vi.restoreAllMocks());

  async function fixture(channels: number, sampleRate: number) {
    const directory = await mkdtemp(join(root, `source-${sequence++}-`)); const source = join(directory, 'Analysis source.wav'); const managed = join(directory, 'managed');
    const data = Array.from({ length: channels }, (_, channel) => new Float32Array(16).fill(channel % 2 ? -0.25 : 0.25)); const bytes = Wav.encodeFloat32Wav(data, sampleRate, false); await writeFile(source, bytes);
    const project = createProject('song'); const asset: MediaAsset = { ...entityBase('asset'), kind: 'audition', name: 'Analysis source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'managed-cache', externalPath: source, sampleRate, channels, durationSamples: 16, source: 'render' }; project.assets[asset.id] = asset; const parsed = validateProject(project);
    // Real service/reducer with inert graph/journal/trace dependencies; no native
    // engine instance, ProjectService.initialize or device starts.
    const audio = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); const journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) }; const trace = { append: vi.fn(async () => undefined) };
    const projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(directory, 'unused-checkpoints'), audio, journal, trace } as unknown as ConstructorParameters<typeof ProjectService>[0]);
    const state = projects as unknown as { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string }; state.projects.set(parsed.id, parsed); state.operationIds.set(parsed.id, new Map()); state.changes.set(parsed.id, []); state.activeProjectId = parsed.id; projects.registerAssetSource(asset.id, source);
    return { source, bytes, managed, projectId: parsed.id, asset: parsed.assets[asset.id], projects, audio, journal, trace, media: new MediaManager(managed, projects, {} as AuthorityManager) };
  }

  const unsupported = [{ channels: 3, sampleRate: 48000, message: 'Loudness measurement supports mono/stereo WAV only; multichannel audio requires an explicit channel layout.' }, { channels: 12, sampleRate: 48000, message: 'Loudness measurement supports mono/stereo WAV only; multichannel audio requires an explicit channel layout.' }, { channels: 1, sampleRate: 7999, message: 'Invalid PCM dimensions for loudness measurement.' }, { channels: 2, sampleRate: 384001, message: 'Invalid PCM dimensions for loudness measurement.' }];
  it.each(unsupported)('rejects actual $channels-channel / $sampleRate-Hz analysis input without decoding or cache/project effects', async ({ channels, sampleRate, message }) => {
    const h = await fixture(channels, sampleRate); h.asset.channels = 2; h.asset.sampleRate = 48000; const before = h.projects.getProject(h.projectId)!; const decode = vi.spyOn(Wav, 'decodeWav');
    await expect(h.media.analyze(h.projectId, h.asset.id)).rejects.toThrow(message); expect(decode).not.toHaveBeenCalled(); expect(h.projects.getProject(h.projectId)).toEqual(before); expect(h.audio.prepareProject).not.toHaveBeenCalled(); expect(h.journal.appendTransaction).not.toHaveBeenCalled(); expect(h.trace.append).not.toHaveBeenCalled(); await expect(access(h.managed)).rejects.toMatchObject({ code: 'ENOENT' }); expect(await readFile(h.source)).toEqual(h.bytes);
  });

  it.each([{ channels: 1, sampleRate: 8000 }, { channels: 2, sampleRate: 384000 }])('retains the separate inclusive $sampleRate-Hz analysis range and commits existing derived media for $channels channels', async ({ channels, sampleRate }) => {
    const h = await fixture(channels, sampleRate); const original = structuredClone(h.asset); const decode = vi.spyOn(Wav, 'decodeWav'); const result = await h.media.analyze(h.projectId, h.asset.id);
    expect(decode).toHaveBeenCalledOnce(); expect(result.analysis).toMatchObject({ assetId: h.asset.id, channels, sampleRate, durationSamples: 16 }); expect(result.analysis.peakDbfs).toBeCloseTo(20 * Math.log10(0.25), 10); const ids = [result.analysisAssetId, result.waveformAssetId, result.spectrogramAssetId]; const current = h.projects.getProject(h.projectId)!;
    expect(ids.every(id => current.assets[id].kind === 'analysis' && current.assets[id].createdBy === 'human-local')).toBe(true); expect(current.assets[h.asset.id]).toEqual(original); expect(current.clips).toEqual({}); expect(current.revision).toBe(1); expect(h.journal.appendTransaction).toHaveBeenCalledOnce(); for (const id of ids) expect((await readFile(h.projects.getAssetSource(h.projectId, id)!)).length).toBeGreaterThan(0); expect(await readFile(h.source)).toEqual(h.bytes);
  });

  it('retains verified-byte refusal before either header admission or PCM allocation', async () => {
    const h = await fixture(1, 48000); const changed = Buffer.from(h.bytes); changed.writeFloatLE(0.5, 58); await writeFile(h.source, changed); const inspect = vi.spyOn(Inspection, 'inspectWav'); const decode = vi.spyOn(Wav, 'decodeWav'); const before = h.projects.getProject(h.projectId)!;
    await expect(h.media.analyze(h.projectId, h.asset.id)).rejects.toThrow('WAV source no longer matches its recorded asset identity. Reimport the file before using it.'); expect(inspect).not.toHaveBeenCalled(); expect(decode).not.toHaveBeenCalled(); expect(h.projects.getProject(h.projectId)).toEqual(before); expect(h.journal.appendTransaction).not.toHaveBeenCalled(); await expect(access(h.managed)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
