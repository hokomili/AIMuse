import {
  EnabledMasterPeakLimiterSettingsSchema, MASTER_PEAK_LIMITER_METHOD, MASTER_PEAK_LIMITER_LOOKAHEAD_MS,
  MASTER_PEAK_LIMITER_RELEASE_MS, MASTER_PEAK_LIMITER_SAFETY_GUARD, MasterPeakLimiterReportSchema,
  type EnabledMasterPeakLimiterSettings, type MasterPeakLimiterReport,
} from '../common/master-peak-limiter';
import { createTruePeakDetector, estimateTruePeak } from './true-peak';
import { measureLoudness } from './loudness';
import { decodeWav, encodeFloat32Wav, type DecodedWav, type WavCuePoint } from './wav';

function validatePcm(decoded: DecodedWav): void {
  if (![44100, 48000, 96000].includes(decoded.sampleRate) || ![1, 2].includes(decoded.channels)
    || !Number.isSafeInteger(decoded.frames) || decoded.frames < 0 || decoded.frames > decoded.sampleRate * 1800
    || !Array.isArray(decoded.data) || decoded.data.length !== decoded.channels
    || decoded.data.some(channel => !(channel instanceof Float32Array) || channel.length !== decoded.frames)) throw new Error('Master limiting requires finite mono/stereo Float32 PCM at 44.1/48/96 kHz, within the existing 30-minute render range.');
  for (const channel of decoded.data) for (const value of channel) if (!Number.isFinite(value)) throw new Error('Master limiting encountered non-finite PCM.');
}
const attenuationDb = (gain: number) => Math.max(0, -20 * Math.log10(gain));
export function applyLinkedMasterPeakDynamics(decoded: DecodedWav, value: EnabledMasterPeakLimiterSettings) {
  validatePcm(decoded); const settings = EnabledMasterPeakLimiterSettingsSchema.parse(value);
  const inputPeak = estimateTruePeak(decoded), ceiling = 10 ** (settings.ceilingDbtp / 20);
  const lookaheadFrames = Math.round(decoded.sampleRate * MASTER_PEAK_LIMITER_LOOKAHEAD_MS / 1000);
  const releaseFrames = Math.round(decoded.sampleRate * MASTER_PEAK_LIMITER_RELEASE_MS / 1000);
  const detectorFutureFrames = 11 as const, envelopeFrames = lookaheadFrames - detectorFutureFrames;
  if (!Number.isSafeInteger(lookaheadFrames) || envelopeFrames < 1 || !Number.isSafeInteger(releaseFrames) || releaseFrames < 1) throw new Error('Invalid fixed limiter timing.');
  const pcm: DecodedWav = { ...decoded, data: decoded.data.map(channel => channel.slice()) };
  let minimumGain = 1;
  if (inputPeak.amplitude > ceiling) {
    const { peaks, futureSupportFrames } = createTruePeakDetector(decoded);
    if (futureSupportFrames !== detectorFutureFrames) throw new Error('Limiter detector timing profile changed.');
    const guardedCeiling = ceiling * (1 - MASTER_PEAK_LIMITER_SAFETY_GUARD);
    // Reuse the detector's one Float64 scratch array for required/attack gain.
    // A bounded backward slope sees at most envelopeFrames future positions;
    // together with eleven FIR support frames the nominal horizon is 5 ms.
    for (let frame = peaks.length - 1; frame >= 0; frame--) {
      const required = peaks[frame] > ceiling ? guardedCeiling / peaks[frame] : 1;
      peaks[frame] = Math.min(1, required, frame + 1 < peaks.length ? peaks[frame + 1] + 1 / envelopeFrames : 1);
    }
    const release = Math.exp(-1 / releaseFrames); let previousGain = 1;
    for (let frame = 0; frame < decoded.frames; frame++) {
      const gain = Math.min(peaks[frame], 1 - (1 - previousGain) * release);
      if (!Number.isFinite(gain) || gain <= 0 || gain > 1) throw new Error('Limiter gain left its finite attenuation range.');
      minimumGain = Math.min(minimumGain, gain); previousGain = gain;
      for (const channel of pcm.data) channel[frame] *= gain;
    }
  }
  return {
    pcm, settings, inputPeak, afterDynamicPeak: estimateTruePeak(pcm),
    maximumDynamicGainReductionDb: attenuationDb(minimumGain),
    lookahead: { nominalMilliseconds: 5 as const, frames: lookaheadFrames, milliseconds: lookaheadFrames * 1000 / decoded.sampleRate, detectorFutureFrames, envelopeFrames },
    release: { nominalMilliseconds: 50 as const, frames: releaseFrames, milliseconds: releaseFrames * 1000 / decoded.sampleRate },
  };
}

/** Pure final-encoding safety stage, independently usable for mathematical checks. */
export function verifyMasterPeakWav(decoded: DecodedWav, ceilingDbtp: number, cues: readonly WavCuePoint[] = []) {
  validatePcm(decoded);
  const settings = EnabledMasterPeakLimiterSettingsSchema.parse({ enabled: true, ceilingDbtp });
  const ceiling = 10 ** (settings.ceilingDbtp / 20);
  let pcm = decoded, safetyGain = 1, safetyPasses = 0;
  for (let pass = 0; pass < 3; pass++) {
    // Clamping is disabled: it cannot serve as the limiting mechanism.
    const wav = encodeFloat32Wav(pcm.data, pcm.sampleRate, false, undefined, cues);
    const actual = decodeWav(wav);
    if (actual.frames !== decoded.frames || actual.channels !== decoded.channels || actual.sampleRate !== decoded.sampleRate) throw new Error('Limiter encoding changed the captured PCM geometry.');
    const encodedOutputPeak = estimateTruePeak(actual), outputLoudness = measureLoudness(actual);
    if (encodedOutputPeak.amplitude <= ceiling) {
      let clippedSamples = 0;
      for (const channel of actual.data) for (const sample of channel) if (Math.abs(sample) > 1) clippedSamples++;
      if (clippedSamples) throw new Error('Limiter output still requires clipping.');
      return { wav, encodedOutputPeak, outputLoudness, clippedSamples: 0 as const, safetyAttenuationDb: attenuationDb(safetyGain), safetyPasses, verificationPasses: pass + 1 };
    }
    if (pass === 2) break;
    const gain = ceiling * (1 - MASTER_PEAK_LIMITER_SAFETY_GUARD) / encodedOutputPeak.amplitude;
    if (!Number.isFinite(gain) || gain <= 0 || gain >= 1) throw new Error('No finite conservative limiter safety attenuation could be established.');
    safetyGain *= gain; safetyPasses++;
    pcm = { ...pcm, data: pcm.data.map(channel => Float32Array.from(channel, sample => sample * gain)) };
  }
  throw new Error('The configured estimated master ceiling was not established within three encoded verification passes. No compliant output is claimed.');
}

export function limitMasterPeak(decoded: DecodedWav, value: EnabledMasterPeakLimiterSettings, targetLufs: number, cues: readonly WavCuePoint[] = []): { wav: Buffer; report: MasterPeakLimiterReport; warnings: string[] } {
  if (!Number.isFinite(targetLufs)) throw new Error('Limiter loudness target must be finite.');
  const dynamic = applyLinkedMasterPeakDynamics(decoded, value);
  const verified = verifyMasterPeakWav(dynamic.pcm, dynamic.settings.ceilingDbtp, cues);
  const report = MasterPeakLimiterReportSchema.parse({
    version: 1, settings: dynamic.settings, method: MASTER_PEAK_LIMITER_METHOD,
    sampleRate: decoded.sampleRate, channels: decoded.channels, frames: decoded.frames,
    lookahead: dynamic.lookahead, release: dynamic.release,
    inputPeak: dynamic.inputPeak, afterDynamicPeak: dynamic.afterDynamicPeak, encodedOutputPeak: verified.encodedOutputPeak,
    maximumDynamicGainReductionDb: dynamic.maximumDynamicGainReductionDb, safetyAttenuationDb: verified.safetyAttenuationDb,
    safetyGuardLinear: MASTER_PEAK_LIMITER_SAFETY_GUARD, verificationPasses: verified.verificationPasses, safetyPasses: verified.safetyPasses,
    outputLoudness: verified.outputLoudness, clippedSamples: verified.clippedSamples, targetLufs,
    outputMinusTargetLufs: verified.outputLoudness.integratedLufs === null ? null : verified.outputLoudness.integratedLufs - targetLufs,
  });
  const warnings = [
    'The optional master limiter constrains the final estimated peak after master controls and mono conversion. It adds no makeup gain or post-limit normalization.',
    'Estimated true peak uses the versioned fixed 4x example FIR, with zero boundaries and a flushed detector tail. Rate, edge and interpolation limits remain; this is not universal peak accuracy, meter conformance, receiver safety or an inaudibility claim.',
  ];
  if (decoded.sampleRate < 48000) warnings.push('At 44.1 kHz the fixed 4x estimator interpolates at 176.4 kHz, below the 192 kHz reference; the ceiling remains method-labelled.');
  if (report.safetyAttenuationDb > 0) warnings.push('After dynamic limiting, separately reported uniform safety attenuation was required to meet the estimated ceiling in encoded PCM.');
  if (report.outputMinusTargetLufs !== null && Math.abs(report.outputMinusTargetLufs) > 0.05) warnings.push('Final encoded loudness is ' + report.outputLoudness.integratedLufs!.toFixed(2) + ' LUFS for requested ' + targetLufs.toFixed(2) + ' LUFS. Pre-master sample cap, authored master controls and limiter attenuation remain distinct; no makeup gain was applied.');
  return { wav: verified.wav, report, warnings };
}
