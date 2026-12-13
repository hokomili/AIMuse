import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { RecoveryJournal } from '../../src/main/journal';
import { MediaManager } from '../../src/main/media-manager';
import { ProjectService } from '../../src/main/project-service';
import { readRenderWav } from '../../src/main/render-wav-source';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { inspectVerifiedWavStream, inspectWav } from '../../src/main/wav-inspection';

interface Format { format?: 1 | 3; bits?: 16 | 24 | 32; validBits?: number; mask?: number; extra?: number }
const stereo = [[-1, -0.5, 0, 0.5, 0.75], [0.75, 0.5, 0, -0.5, -1]];
// Independent RIFF fixture: GUID fields Data1/Data2/Data3 use little endian.
function fixture(samples: number[][] = stereo, options: Format = {}) {
  const format = options.format ?? 1; const bits = options.bits ?? 32; const channels = samples.length;
  const fmt = Buffer.alloc(40 + (options.extra ?? 0)); const bytesPerSample = bits / 8;
  fmt.writeUInt16LE(0xfffe); fmt.writeUInt16LE(channels, 2); fmt.writeUInt32LE(48000, 4); fmt.writeUInt32LE(48000 * channels * bytesPerSample, 8); fmt.writeUInt16LE(channels * bytesPerSample, 12); fmt.writeUInt16LE(bits, 14);
  fmt.writeUInt16LE(fmt.length - 18, 16); fmt.writeUInt16LE(options.validBits ?? bits, 18); fmt.writeUInt32LE(options.mask ?? (channels === 1 ? 4 : 3), 20);
  Buffer.from(format === 1 ? '0100000000001000800000aa00389b71' : '0300000000001000800000aa00389b71', 'hex').copy(fmt, 24);
  const data = Buffer.alloc(samples[0].length * channels * bytesPerSample); let offset = 0;
  for (let frame = 0; frame < samples[0].length; frame += 1) for (const channel of samples) {
    if (format === 3) data.writeFloatLE(channel[frame], offset);
    else data.writeIntLE(channel[frame] * 2 ** (bits - 1), offset, bytesPerSample);
    offset += bytesPerSample;
  }
  const fact = Buffer.alloc(4); fact.writeUInt32LE(samples[0].length);
  const result = Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVE', 'ascii'), chunk('fmt ', fmt), ...(format === 3 ? [chunk('fact', fact)] : []), chunk('data', data)]); result.writeUInt32LE(result.length - 8, 4); return result;
}
function chunk(id: string, payload: Buffer) { const result = Buffer.alloc(8 + payload.length + payload.length % 2); result.write(id); result.writeUInt32LE(payload.length, 4); payload.copy(result, 8); return result; }
function identity(bytes: Buffer) { return { byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }; }
async function* pieces(bytes: Buffer, size: number) { for (let offset = 0; offset < bytes.length; offset += size) yield bytes.subarray(offset, offset + size); }

describe('bounded extensible WAV admission', () => {
  it('admits a standard extensible stereo PCM source without changing bytes', () => {
    const bytes = fixture(stereo, { validBits: 24 }); const before = Buffer.from(bytes);
    expect(inspectWav(bytes)).toEqual({ format: 1, channels: 2, sampleRate: 48000, bits: 32, validBits: 24, channelMask: 3, frames: 5, dataOffset: 68 });
    expect(decodeWav(bytes)).toEqual({ channels: 2, sampleRate: 48000, frames: 5, data: stereo.map(channel => Float32Array.from(channel)) }); expect(bytes).toEqual(before);
  });
  it.each([
    { format: 1, bits: 16, validBits: 16, mask: 4, channels: 1 },
    { format: 1, bits: 24, validBits: 24, mask: 3, channels: 2 },
    { format: 1, bits: 32, validBits: 32, mask: 3, channels: 2 },
    { format: 1, bits: 16, validBits: 12, mask: 3, channels: 2 },
    { format: 1, bits: 24, validBits: 20, mask: 4, channels: 1 },
    { format: 3, bits: 32, validBits: 32, mask: 4, channels: 1 },
    { format: 3, bits: 32, validBits: 32, mask: 3, channels: 2 },
    { format: 1, bits: 24, validBits: 24, mask: 0, channels: 1 },
    { format: 3, bits: 32, validBits: 32, mask: 0, channels: 2 },
  ] as const)('preserves $channels channels of format $format / $validBits-in-$bits sample precision and mask $mask', options => {
    const samples = stereo.slice(0, options.channels); const bytes = fixture(samples, options);
    expect(decodeWav(bytes).data).toEqual(samples.map(channel => Float32Array.from(channel))); expect(inspectWav(bytes)).toMatchObject({ format: options.format, bits: options.bits, validBits: options.validBits, channelMask: options.mask });
  });
  it('preserves unclamped finite float samples and negative zero', () => {
    const samples = [[-0, 1.25, -1.5, 0.25]]; const decoded = decodeWav(fixture(samples, { format: 3 }));
    expect(decoded.data[0]).toEqual(Float32Array.from(samples[0])); expect(Object.is(decoded.data[0][0], -0)).toBe(true);
  });
  it.each([1, 2, 7, 23, 4096])('admits %i-byte split prefixes and keeps loops/cues on the verified original bytes', async size => {
    const metadata = encodeFloat32Wav(stereo.map(channel => Float32Array.from(channel)), 48000, false, { startFrame: 1, endFrame: 4 }, [{ id: 0, frame: 2, label: 'Départ' }]);
    const bytes = Buffer.concat([fixture(stereo, { validBits: 24, extra: 3 }), metadata.subarray(58 + 5 * 2 * 4)]); bytes.writeUInt32LE(bytes.length - 8, 4); const before = Buffer.from(bytes);
    const result = await inspectVerifiedWavStream(pieces(bytes, size), identity(bytes));
    expect(result).toEqual(inspectWav(bytes)); expect(result).toMatchObject({ validBits: 24, channelMask: 3, sampleLoop: { startFrame: 1, endFrame: 4 }, sampleCues: [{ id: 0, frame: 2, label: 'Départ' }] }); expect(result).not.toHaveProperty('data'); expect(result).not.toHaveProperty('warnings'); expect(decodeWav(bytes).data).toEqual(stereo.map(channel => Float32Array.from(channel))); expect(bytes).toEqual(before);
  });
  it.each([
    ['short extension', (bytes: Buffer) => bytes.writeUInt16LE(21, 36)],
    ['overstated extension', (bytes: Buffer) => bytes.writeUInt16LE(65535, 36)],
    ['zero precision', (bytes: Buffer) => bytes.writeUInt16LE(0, 38)],
    ['excess precision', (bytes: Buffer) => bytes.writeUInt16LE(33, 38)],
    ['unsupported eight-bit container', (bytes: Buffer) => bytes.writeUInt16LE(8, 34)],
    ['unaligned container', (bytes: Buffer) => bytes.writeUInt16LE(20, 34)],
    ['foreign GUID tail', (bytes: Buffer) => { bytes[59] ^= 1; }],
    ['foreign GUID Data1', (bytes: Buffer) => bytes.writeUInt32LE(0x10001, 44)],
    ['compressed subformat', (bytes: Buffer) => bytes.writeUInt32LE(6, 44)],
    ['three-channel layout', (bytes: Buffer) => bytes.writeUInt16LE(3, 22)],
    ['front-left plus center stereo', (bytes: Buffer) => bytes.writeUInt32LE(5, 40)],
    ['incomplete stereo mask', (bytes: Buffer) => bytes.writeUInt32LE(1, 40)],
    ['reserved speaker bit', (bytes: Buffer) => bytes.writeUInt32LE(0x80000000, 40)],
  ])('rejects %s from synchronous and streamed structural admission', async (_name, change) => {
    const bytes = fixture(); (change as (value: Buffer) => void)(bytes);
    expect(() => inspectWav(bytes)).toThrow(/WAV/); expect(() => decodeWav(bytes)).toThrow(/WAV/); await expect(inspectVerifiedWavStream(pieces(bytes, 7), identity(bytes))).rejects.toThrow(/WAV/);
  });
  it('rejects truncated GUIDs, a legacy-sized extensible tag and noncenter mono', async () => {
    const full = fixture(); const truncated = Buffer.concat([full.subarray(0, 58), full.subarray(60)]); truncated.writeUInt32LE(truncated.length - 8, 4); truncated.writeUInt32LE(38, 16);
    const legacy = encodeFloat32Wav([Float32Array.of(0.25)], 48000); legacy.writeUInt16LE(0xfffe, 20);
    const mono = fixture([stereo[0]], { mask: 1 });
    for (const bytes of [truncated, legacy, mono]) { expect(() => decodeWav(bytes)).toThrow(/WAV/); await expect(inspectVerifiedWavStream(pieces(bytes, 1), identity(bytes))).rejects.toThrow(/WAV/); }
  });
  it('rejects reduced float precision and float64 rather than interpreting them as PCM', () => {
    const reduced = fixture(stereo, { format: 3, validBits: 24 }); const double = fixture(stereo, { format: 3 }); double.writeUInt16LE(64, 34); double.writeUInt16LE(64, 38);
    expect(() => decodeWav(reduced)).toThrow(/precision/); expect(() => decodeWav(double)).toThrow(/bit depth/);
  });
  it.each([{ bits: 16, validBits: 12 }, { bits: 24, validBits: 20 }, { bits: 32, validBits: 24 }] as const)('rejects nonzero padding in $validBits-in-$bits PCM during decode', options => {
    const bytes = fixture(stereo, options); const { dataOffset } = inspectWav(bytes); bytes[dataOffset] |= 1;
    expect(() => decodeWav(bytes)).toThrow(/padding/); expect(inspectWav(bytes).frames).toBe(5); // Metadata-only inspection does not scan sample values.
  });
  it('verifies sample bytes even when all extensible metadata is unchanged', async () => {
    const bytes = fixture(); const changed = Buffer.from(bytes); changed[inspectWav(bytes).dataOffset] ^= 0x80;
    expect(inspectWav(changed)).toEqual(inspectWav(bytes)); await expect(inspectVerifiedWavStream(pieces(changed, 2), identity(bytes))).rejects.toThrow('expected cache identity');
  });
});

let root: string | undefined; let audio: AudioEngineController | undefined;
afterEach(async () => { await audio?.stop(); if (root) await rm(root, { recursive: true, force: true }); root = undefined; audio = undefined; });
async function manager() {
  root = await mkdtemp(join(tmpdir(), 'aimuse-wav-extensible-')); audio = new AudioEngineController();
  const projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio }); await projects.initialize();
  return { projects, media: new MediaManager(join(root, 'managed'), projects, new AuthorityManager()) };
}

describe('extensible WAV managed source lifecycle', () => {
  it.each([1, 3] as const)('retains refusal bytes and supports format %i import/placement/render reading with ordinary history', async format => {
    const { projects, media } = await manager(); const projectId = projects.getActiveProjectId()!; const before = structuredClone(projects.getProject(projectId)!);
    const samples = format === 3 ? [[-0, 1.25, -1.5, 0.25, 0.5], [0.5, 0.25, -1.5, 1.25, -0]] : stereo; const valid = fixture(samples, { format, validBits: format === 1 ? 24 : 32 }); const invalid = fixture(stereo, { mask: 5 }); const invalidPath = join(root!, 'unsupported.wav'); const validPath = join(root!, 'supported.wav'); await writeFile(invalidPath, invalid); await writeFile(validPath, valid);
    const rejected = await media.importPaths(projectId, [invalidPath]); expect(rejected.imported).toEqual([]); expect(rejected.warnings[0]).toContain('channel layout'); expect(projects.getProject(projectId)).toEqual(before); expect(await readFile(join(root!, 'managed/media', identity(invalid).sha256))).toEqual(invalid);
    const imported = await media.importPaths(projectId, [invalidPath, validPath]); expect(imported.imported).toHaveLength(1); expect(imported.warnings).toHaveLength(1); const { asset, managedPath } = imported.imported[0]; expect(asset).toMatchObject({ channels: 2, sampleRate: 48000, durationSamples: 5, ...identity(valid) }); expect(await readFile(validPath)).toEqual(valid); expect(await readFile(managedPath)).toEqual(valid);
    const importedState = structuredClone(projects.getProject(projectId)!); const clip = await media.createAudioClip(projectId, asset.id, undefined, 0); expect(clip.sourceDurationSamples).toBe(5); expect(projects.getProject(projectId)!.assets[asset.id]).toEqual(importedState.assets[asset.id]); const placedClip = structuredClone(projects.getProject(projectId)!.clips[clip.id]); expect((await readRenderWav(projects.getProject(projectId)!, asset)).data).toEqual(samples.map(channel => Float32Array.from(channel)));
    await projects.undo(projectId); const undone = projects.getProject(projectId)!; expect(undone.assets).toEqual(importedState.assets); expect(undone.tracks).toEqual(importedState.tracks); expect(undone.clips).toEqual(importedState.clips); await projects.redo(projectId); const redone = projects.getProject(projectId)!.clips[clip.id]; expect(redone).toEqual({ ...placedClip, revision: placedClip.revision + 1, updatedAt: redone.updatedAt }); expect(Date.parse(redone.updatedAt)).toBeGreaterThanOrEqual(Date.parse(placedClip.updatedAt)); expect(await readFile(managedPath)).toEqual(valid);
  });
  it('keeps imported bytes/catalogue when reduced-precision sample padding prevents placement', async () => {
    const { projects, media } = await manager(); const projectId = projects.getActiveProjectId()!; const bytes = fixture(stereo, { validBits: 24 }); bytes[inspectWav(bytes).dataOffset] |= 1; const source = join(root!, 'bad-padding.wav'); await writeFile(source, bytes);
    const imported = await media.importPaths(projectId, [source]); expect(imported.warnings).toEqual([]); const { asset, managedPath } = imported.imported[0]; const before = structuredClone(projects.getProject(projectId)!);
    await expect(media.createAudioClip(projectId, asset.id, undefined, 0)).rejects.toThrow(/padding/); expect(projects.getProject(projectId)).toEqual(before); expect(await readFile(managedPath)).toEqual(bytes); expect(await readFile(source)).toEqual(bytes);
  });
});
