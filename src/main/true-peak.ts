import { TRUE_PEAK_ESTIMATE_METHOD, type TruePeakEstimate } from '../common/mix-analysis';
import { assertLoudnessSourceFormat } from './loudness';
import type { DecodedWav } from './wav';

// BS.1770-5 Annex 2 example FIR, transposed by phase without renormalization.
// https://www.itu.int/dms_pubrec/itu-r/rec/bs/R-REC-BS.1770-5-202311-I!!PDF-E.pdf
const PHASES: readonly (readonly number[])[] = [
  [
    0.001708984375,
    0.010986328125,
    -0.0196533203125,
    0.033203125,
    -0.0594482421875,
    0.1373291015625,
    0.97216796875,
    -0.102294921875,
    0.047607421875,
    -0.026611328125,
    0.014892578125,
    -0.00830078125
  ],
  [
    -0.0291748046875,
    0.029296875,
    -0.0517578125,
    0.089111328125,
    -0.16650390625,
    0.465087890625,
    0.77978515625,
    -0.2003173828125,
    0.1015625,
    -0.0582275390625,
    0.0330810546875,
    -0.0189208984375
  ],
  [
    -0.0189208984375,
    0.0330810546875,
    -0.0582275390625,
    0.1015625,
    -0.2003173828125,
    0.77978515625,
    0.465087890625,
    -0.16650390625,
    0.089111328125,
    -0.0517578125,
    0.029296875,
    -0.0291748046875
  ],
  [
    -0.00830078125,
    0.014892578125,
    -0.026611328125,
    0.047607421875,
    -0.102294921875,
    0.97216796875,
    0.1373291015625,
    -0.0594482421875,
    0.033203125,
    -0.0196533203125,
    0.010986328125,
    0.001708984375
  ]
];

/** Estimate exactly this PCM view, with zero history and a fully flushed FIR tail. */
export function estimateTruePeak(decoded: DecodedWav): TruePeakEstimate {
  assertLoudnessSourceFormat(decoded);
  const { channels, frames, sampleRate, data } = decoded;
  if (!Number.isSafeInteger(frames) || data.length !== channels || data.some(channel => channel.length !== frames)) throw new Error('Invalid PCM dimensions for true-peak estimation.');
  let amplitude = 0;
  for (const channel of data) {
    const history = new Float64Array(12); let head = 0; let channelPeak = 0;
    for (let frame = 0; frame < frames + 11; frame++) {
      const sample = frame < frames ? channel[frame] : 0;
      if (!Number.isFinite(sample)) throw new Error('True-peak estimation encountered non-finite PCM.');
      channelPeak = Math.max(channelPeak, Math.abs(sample));
      history[head] = sample;
      for (const phase of PHASES) {
        let filtered = 0; let index = head;
        for (const coefficient of phase) { filtered += coefficient * history[index]; index = index === 0 ? 11 : index - 1; }
        channelPeak = Math.max(channelPeak, Math.abs(filtered));
      }
      head = head === 11 ? 0 : head + 1;
    }
    amplitude = Math.max(amplitude, channelPeak);
  }
  return { method: TRUE_PEAK_ESTIMATE_METHOD, inputSampleRate: sampleRate, oversampling: 4, amplitude, dbtp: amplitude > 0 ? 20 * Math.log10(amplitude) : null };
}

/** Limiter-only conservative detector. Existing observation results above are unchanged. */
export function createTruePeakDetector(decoded: DecodedWav): { peaks: Float64Array; futureSupportFrames: 11 } {
  assertLoudnessSourceFormat(decoded);
  const { channels, frames, data } = decoded;
  if (!Number.isSafeInteger(frames) || data.length !== channels || data.some(channel => channel.length !== frames)) throw new Error('Invalid PCM dimensions for estimated-peak detection.');
  if (PHASES.some(phase => phase.length !== 12)) throw new Error('The limiter detector requires the recorded twelve-tap estimator profile.');
  const peaks = new Float64Array(frames);
  for (const channel of data) {
    const history = new Float64Array(12); let head = 0;
    for (let frame = 0; frame < frames + 11; frame++) {
      const sample = frame < frames ? channel[frame] : 0;
      if (!Number.isFinite(sample)) throw new Error('Estimated-peak detection encountered non-finite PCM.');
      history[head] = sample; let magnitude = Math.abs(sample);
      for (const phase of PHASES) {
        let filtered = 0, index = head;
        for (const coefficient of phase) { filtered += coefficient * history[index]; index = index === 0 ? 11 : index - 1; }
        magnitude = Math.max(magnitude, Math.abs(filtered));
      }
      // Assign each estimate to every contributing input frame. This conservative
      // support also accounts for start/end zero extension without adding audio.
      for (let index = Math.max(0, frame - 11); index <= Math.min(frames - 1, frame); index++) peaks[index] = Math.max(peaks[index], magnitude);
      head = head === 11 ? 0 : head + 1;
    }
  }
  return { peaks, futureSupportFrames: 11 };
}
