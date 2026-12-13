import { describe, expect, it } from 'vitest';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';

function chunks(bytes: Buffer): Map<string, Buffer> {
  const result = new Map<string, Buffer>();
  for (let offset = 12; offset < bytes.length;) {
    const size = bytes.readUInt32LE(offset + 4);
    expect(offset % 2).toBe(0); expect(offset + 8 + size).toBeLessThanOrEqual(bytes.length);
    result.set(bytes.toString('ascii', offset, offset + 4), bytes.subarray(offset + 8, offset + 8 + size)); offset += 8 + size + size % 2;
  }
  return result;
}

describe('IEEE float WAV headers', () => {
  it.each([1, 2])('writes WAVEFORMATEX and a per-channel fact frame count for %i channels', channelCount => {
    const data = Array.from({ length: channelCount }, (_, channel) => Float32Array.of(0, -0.5, channel ? 0.125 : 1.25));
    const bytes = encodeFloat32Wav(data, 48000, false); const parts = chunks(bytes);
    expect(bytes.readUInt32LE(4)).toBe(bytes.length - 8); expect([...parts.keys()]).toEqual(['fmt ', 'fact', 'data']);
    const fmt = parts.get('fmt ')!; expect(fmt).toHaveLength(18);
    expect([fmt.readUInt16LE(0), fmt.readUInt16LE(2), fmt.readUInt32LE(4), fmt.readUInt32LE(8), fmt.readUInt16LE(12), fmt.readUInt16LE(14), fmt.readUInt16LE(16)]).toEqual([3, channelCount, 48000, 48000 * channelCount * 4, channelCount * 4, 32, 0]);
    const fact = parts.get('fact')!; expect(fact).toHaveLength(4); expect(fact.readUInt32LE(0)).toBe(3);
    const payload = parts.get('data')!; expect(payload).toHaveLength(3 * channelCount * 4);
    for (let frame = 0; frame < 3; frame++) for (let channel = 0; channel < channelCount; channel++) expect(payload.readFloatLE((frame * channelCount + channel) * 4)).toBe(data[channel][frame]);
    expect(decodeWav(bytes).frames).toBe(3);
    const clamped = decodeWav(encodeFloat32Wav(data, 48000)); expect(clamped.data[0][2]).toBe(1);
  });
  it('records zero frames for a valid empty mono stream', () => {
    const bytes = encodeFloat32Wav([new Float32Array()], 44100);
    expect(chunks(bytes).get('fact')!.readUInt32LE(0)).toBe(0); expect(decodeWav(bytes).frames).toBe(0);
  });
});

describe('WAV sample-loop interchange', () => {
  it.each([44100, 48000, 96000])('embeds frame-based forward loops at %i Hz without changing float samples', (sampleRate) => {
    const channels = [Float32Array.of(-0, 1.25, -1.5, 0.25, 0.5, 0.75, 0.1, -0.3), Float32Array.of(0.2, 0.1, 0.3, 0.4, 0.5, 0.7, 0.1, 0)];
    const original = encodeFloat32Wav(channels, sampleRate, false);
    const output = encodeFloat32Wav(channels, sampleRate, false, { startFrame: 2, endFrame: 7 });
    expect(output.readUInt32LE(4)).toBe(output.length - 8); expect(output.length - original.length).toBe(68);
    expect(output.subarray(8, original.length).equals(original.subarray(8))).toBe(true);
    const parts = chunks(output); const smpl = parts.get('smpl')!; expect(smpl).toHaveLength(60);
    expect(parts.get('fact')!.readUInt32LE(0)).toBe(8);
    expect(smpl.readUInt32LE(8)).toBe(Math.floor(1_000_000_000 / sampleRate)); expect(smpl.readUInt32LE(12)).toBe(60);
    expect(smpl.readUInt32LE(28)).toBe(1); expect(smpl.readUInt32LE(32)).toBe(0);
    expect(Array.from({ length: 6 }, (_, index) => smpl.readUInt32LE(36 + index * 4))).toEqual([1, 0, 2, 6, 0, 0]);
    const decoded = decodeWav(output); expect(decoded.frames).toBe(8); expect(decoded.channels).toBe(2);
    expect(decoded.data.every((channel, index) => channel.every((sample, frame) => Object.is(sample, channels[index][frame])))).toBe(true);
  });
  it('keeps one-frame loops valid and rejects invalid or mismatched loop ranges', () => {
    const single = encodeFloat32Wav([Float32Array.of(0.25)], 48000, false, { startFrame: 0, endFrame: 1 });
    expect(single.readUInt32LE(single.length - 12)).toBe(0);
    for (const [startFrame, endFrame] of [[-1, 1], [0, 0], [0.5, 1], [0, 2], [NaN, 1], [0, Infinity], [0, 0x1_0000_0001]]) expect(() => encodeFloat32Wav([Float32Array.of(0)], 48000, false, { startFrame, endFrame })).toThrow(/WAV loop/);
    expect(() => encodeFloat32Wav([], 48000, false, { startFrame: 0, endFrame: 1 })).toThrow(/WAV loop/);
    expect(() => encodeFloat32Wav([Float32Array.of(0), Float32Array.of(0, 0)], 48000, false, { startFrame: 0, endFrame: 1 })).toThrow(/WAV loop/);
    expect(() => encodeFloat32Wav([Float32Array.of(0)], 0, false, { startFrame: 0, endFrame: 1 })).toThrow(/sample rate/);
  });
});

describe('WAV named cue interchange', () => {
  it('writes stereo frame positions, Latin-1 labels and odd-size padding without changing PCM or loop identity', () => {
    const data = [Float32Array.of(0, 0.25, 1.25, -1.5, 0.1, 0.2, 0.3, 0.4), Float32Array.of(0.5, 0.4, 0.3, 0.2, 0.1, 0, -0.1, -0.2)];
    const loop = { startFrame: 0, endFrame: 8 }; const original = encodeFloat32Wav(data, 48000, false, loop);
    const bytes = encodeFloat32Wav(data, 48000, false, loop, [{ id: 2, frame: 2, label: 'AB' }, { id: 7, frame: 7, label: 'Écho' }, { id: 9, frame: 2 }]);
    const parts = chunks(bytes); expect(bytes.readUInt32LE(4)).toBe(bytes.length - 8); expect(parts.get('data')).toEqual(chunks(original).get('data')); expect(parts.get('smpl')).toEqual(chunks(original).get('smpl'));
    const table = parts.get('cue ')!; expect(table.readUInt32LE(0)).toBe(3); expect(table).toHaveLength(76);
    for (const [index, id, frame] of [[0, 2, 2], [1, 7, 7], [2, 9, 2]]) {
      const offset = 4 + index * 24; expect(table.readUInt32LE(offset)).toBe(id); expect(table.readUInt32LE(offset + 4)).toBe(frame); expect(table.toString('ascii', offset + 8, offset + 12)).toBe('data'); expect(table.readUInt32LE(offset + 12)).toBe(0); expect(table.readUInt32LE(offset + 16)).toBe(0); expect(table.readUInt32LE(offset + 20)).toBe(frame);
    }
    const list = parts.get('LIST')!; expect(list.toString('ascii', 0, 4)).toBe('adtl'); let offset = 4; const labels: Array<[number, string]> = [];
    while (offset < list.length) { const size = list.readUInt32LE(offset + 4); expect(list.toString('ascii', offset, offset + 4)).toBe('labl'); expect(list[offset + 8 + size - 1]).toBe(0); if (size % 2) expect(list[offset + 8 + size]).toBe(0); labels.push([list.readUInt32LE(offset + 8), list.toString('latin1', offset + 12, offset + 8 + size - 1)]); offset += 8 + size + size % 2; }
    expect(offset).toBe(list.length); expect(labels).toEqual([[2, 'AB'], [7, 'Écho']]); expect(parts.has('CSET')).toBe(false); expect(decodeWav(bytes).data).toEqual(decodeWav(original).data);
  });
  it('keeps unlabeled cues valid and omits metadata completely for the ordinary writer', () => {
    const data = [Float32Array.of(0, 0.5)]; const plain = encodeFloat32Wav(data, 44100, false);
    expect(encodeFloat32Wav(data, 44100, false, undefined, [])).toEqual(plain);
    const output = encodeFloat32Wav(data, 44100, false, undefined, [{ id: 0, frame: 0 }]); expect([...chunks(output).keys()]).toEqual(['fmt ', 'fact', 'data', 'cue ']); expect(decodeWav(output).data).toEqual(decodeWav(plain).data);
  });
  it('refuses duplicate/invalid identities, out-of-source frames and lossy labels before producing a WAV', () => {
    const data = [Float32Array.of(0, 0.5)];
    for (const id of [-1, 0.5, Infinity, 0x1_0000_0000]) expect(() => encodeFloat32Wav(data, 48000, false, undefined, [{ id, frame: 0 }])).toThrow(/identifiers/);
    expect(() => encodeFloat32Wav(data, 48000, false, undefined, [{ id: 2, frame: 0 }, { id: 2, frame: 1 }])).toThrow(/identifiers/);
    expect(() => encodeFloat32Wav(data, 48000, false, { startFrame: 0, endFrame: 2 }, [{ id: 1, frame: 0 }])).toThrow(/identifiers/);
    for (const frame of [-1, 0.5, 2, NaN, Infinity]) expect(() => encodeFloat32Wav(data, 48000, false, undefined, [{ id: 2, frame }])).toThrow(/whole frames/);
    expect(() => encodeFloat32Wav([data[0], Float32Array.of(0)], 48000, false, undefined, [{ id: 2, frame: 0 }])).toThrow(/whole frames/);
    for (const label of ['', '音', 'a' + String.fromCharCode(0) + 'b', String.fromCharCode(0x80), 'a' + String.fromCharCode(10) + 'b']) expect(() => encodeFloat32Wav(data, 48000, false, undefined, [{ id: 2, frame: 0, label }])).toThrow(/ISO-8859-1/);
  });
});

describe('WAV format admission before sample allocation', () => {
  it.each(['truncated RIFF', 'oversized data', 'partial frame', 'block alignment', 'byte rate', 'duplicate data', 'truncated trailing loop', 'incomplete format extension', 'partial trailing chunk', 'format after data', 'duplicate format', 'overstated format extension', 'missing word padding'])('rejects %s instead of decoding partial audio', kind => {
    let bytes = encodeFloat32Wav([Float32Array.of(0.1, 0.2, 0.3, 0.4), Float32Array.of(0.4, 0.3, 0.2, 0.1)], 48000);
    if (kind === 'truncated RIFF') bytes = bytes.subarray(0, bytes.length - 1);
    if (kind === 'oversized data') bytes.writeUInt32LE(40, 54);
    if (kind === 'partial frame') bytes.writeUInt32LE(31, 54); // The last byte becomes legal RIFF padding, but 31 is not a stereo frame multiple.
    if (kind === 'block alignment') bytes.writeUInt16LE(1, 32);
    if (kind === 'byte rate') bytes.writeUInt32LE(1, 28);
    if (kind === 'duplicate data') { const extra = Buffer.alloc(8); extra.write('data'); bytes = Buffer.concat([bytes, extra]); bytes.writeUInt32LE(bytes.length - 8, 4); }
    if (kind === 'truncated trailing loop') { bytes = encodeFloat32Wav([Float32Array.of(0.1, 0.2)], 48000, false, { startFrame: 0, endFrame: 2 }); bytes = bytes.subarray(0, bytes.length - 4); bytes.writeUInt32LE(bytes.length - 8, 4); }
    if (kind === 'incomplete format extension') bytes.writeUInt32LE(17, 16);
    if (kind === 'partial trailing chunk') { bytes = Buffer.concat([bytes, Buffer.from('bad')]); bytes.writeUInt32LE(bytes.length - 8, 4); }
    if (kind === 'format after data') bytes = Buffer.concat([bytes.subarray(0, 12), bytes.subarray(50), bytes.subarray(12, 50)]);
    if (kind === 'duplicate format') { bytes = Buffer.concat([bytes, bytes.subarray(12, 38)]); bytes.writeUInt32LE(bytes.length - 8, 4); }
    if (kind === 'overstated format extension') bytes.writeUInt16LE(65535, 36);
    if (kind === 'missing word padding') { const extra = Buffer.alloc(9); extra.write('JUNK'); extra.writeUInt32LE(1, 4); bytes = Buffer.concat([bytes, extra]); bytes.writeUInt32LE(bytes.length - 8, 4); }
    expect(() => decodeWav(bytes)).toThrow(/WAV/);
  });
  it('skips bounded unknown chunks with word padding and ignores bytes outside the RIFF container', () => {
    const original = encodeFloat32Wav([Float32Array.of(-0.5, 0.25)], 48000, false);
    const extra = Buffer.alloc(10); extra.write('JUNK'); extra.writeUInt32LE(1, 4); extra[8] = 42;
    const bytes = Buffer.concat([original.subarray(0, 50), extra, original.subarray(50)]); bytes.writeUInt32LE(bytes.length - 8, 4);
    expect([...decodeWav(Buffer.concat([bytes, Buffer.from('outside')])).data[0]]).toEqual([-0.5, 0.25]);
  });
  it.each([[1, 16], [1, 24], [1, 32], [3, 32]])('decodes format %i / %i-bit signed samples', (format, bits) => {
    // An independent legacy 16-byte fmt fixture keeps old-header compatibility covered.
    const header = Buffer.alloc(44); header.write('RIFF', 0); header.write('WAVE', 8); header.write('fmt ', 12); header.writeUInt32LE(16, 16);
    const frameBytes = bits / 8; const data = Buffer.alloc(2 * frameBytes);
    [-0.5, 0.25].forEach((value, index) => {
      if (format === 3) data.writeFloatLE(value, index * frameBytes);
      else data.writeIntLE(value * 2 ** (bits - 1), index * frameBytes, frameBytes);
    });
    const result = Buffer.concat([header, data]);
    result.writeUInt32LE(result.length - 8, 4); result.writeUInt16LE(format, 20); result.writeUInt16LE(1, 22); result.writeUInt32LE(48000, 24); result.writeUInt32LE(48000 * frameBytes, 28); result.writeUInt16LE(frameBytes, 32); result.writeUInt16LE(bits, 34); result.write('data', 36); result.writeUInt32LE(data.length, 40);
    expect([...decodeWav(result).data[0]]).toEqual([-0.5, 0.25]);
  });
  it.each([[1, 0], [1, 8], [3, 16], [3, 64]])('rejects unsupported format %i / %i-bit before decoding', (format, bits) => {
    const bytes = encodeFloat32Wav([Float32Array.of(0)], 48000); bytes.writeUInt16LE(format, 20); bytes.writeUInt16LE(bits, 34);
    expect(() => decodeWav(bytes)).toThrow('Unsupported WAV bit depth');
  });
  it('rejects a short format chunk instead of reading across chunk boundaries', () => {
    const bytes = encodeFloat32Wav([Float32Array.of(0)], 48000); bytes.writeUInt32LE(14, 16);
    expect(() => decodeWav(bytes)).toThrow('Malformed WAV format chunk');
  });
});
