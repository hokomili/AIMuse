import { MAX_WAV_CUE_LABEL, MAX_WAV_CUE_POINTS, WavCuePointSchema, type WavCuePoint, type WavSampleLoop } from '@aimuse/core';
import { createHash } from 'node:crypto';

export interface WavLayout {
  format: number; sampleRate: number; channels: number; frames: number; bits: number; dataOffset: number;
  validBits?: number; channelMask?: number; sampleLoop?: WavSampleLoop; sampleCues?: WavCuePoint[]; warnings?: string[];
}
interface ReadRequest { offset: number; length: number }

/** Fixed structural prefixes plus bounded cue records/labels; no sample payload is retained. */
function* inspectRequests(byteLength: number): Generator<ReadRequest, WavLayout, Buffer> {
  if (byteLength < 12) throw new Error('Not a RIFF/WAVE file.');
  const riff = yield { offset: 0, length: 12 };
  if (riff.toString('ascii', 0, 4) !== 'RIFF' || riff.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Not a RIFF/WAVE file.');
  const riffEnd = 8 + riff.readUInt32LE(4);
  if (riffEnd < 12) throw new Error('Malformed WAV RIFF length.');
  if (riffEnd > byteLength) throw new Error('Truncated WAV RIFF container.');
  let cursor = 12; let formatSeen = false; let format = 0; let channels = 0; let sampleRate = 0; let bits = 0; let blockAlign = 0; let byteRate = 0; let dataOffset = 0; let dataLength = 0;
  let validBits: number | undefined; let channelMask: number | undefined;
  let smplSeen = false; let sampleLoop: WavSampleLoop | undefined; let loopWarning: string | undefined;
  const omitLoop = (reason: string) => { sampleLoop = undefined; loopWarning = `Embedded WAV loop metadata was not imported: ${reason}. Original file bytes are retained.`; };
  let cueSeen = false; let cueInvalid = false; let sampleCues: WavCuePoint[] | undefined;
  let labelCount = 0; let labelsInvalid = false; let defaultCharset = true; let csetSeen = false;
  const labels = new Map<number, string>(); const labelIds = new Set<number>(); const ambiguousLabels = new Set<number>(); const cueWarnings = new Set<string>();
  const warnCue = (reason: string) => cueWarnings.add(`Embedded WAV cue metadata was not imported completely: ${reason}. Original file bytes are retained.`);
  const omitCues = (reason: string) => { sampleCues = undefined; cueInvalid = true; warnCue(reason); };

  while (cursor < riffEnd) {
    if (cursor + 8 > riffEnd) throw new Error('Truncated WAV chunk header.');
    const header = yield { offset: cursor, length: 8 };
    const id = header.toString('ascii', 0, 4); const length = header.readUInt32LE(4); const start = cursor + 8;
    if (start + length + length % 2 > riffEnd) throw new Error(`Truncated WAV ${id} chunk or padding.`);
    if (id === 'fmt ') {
      if (formatSeen) throw new Error('Multiple WAV format chunks are unsupported.');
      if (length < 16 || length === 17) throw new Error('Malformed WAV format chunk.');
      const fmt = yield { offset: start, length: Math.min(length, 18) };
      if (length >= 18 && fmt.readUInt16LE(16) > length - 18) throw new Error('Malformed WAV format chunk.');
      formatSeen = true; format = fmt.readUInt16LE(0); channels = fmt.readUInt16LE(2); sampleRate = fmt.readUInt32LE(4); byteRate = fmt.readUInt32LE(8); blockAlign = fmt.readUInt16LE(12); bits = fmt.readUInt16LE(14);
      if (format === 0xfffe) {
        if (length < 40 || fmt.readUInt16LE(16) < 22) throw new Error('Malformed WAV extensible format chunk.');
        const extension = yield { offset: start + 18, length: 22 };
        // Microsoft WAVEFORMATEXTENSIBLE: full GUID identity, container precision and speaker order.
        // https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/ksmedia/ns-ksmedia-waveformatextensible
        const subFormat = extension.toString('hex', 6, 22);
        format = subFormat === '0100000000001000800000aa00389b71' ? 1 : subFormat === '0300000000001000800000aa00389b71' ? 3 : 0;
        if (!format) throw new Error('Unsupported WAV extensible subformat.');
        validBits = extension.readUInt16LE(0); channelMask = extension.readUInt32LE(2);
        if (!validBits || validBits > bits || (format === 3 && validBits !== bits)) throw new Error('Invalid WAV extensible sample precision.');
        // Existing mono/stereo DSP has no surround or speaker-remapping policy.
        if (!((channels === 1 && (channelMask === 0 || channelMask === 4)) || (channels === 2 && (channelMask === 0 || channelMask === 3)))) throw new Error('Unsupported WAV extensible channel layout; use mono center or stereo front-left/front-right.');
      }
    }
    if (id === 'data') {
      if (!formatSeen) throw new Error('WAV data must follow its format chunk.');
      if (dataOffset) throw new Error('Multiple WAV data chunks are unsupported.');
      dataOffset = start; dataLength = length;
    }
    // IBM/Microsoft RIFF (1991), sections 3-27–3-30 and CSET 2-16:
    // https://www.mmsp.ece.mcgill.ca/Documents/AudioFormats/WAVE/Docs/riffmci.pdf
    if (id === 'cue ') {
      if (cueSeen) omitCues('multiple cue tables are ambiguous');
      else if (length < 4) omitCues('incomplete cue table header');
      else {
        const table = yield { offset: start, length: 4 }; const count = table.readUInt32LE(0);
        if (length !== 4 + count * 24) omitCues('incomplete or extended cue table records');
        else if (count > MAX_WAV_CUE_POINTS) omitCues(`more than ${MAX_WAV_CUE_POINTS} cue points`);
        else if (count > 0) {
          sampleCues = []; const ids = new Set<number>();
          for (let index = 0; index < count; index++) {
            const record = yield { offset: start + 4 + index * 24, length: 24 }; const name = record.readUInt32LE(0); const frame = record.readUInt32LE(20);
            if (ids.has(name)) { omitCues('duplicate cue IDs'); break; }
            if (record.toString('ascii', 8, 12) !== 'data' || record.readUInt32LE(12) !== 0 || record.readUInt32LE(16) !== 0) { omitCues('cue records require a single uncompressed data block with zero chunk/block offsets'); break; }
            ids.add(name); sampleCues.push({ id: name, frame });
            if (record.readUInt32LE(4) !== frame) warnCue('play-order positions are not mapped; source frames use sample offsets');
          }
        }
      }
      cueSeen = true;
    }
    if (id === 'CSET') {
      if (csetSeen || length !== 8) defaultCharset = false;
      else { const charset = yield { offset: start, length: 8 }; if (charset.readUInt16LE(0) !== 0) defaultCharset = false; }
      csetSeen = true;
    }
    if (id === 'LIST' && length >= 4) {
      const type = yield { offset: start, length: 4 };
      if (type.toString('ascii') === 'adtl' && !labelsInvalid) {
        const end = start + length; let offset = start + 4;
        while (offset < end) {
          if (offset + 8 > end) { labelsInvalid = true; warnCue('incomplete associated-data header; cue labels omitted'); break; }
          const subheader = yield { offset, length: 8 }; const subId = subheader.toString('ascii', 0, 4); const size = subheader.readUInt32LE(4); const body = offset + 8;
          if (body + size + size % 2 > end) { labelsInvalid = true; warnCue('incomplete associated-data payload or padding; cue labels omitted'); break; }
          if (subId === 'labl') {
            labelCount++;
            if (labelCount > MAX_WAV_CUE_POINTS) { labelsInvalid = true; warnCue(`more than ${MAX_WAV_CUE_POINTS} label records; cue labels omitted`); break; }
            if (size < 4) { labelsInvalid = true; warnCue('incomplete label ID; cue labels omitted'); break; }
            const payload = yield { offset: body, length: size <= MAX_WAV_CUE_LABEL + 5 ? size : 4 }; const name = payload.readUInt32LE(0);
            if (labelIds.has(name)) { ambiguousLabels.add(name); labels.delete(name); warnCue('duplicate label IDs; affected labels omitted'); }
            else {
              labelIds.add(name); const terminator = payload.indexOf(0, 4); const label = terminator >= 4 ? payload.toString('latin1', 4, terminator) : undefined;
              if (size > MAX_WAV_CUE_LABEL + 5 || label === undefined || payload.subarray(terminator + 1).some(byte => byte !== 0) || !WavCuePointSchema.shape.label.safeParse(label).success) warnCue('incomplete, empty, oversized or non-printable default-RIFF labels omitted');
              else labels.set(name, label);
            }
          } else warnCue('associated annotations beyond labl are retained only in the source');
          offset = body + size + size % 2;
        }
      }
    }
    if (id === 'plst') warnCue('playlist order and repeats are retained only in the source');
    if (id === 'smpl') {
      // Microsoft Multimedia Data Standards Update (1994), pp. 16–18:
      // https://www.mmsp.ece.mcgill.ca/Documents/AudioFormats/WAVE/Docs/RIFFNEW.pdf
      if (smplSeen) omitLoop('multiple smpl chunks');
      else if (length < 36) omitLoop('incomplete smpl header');
      else {
        const sample = yield { offset: start, length: 36 }; const count = sample.readUInt32LE(28);
        if (36 + count * 24 + sample.readUInt32LE(32) > length) omitLoop('incomplete loop records or sampler data');
        else if (count > 1) omitLoop('multiple loops require explicit selection');
        else if (count === 1) {
          const loop = yield { offset: start + 36, length: 24 };
          if (loop.readUInt32LE(4) !== 0 || loop.readUInt32LE(16) !== 0 || loop.readUInt32LE(20) !== 0) omitLoop('only forward infinite whole-frame loops are supported');
          else sampleLoop = { startFrame: loop.readUInt32LE(8), endFrame: loop.readUInt32LE(12) + 1 };
        }
      }
      smplSeen = true;
    }
    cursor = start + length + length % 2;
  }
  if (![1, 3].includes(format) || !channels || !sampleRate || !dataOffset) throw new Error('Unsupported WAV format.');
  if ((format === 1 && ![16, 24, 32].includes(bits)) || (format === 3 && bits !== 32)) throw new Error(`Unsupported WAV bit depth: ${bits} for format ${format}.`);
  if (blockAlign !== bits / 8 * channels || byteRate !== sampleRate * blockAlign) throw new Error('Inconsistent WAV block alignment or byte rate.');
  if (dataLength % blockAlign !== 0) throw new Error('WAV data ends inside a sample frame.');
  const frames = dataLength / blockAlign;
  if (sampleLoop && (sampleLoop.endFrame <= sampleLoop.startFrame || sampleLoop.endFrame > frames)) omitLoop('bounds are outside the audio frames');
  if (sampleCues?.some(point => point.frame >= frames)) omitCues('cue positions are outside the audio frames');
  if (labelCount && !defaultCharset) warnCue('unsupported or ambiguous CSET; cue labels omitted');
  if (sampleCues && !cueInvalid && !labelsInvalid && defaultCharset) {
    const ids = new Set(sampleCues.map(point => point.id));
    if ([...labelIds].some(id => !ids.has(id))) warnCue('labels without a matching cue ID omitted');
    sampleCues = sampleCues.map(point => { const label = ambiguousLabels.has(point.id) ? undefined : labels.get(point.id); return label === undefined ? point : { ...point, label }; });
  } else if (labelCount && !sampleCues) warnCue('associated labels have no supported cue table');
  const warnings = [...(loopWarning ? [loopWarning] : []), ...cueWarnings];
  return { format, sampleRate, channels, frames, bits, dataOffset, ...(validBits === undefined ? {} : { validBits, channelMask }), ...(sampleLoop ? { sampleLoop } : {}), ...(sampleCues && !cueInvalid ? { sampleCues } : {}), ...(warnings.length ? { warnings } : {}) };
}

export function inspectWav(buffer: Buffer): WavLayout {
  const requests = inspectRequests(buffer.length); let next = requests.next();
  while (!next.done) next = requests.next(buffer.subarray(next.value.offset, next.value.offset + next.value.length));
  return next.value;
}

/** Parse and hash the same streamed bytes; never retain sample data or trust a second file read. */
export async function inspectVerifiedWavStream(source: AsyncIterable<Buffer>, expected: { sha256: string; byteLength: number }): Promise<WavLayout> {
  const requests = inspectRequests(expected.byteLength); let next: IteratorResult<ReadRequest, WavLayout> | undefined;
  const hash = createHash('sha256'); let received = 0; let prefix = Buffer.alloc(0); let copied = 0;
  const changed = () => new Error('WAV bytes no longer match the expected cache identity.');
  for await (const chunk of source) {
    const chunkStart = received; received += chunk.length;
    if (received > expected.byteLength) throw changed();
    hash.update(chunk);
    // Initialize inside iteration so even a tiny invalid file closes its owned stream.
    next ??= requests.next();
    while (!next.done && next.value.offset + copied < received) {
      const request = next.value;
      if (!prefix.length) prefix = Buffer.alloc(request.length);
      const start = request.offset + copied - chunkStart;
      const length = Math.min(chunk.length - start, request.length - copied);
      chunk.copy(prefix, copied, start, start + length); copied += length;
      if (copied < request.length) break;
      next = requests.next(prefix); prefix = Buffer.alloc(0); copied = 0;
    }
  }
  if (received !== expected.byteLength || hash.digest('hex') !== expected.sha256.toLowerCase()) throw changed();
  next ??= requests.next();
  if (!next.done) throw new Error('Truncated WAV metadata.');
  return next.value;
}
