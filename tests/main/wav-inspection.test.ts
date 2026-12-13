import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { inspectVerifiedWavStream } from '../../src/main/wav-inspection';
import { encodeFloat32Wav } from '../../src/main/wav';

function identity(bytes: Buffer) { return { byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }; }
async function* pieces(bytes: Buffer, size: number) { for (let offset = 0; offset < bytes.length; offset += size) yield bytes.subarray(offset, offset + size); }

describe('streamed WAV inspection', () => {
  it.each([1, 2, 7, 17, 64, 4096])('validates headers split into %i-byte reads and skips sample/unknown payloads', async size => {
    const wav = encodeFloat32Wav([new Float32Array(333), new Float32Array(333)], 44100, false, { startFrame: 2, endFrame: 300 });
    const junk = Buffer.alloc(10); junk.write('JUNK'); junk.writeUInt32LE(1, 4); junk[8] = 42;
    const bytes = Buffer.concat([wav.subarray(0, 50), junk, wav.subarray(50)]); bytes.writeUInt32LE(bytes.length - 8, 4);
    const result = await inspectVerifiedWavStream(pieces(bytes, size), identity(bytes));
    expect(result).toEqual({ format: 3, sampleRate: 44100, channels: 2, frames: 333, bits: 32, dataOffset: 68, sampleLoop: { startFrame: 2, endFrame: 300 } });
    expect(result).not.toHaveProperty('data');
  });

  it('rejects changed sample bytes even when every parsed header stays identical', async () => {
    const original = encodeFloat32Wav([Float32Array.of(0.1, 0.2)], 48000); const changed = Buffer.from(original); changed.writeFloatLE(0.3, 58);
    await expect(inspectVerifiedWavStream(pieces(changed, 7), identity(original))).rejects.toThrow('expected cache identity');
    await expect(inspectVerifiedWavStream(pieces(original.subarray(0, original.length - 1), 7), identity(original))).rejects.toThrow('expected cache identity');
  });

  it.each(['tiny invalid', 'growth', 'read failure'])('closes a source iterator on %s', async kind => {
    const bytes = kind === 'tiny invalid' ? Buffer.from('RIFFshort') : encodeFloat32Wav([Float32Array.of(0.1)], 48000);
    let closed = false;
    async function* source() {
      try { yield bytes; if (kind === 'growth') yield Buffer.of(0); if (kind === 'read failure') throw new Error('Fixture read failure.'); }
      finally { closed = true; }
    }
    await expect(inspectVerifiedWavStream(source(), identity(bytes))).rejects.toThrow(kind === 'read failure' ? 'Fixture read failure' : kind === 'growth' ? 'expected cache identity' : 'RIFF/WAVE');
    expect(closed).toBe(true);
  });
});
