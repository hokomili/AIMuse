import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, open, readFile, stat, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createProject, entityBase, validateProject, type AIMuseProject, type MediaAsset } from '@aimuse/core';
import { MediaManager } from '../../src/main/media-manager';
import { ProjectService } from '../../src/main/project-service';
import type { AuthorityManager } from '../../src/main/authority-manager';
import * as Wav from '../../src/main/wav';
import * as Inspection from '../../src/main/wav-inspection';
import * as ReadBytes from '../../src/main/read-wav-bytes';

describe('ordinary source waveform WAV capacity before decoding', () => {
  let root: string; let sequence = 0;
  const LIMIT = 268_435_456;
  beforeAll(async () => { root = process.env.AIMUSE_WAVEFORM_CAPACITY_EVIDENCE_DIR ?? await mkdtemp(join(tmpdir(), 'aimuse-waveform-capacity-')); await mkdir(root, { recursive: true }); });
  afterEach(() => vi.restoreAllMocks());
  async function fixture(channels = 1, sampleRate = 48000, frames = 16) {
    const directory = await mkdtemp(join(root, 'source-' + sequence++ + '-')), source = join(directory, 'source.wav'), managed = join(directory, 'managed');
    const data = Array.from({ length: channels }, (_, channel) => new Float32Array(frames).fill(channel % 2 ? -0.25 : 0.25)); const bytes = Wav.encodeFloat32Wav(data, sampleRate, false); await writeFile(source, bytes);
    const project = createProject('song'), asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Waveform source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked', externalPath: source, sampleRate, channels, durationSamples: frames }; project.assets[asset.id] = asset; const parsed = validateProject(project);
    const audio = Object.assign(new EventEmitter(), { snapshot: vi.fn(() => ({ playing: false, playheadTick: 0 })), start: vi.fn(async () => { throw new Error('Native start is outside this source fixture.'); }), prepareProject: vi.fn(async () => undefined), commitPreparedProject: vi.fn(async () => undefined), abortPreparedProject: vi.fn(async () => undefined) }); const journal = { appendTransaction: vi.fn(async () => undefined), appendSnapshot: vi.fn(async () => undefined) }, trace = { append: vi.fn(async () => undefined) };
    const projects = new ProjectService({ appVersion: 'fixture', checkpointRoot: join(directory, 'unused-checkpoints'), audio, journal, trace } as unknown as ConstructorParameters<typeof ProjectService>[0]);
    const state = projects as unknown as { projects: Map<string, AIMuseProject>; operationIds: Map<string, Map<string, number>>; changes: Map<string, unknown[]>; activeProjectId?: string }; state.projects.set(parsed.id, parsed); state.operationIds.set(parsed.id, new Map()); state.changes.set(parsed.id, []); state.activeProjectId = parsed.id; projects.registerAssetSource(asset.id, source);
    return { source, bytes, managed, projectId: parsed.id, asset: parsed.assets[asset.id], projects, audio, journal, trace, media: new MediaManager(managed, projects, {} as AuthorityManager) };
  }
  async function unchanged(h: Awaited<ReturnType<typeof fixture>>, before: AIMuseProject, bytes = h.bytes) {
    expect(h.projects.getProject(h.projectId)).toEqual(before); expect(h.audio.start).not.toHaveBeenCalled(); expect(h.audio.prepareProject).not.toHaveBeenCalled(); expect(h.journal.appendTransaction).not.toHaveBeenCalled(); expect(h.journal.appendSnapshot).not.toHaveBeenCalled(); expect(h.trace.append).not.toHaveBeenCalled(); await expect(access(h.managed)).rejects.toMatchObject({ code: 'ENOENT' }); expect(await readFile(h.source)).toEqual(bytes);
  }
  it.each([1, 2])('refuses oversized decoded %i-channel geometry before decoding and releases the read queue', async channels => {
    const h = await fixture(), before = structuredClone(h.projects.getProject(h.projectId)!), header = Inspection.inspectWav(h.bytes); const inspect = vi.spyOn(Inspection, 'inspectWav').mockReturnValue({ ...header, channels, frames: LIMIT / (channels * 4) + 1 }); const decode = vi.spyOn(Wav, 'decodeWav').mockReturnValue({ sampleRate: 48000, channels: 1, frames: 16, data: [new Float32Array(16).fill(0.25)] });
    const first = h.media.waveform(h.projectId, h.asset.id); expect(h.media.waveform(h.projectId, h.asset.id)).toBe(first); await expect(first).rejects.toThrow(/Waveform source\.wav: WAV decoded Float32 audio.*256 MiB.*smaller source file/i); expect(inspect).toHaveBeenCalledWith(h.bytes); expect(decode).not.toHaveBeenCalled(); await unchanged(h, before);
    inspect.mockRestore(); decode.mockRestore(); expect((await h.media.waveform(h.projectId, h.asset.id)).frames).toBe(16); await unchanged(h, before);
  });
  it.each([[1, -1], [1, 0], [2, -1], [2, 0]] as const)('admits the inclusive decoded ceiling for %i channels at offset %i without a large allocation', async (channels, offset) => {
    const h = await fixture(), before = structuredClone(h.projects.getProject(h.projectId)!), header = Inspection.inspectWav(h.bytes); vi.spyOn(Inspection, 'inspectWav').mockReturnValue({ ...header, channels, frames: LIMIT / (channels * 4) + offset }); const decode = vi.spyOn(Wav, 'decodeWav').mockReturnValue({ sampleRate: 48000, channels: 1, frames: 16, data: [new Float32Array(16).fill(0.25)] });
    const result = await h.media.waveform(h.projectId, h.asset.id); expect(decode).toHaveBeenCalledOnce(); expect(result.frames).toBe(16); expect(result.peaks).toEqual(new Array(16).fill(0.25)); await unchanged(h, before);
  });
  it.each([[3, 48000, 16], [1, 7999, 16], [2, 192001, 16], [1, 48000, 0]] as const)('refuses unsupported channels/rate/empty geometry %i/%i/%i before decoding', async (channels, sampleRate, frames) => {
    const h = await fixture(channels, sampleRate, frames), before = structuredClone(h.projects.getProject(h.projectId)!); const decode = vi.spyOn(Wav, 'decodeWav');
    await expect(h.media.waveform(h.projectId, h.asset.id)).rejects.toThrow('Waveforms require nonempty mono/stereo WAV at 8–192 kHz.'); expect(decode).not.toHaveBeenCalled(); await unchanged(h, before);
  });
  it('preserves the original file-byte ceiling before header or sample decoding without reading a sparse oversized payload', async () => {
    const h = await fixture(), before = structuredClone(h.projects.getProject(h.projectId)!); await truncate(h.source, LIMIT + 1); const inspect = vi.spyOn(Inspection, 'inspectWav'), decode = vi.spyOn(Wav, 'decodeWav');
    await expect(h.media.waveform(h.projectId, h.asset.id)).rejects.toThrow('256 MiB'); expect(inspect).not.toHaveBeenCalled(); expect(decode).not.toHaveBeenCalled(); expect((await stat(h.source)).size).toBe(LIMIT + 1); const handle = await open(h.source, 'r'); try { const prefix = Buffer.alloc(h.bytes.length); await handle.read(prefix, 0, prefix.length, 0); expect(prefix).toEqual(h.bytes); } finally { await handle.close(); }
    expect(h.projects.getProject(h.projectId)).toEqual(before); expect(h.audio.start).not.toHaveBeenCalled(); expect(h.audio.prepareProject).not.toHaveBeenCalled(); expect(h.journal.appendTransaction).not.toHaveBeenCalled(); await expect(access(h.managed)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('retains malformed-header refusal without project or output effects', async () => {
    const h = await fixture(), before = structuredClone(h.projects.getProject(h.projectId)!); const invalid = Buffer.from('invalid'); await writeFile(h.source, invalid); await expect(h.media.waveform(h.projectId, h.asset.id)).rejects.toThrow('RIFF'); await unchanged(h, before, invalid);
  });
  it('retains nonfinite sample refusal after admitted header geometry', async () => {
    const h = await fixture(), before = structuredClone(h.projects.getProject(h.projectId)!); const bytes = Wav.encodeFloat32Wav([Float32Array.of(Number.NaN)], 48000, false); await writeFile(h.source, bytes); await expect(h.media.waveform(h.projectId, h.asset.id)).rejects.toThrow('non-finite'); await unchanged(h, before, bytes);
  });
  it('refreshes changed linked bytes and trusts actual geometry while preserving recorded metadata', async () => {
    const h = await fixture(), first = await h.media.waveform(h.projectId, h.asset.id); h.asset.byteLength = LIMIT + 1; h.asset.channels = 2; h.asset.durationSamples = LIMIT; const before = structuredClone(h.projects.getProject(h.projectId)!); const bytes = Wav.encodeFloat32Wav([new Float32Array(32).fill(0.75)], 48000, false); await writeFile(h.source, bytes);
    const second = await h.media.waveform(h.projectId, h.asset.id); expect(first.frames).toBe(16); expect(second).toMatchObject({ frames: 32, channels: 1, assetSha256: h.asset.sha256 }); expect(second.peaks).toEqual(new Array(32).fill(0.75)); expect(second.sourceSha256).toBe(createHash('sha256').update(bytes).digest('hex')); expect(second.sourceSha256).not.toBe(first.sourceSha256); await unchanged(h, before, bytes);
  });
  it('retains opposite-polarity stereo peaks and the complete bounded response on real PCM', async () => {
    const h = await fixture(2, 192000, 2049), before = structuredClone(h.projects.getProject(h.projectId)!); const result = await h.media.waveform(h.projectId, h.asset.id); expect(result).toMatchObject({ frames: 2049, channels: 2, sampleRate: 192000, framesPerBin: 3, sourceSha256: h.asset.sha256 }); expect(result.peaks).toHaveLength(683); expect(result.peaks.every(value => value === 0.25)).toBe(true); await unchanged(h, before);
  });
  it('retains mime refusal before any source bytes or header work', async () => {
    const h = await fixture(); h.asset.mimeType = 'audio/flac'; const before = structuredClone(h.projects.getProject(h.projectId)!); const read = vi.spyOn(ReadBytes, 'readBoundedWavBytes'), inspect = vi.spyOn(Inspection, 'inspectWav'), decode = vi.spyOn(Wav, 'decodeWav'); await expect(h.media.waveform(h.projectId, h.asset.id)).rejects.toThrow('currently require PCM/float WAV'); expect(read).not.toHaveBeenCalled(); expect(inspect).not.toHaveBeenCalled(); expect(decode).not.toHaveBeenCalled(); await unchanged(h, before);
  });
  it('retains unavailable project/asset rejection and subsequent valid admission', async () => {
    const h = await fixture(), before = structuredClone(h.projects.getProject(h.projectId)!); await expect(h.media.waveform('missing-project', h.asset.id)).rejects.toThrow('does not exist'); await expect(h.media.waveform(h.projectId, 'missing-asset')).rejects.toThrow('does not exist'); expect((await h.media.waveform(h.projectId, h.asset.id)).frames).toBe(16); await unchanged(h, before);
  });
  it('retains same-source promise deduplication queue bounds and recovery without durable effects', async () => {
    const h = await fixture(), before = structuredClone(h.projects.getProject(h.projectId)!), first = h.media.waveform(h.projectId, h.asset.id); const requests = [first]; for (let index = 1; index < 32; index++) requests.push(h.media.waveform(h.projectId, 'missing-' + index)); const settled = Promise.allSettled(requests); expect(h.media.waveform(h.projectId, h.asset.id)).toBe(first); await expect(h.media.waveform(h.projectId, 'overflow')).rejects.toThrow('queue is full'); expect((await settled).filter(result => result.status === 'fulfilled')).toHaveLength(1); expect((await h.media.waveform(h.projectId, h.asset.id)).frames).toBe(16); await unchanged(h, before);
  });
});
