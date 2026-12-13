import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createProject, entityBase, type MediaAsset } from '@aimuse/core';
import { readRenderWav } from '../../src/main/render-wav-source';
import * as Wav from '../../src/main/wav';
import * as Inspection from '../../src/main/wav-inspection';

describe('verified WAV render header admission before PCM allocation', () => {
  let root: string; let sequence = 0;
  beforeAll(async () => { root = process.env.AIMUSE_RENDER_HEADER_EVIDENCE_DIR ?? await mkdtemp(join(tmpdir(), 'aimuse-render-header-')); await mkdir(root, { recursive: true }); });
  afterEach(() => vi.restoreAllMocks());

  async function fixture(channels: number, sampleRate: number) {
    const directory = await mkdtemp(join(root, `source-${sequence++}-`)); const source = join(directory, 'Render source.wav');
    const samples = Array.from({ length: channels }, (_, channel) => Float32Array.from([0, 0.25, -0.5, (channel + 1) / 16])); const bytes = Wav.encodeFloat32Wav(samples, sampleRate, false); await writeFile(source, bytes);
    const project = createProject('song'); const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Render source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'managed-cache', externalPath: source, sampleRate, channels, durationSamples: 4, source: 'render' }; project.assets[asset.id] = asset;
    return { source, bytes, samples, project, asset };
  }

  const unsupported = [{ channels: 3, sampleRate: 48000 }, { channels: 12, sampleRate: 48000 }, { channels: 1, sampleRate: 7999 }, { channels: 2, sampleRate: 192001 }];
  it.each(unsupported)('rejects actual $channels-channel / $sampleRate-Hz headers without invoking the PCM decoder, despite permissive catalogue metadata', async ({ channels, sampleRate }) => {
    const h = await fixture(channels, sampleRate); h.asset.channels = 2; h.asset.sampleRate = 48000; const decode = vi.spyOn(Wav, 'decodeWav');
    await expect(readRenderWav(h.project, h.asset)).rejects.toThrow('Render source.wav: rendering supports mono/stereo WAV at 8–192 kHz.'); expect(decode).not.toHaveBeenCalled(); expect(h.project.assets[h.asset.id]).toBe(h.asset);
  });

  const supported = [1, 2].flatMap(channels => [8000, 48000, 192000].map(sampleRate => ({ channels, sampleRate })));
  it.each(supported)('preserves real decoded $channels-channel / $sampleRate-Hz samples at inclusive format boundaries', async ({ channels, sampleRate }) => {
    const h = await fixture(channels, sampleRate); const original = structuredClone(h.project); const decode = vi.spyOn(Wav, 'decodeWav'); const result = await readRenderWav(h.project, h.asset);
    expect(result).toEqual({ sampleRate, channels, frames: 4, data: h.samples }); expect(decode).toHaveBeenCalledOnce(); expect(h.project).toEqual(original);
  });

  it('admits a supported actual header despite stale catalogue channel/rate values and uppercase digest spelling', async () => {
    const h = await fixture(1, 48000); h.asset.channels = 12; h.asset.sampleRate = 7999; h.asset.sha256 = h.asset.sha256.toUpperCase(); const original = structuredClone(h.project); const result = await readRenderWav(h.project, h.asset);
    expect(result).toEqual({ sampleRate: 48000, channels: 1, frames: 4, data: h.samples }); expect(h.project).toEqual(original);
  });

  it.each(['changed bytes', 'changed length'] as const)('refuses $fault before inspecting a header or decoding PCM', async fault => {
    const h = await fixture(1, 48000); const changed = fault === 'changed length' ? Buffer.concat([h.bytes, Buffer.from([0])]) : Buffer.from(h.bytes); if (fault === 'changed bytes') changed.writeFloatLE(0.5, 58); await writeFile(h.source, changed); const inspect = vi.spyOn(Inspection, 'inspectWav'); const decode = vi.spyOn(Wav, 'decodeWav'); const original = structuredClone(h.project);
    await expect(readRenderWav(h.project, h.asset)).rejects.toThrow('Render source.wav: WAV source no longer matches its recorded asset identity. Reimport the file before rendering.'); expect(inspect).not.toHaveBeenCalled(); expect(decode).not.toHaveBeenCalled(); expect(h.project).toEqual(original);
  });

  it('preserves the source-named missing-path refusal without header or PCM work', async () => {
    const h = await fixture(1, 48000); delete h.asset.externalPath; const inspect = vi.spyOn(Inspection, 'inspectWav'); const decode = vi.spyOn(Wav, 'decodeWav');
    await expect(readRenderWav(h.project, h.asset)).rejects.toThrow('Render source.wav: source path is missing.'); expect(inspect).not.toHaveBeenCalled(); expect(decode).not.toHaveBeenCalled();
  });
});
